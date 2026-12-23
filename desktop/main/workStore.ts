import { randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkState } from '../shared/state'
import { mockState } from './mockState'
import { readSourceFile } from './sourceFile'
import { isWorkData, isWorkIndex, type WorkData, type WorkIndex } from './workSchema'

const maxSources = 20

function emptyData(): WorkData {
  return {
    revision: 0, tasksRevision: 0, paused: false, origins: [], updatedAt: null,
    sources: [], tasks: [], answers: [], briefingAt: null, mode: null, briefing: null
  }
}

// 임시 파일에 다 쓴 뒤 이름을 바꾼다. 도중에 실패해도 기존 파일은 그대로 남는다.
// wx는 이미 있는 파일이나 링크를 열지 않으므로 남의 파일을 덮어쓰지 않는다.
export function writeJson(file: string, value: unknown, temp = `${file}.${randomUUID()}.tmp`) {
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, file)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

function readJson(file: string): unknown {
  const text = readFileSync(file, 'utf8')
  try {
    return JSON.parse(text)
  } catch {
    // 원래 오류 메시지에는 파일 내용 일부가 들어 있어 로그에 남지 않게 바꾼다.
    throw new Error('JSON 형식이 올바르지 않아요.')
  }
}

/** dir에는 이 저장소의 파일만 둔다. 작업 목록을 읽을 수 없으면 아무것도 덮어쓰지 않고 오류를 던진다. */
export function openStore(dir: string, write: (file: string, value: unknown) => void = writeJson) {
  const indexFile = join(dir, 'index.json')
  const worksDir = join(dir, 'works')
  // ID는 workSchema에서 형식을 검사했거나 직접 만든 UUID라 폴더 밖을 가리킬 수 없다.
  const dataFile = (id: string) => join(worksDir, `${id}.json`)

  function readIndex(): WorkIndex {
    let value: unknown
    try {
      value = readJson(indexFile)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      value = seed()
    }
    if (!isWorkIndex(value)) throw new Error('작업 목록 파일의 형식이 올바르지 않아요.')
    return value
  }

  function seed(): WorkIndex {
    const { works, workId, ...data } = mockState
    // 작업 파일이 하나라도 남아 있으면 첫 실행이 아니므로 예시로 덮어쓰지 않는다.
    if (readdirSync(worksDir).some(name => name.endsWith('.json'))) {
      throw new Error('작업 목록 파일이 없어요.')
    }
    const first: WorkIndex = { version: 1, works, workId }
    if (workId) write(dataFile(workId), data)
    try {
      write(indexFile, first)
    } catch (error) {
      if (workId) rmSync(dataFile(workId), { force: true })
      throw error
    }
    return first
  }

  mkdirSync(worksDir, { recursive: true })
  const index = readIndex()
  let works = index.works
  const dataById = new Map<string, WorkData>()
  // 읽지 못한 작업도 목록에는 남겨 다음 저장 때 사라지지 않게 한다.
  for (const { id } of works) {
    try {
      const data = readJson(dataFile(id))
      if (!isWorkData(data)) throw new Error('Invalid work data')
      dataById.set(id, data)
    } catch (error) {
      console.warn(`작업 파일을 읽지 못했어요: ${dataFile(id)}`, error)
    }
  }
  let workId = index.workId !== null && dataById.has(index.workId)
    ? index.workId
    : works.find(({ id }) => dataById.has(id))?.id ?? null

  function saveIndex(nextWorks: WorkIndex['works'], nextId: string) {
    write(indexFile, { version: 1, works: nextWorks, workId: nextId } satisfies WorkIndex)
    works = nextWorks
    workId = nextId
  }

  function getState(): WorkState {
    const data = { ...((workId && dataById.get(workId)) || emptyData()) }
    delete data.files
    return { ...data, works: [...works], workId }
  }

  function createWork(input: unknown): WorkState {
    const title = typeof input === 'string' ? input.trim() : ''
    if (!title) throw new Error('작업명을 입력해 주세요.')
    const id = randomUUID()
    const data = emptyData()
    write(dataFile(id), data)
    try {
      saveIndex([...works, { id, title }], id)
    } catch (error) {
      rmSync(dataFile(id), { force: true })
      throw error
    }
    dataById.set(id, data)
    return getState()
  }

  function selectWork(id: unknown): WorkState {
    if (typeof id !== 'string' || !dataById.has(id)) throw new Error('작업을 찾을 수 없어요.')
    saveIndex(works, id)
    return getState()
  }

  function requireWork(id: unknown) {
    const data = typeof id === 'string' ? dataById.get(id) : undefined
    if (typeof id !== 'string' || !data) throw new Error('작업을 찾을 수 없어요.')
    return { id, data }
  }

  /** 파일을 등록할 수 있는 작업인지 확인한다. 선택창을 열기 전과 저장하기 직전에 모두 쓴다. */
  function requireRecording(target: unknown) {
    const work = requireWork(target)
    if (work.data.paused) throw new Error('기록이 일시정지된 작업이에요.')
    return work
  }

  /** 등록된 파일의 실제 경로다. Main 밖으로 보내지 않는다. */
  function getFiles(target: unknown) {
    return requireWork(target).data.files ?? []
  }

  /** 하나라도 읽지 못하거나 한도를 넘으면 아무것도 등록하지 않는다. 이미 등록한 파일은 ID를 유지하고 발췌만 갱신한다. */
  function addFiles(target: unknown, paths: string[]): WorkState {
    const { id, data } = requireRecording(target)
    const sources = [...data.sources]
    const files = [...(data.files ?? [])]
    let changed = false
    for (const { path, title, evidence } of paths.map(readSourceFile)) {
      const known = files.find(file => file.path === path)
      const at = known ? sources.findIndex(source => source.id === known.id) : -1
      if (at >= 0) {
        if (sources[at].evidence === evidence) continue
        sources[at] = { ...sources[at], evidence }
      } else {
        const sourceId = randomUUID()
        sources.push({ id: sourceId, kind: 'file', title, evidence })
        files.push({ id: sourceId, path })
      }
      changed = true
    }
    if (sources.length > maxSources) throw new Error(`자료는 작업마다 ${maxSources}개까지 등록할 수 있어요.`)
    if (changed) {
      const next: WorkData = {
        ...data, sources, files, revision: data.revision + 1, updatedAt: new Date().toISOString()
      }
      write(dataFile(id), next)
      dataById.set(id, next)
    }
    return getState()
  }

  return { getState, createWork, selectWork, requireRecording, getFiles, addFiles }
}

export type WorkStore = ReturnType<typeof openStore>
