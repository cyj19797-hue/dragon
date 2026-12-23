import { createHash, randomUUID } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, extname, join, parse } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isCategory, type ArchiveItem, type Category } from '../shared/archive'
import { withoutExcerpt } from '../shared/recent'
import type { Briefing, DayRecord, EditPlan, Task, WorkState } from '../shared/state'
import { listTasks } from '../shared/tasks'
import { maxSources, maxTopics, mergeWorks, moveSources, placeKeysOf, relocate, type EditResult } from '../shared/workEdit'
import { mergeDays } from './days'
import type { Target } from './exclusions'
import { mockState } from './mockState'
import { mockWorks } from './mockWorks'
import type { Scroll } from './place'
import { redact } from './redact'
import { describePlace, type Place } from './places'
import { excerpt, hashLines, readSourceFile } from './sourceFile'
import { isTaskPatch, isWorkData, isWorkIndex, type WorkData, type WorkIndex } from './workSchema'

const maxAction = 500
const maxTitle = 80
const maxPlacements = 2000
const maxMerged = 200
// 예시 자료는 실제 파일이 없다. 형식을 넣기 전에 저장한 예시에도 보이도록 고정 ID로 찾는다. 등록한 자료의 ID는 UUID라 겹치지 않는다.
const exampleTypes = new Map([...mockState.sources, ...mockWorks.flatMap(({ data }) => data.sources)].map(({ id, ext }) => [id, ext]))
// 웹페이지가 문서와 파일의 자리를 다 차지하지 않게 한다.
const maxWeb = 12
const clipEvidence = (lines: string[]) => Array.from(lines.join('\n')).slice(0, 500).join('')

/** 서버(server/ai/briefing.py)의 _split과 _evidence_hash와 같은 규칙. 서버는 가린 글로 지문을 만든다. */
export function evidenceHashes(sourceId: string, evidence: string) {
  return redact(evidence).split(/\n|(?<=[^\d\s][.!?])\s+/).map(line => line.split(/\s+/).filter(Boolean).join(' ')).filter(Boolean)
    .map(line => createHash('sha256').update(['evidence', sourceId, line].join('\0')).digest('hex').slice(0, 16))
}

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
export function openStore(dir: string, write: (file: string, value: unknown) => void = writeJson, isHidden: (target: Target) => boolean = () => false) {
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
    const examples = [...(workId ? [{ id: workId, data }] : []), ...mockWorks]
    try {
      for (const example of examples) write(dataFile(example.id), example.data)
      write(indexFile, first)
    } catch (error) {
      for (const { id } of examples) rmSync(dataFile(id), { force: true })
      throw error
    }
    return first
  }

  mkdirSync(worksDir, { recursive: true })
  const index = readIndex()
  let works = index.works
  let places = { placements: index.placements ?? [], merged: index.merged ?? [] }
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
  const isArchived = (id: string) => !!works.find(work => work.id === id)?.archivedAt
  /** 첫 화면에서 열 수 있는 첫 작업. */
  const firstOpen = (list: WorkIndex['works']) => list.find(({ id, archivedAt }) => !archivedAt && dataById.has(id))?.id ?? null
  let workId = index.workId !== null && dataById.has(index.workId) && !isArchived(index.workId)
    ? index.workId
    : firstOpen(works)

  function saveIndex(nextWorks: WorkIndex['works'], nextId: string | null, nextPlaces = places) {
    const exists = (id: string) => nextWorks.some(work => work.id === id)
    const kept = {
      placements: nextPlaces.placements.filter(item => exists(item.workId)).slice(-maxPlacements),
      merged: nextPlaces.merged.filter(({ to }) => exists(to)).slice(-maxMerged)
    }
    write(indexFile, {
      version: 1, works: nextWorks, workId: nextId,
      ...(kept.placements.length && { placements: kept.placements }), ...(kept.merged.length && { merged: kept.merged })
    } satisfies WorkIndex)
    works = nextWorks
    workId = nextId
    places = kept
  }

  /** 사용자가 기록에서 제외한 앱, 사이트, 폴더의 자료. */
  function hiddenIn({ files = [], docs = [], web = [], apps = [] }: WorkData) {
    return new Set([
      ...[...files, ...docs].filter(({ path, bundle }) => isHidden({ path, bundle })),
      ...web.filter(({ origin, bundle }) => isHidden({ url: origin, bundle })), ...apps.filter(({ bundle, url }) => isHidden({ bundle, url }))
    ].map(({ id }) => id))
  }
  const hiddenSources = (target: unknown) => hiddenIn(requireWork(target).data)

  /** 여러 창을 모아 둔 앱 자료에서 제외한 파일과 사이트의 창 제목만 지운다. */
  function dropTitles(data: WorkData): WorkData {
    const names = [...(data.files ?? []), ...(data.docs ?? [])].filter(({ path }) => isHidden({ path })).map(({ path }) => basename(path).normalize('NFC'))
    let changed = false
    const apps = data.apps?.map(app => ({ ...app }))
    const sources = data.sources.map(source => {
      const app = apps?.find(({ id }) => id === source.id)
      if (!app || isHidden({ bundle: app.bundle })) return source
      const out = new Set((app.from ?? []).filter(({ path, url }) => isHidden({ path, url })).map(({ title }) => title))
      const lines = source.evidence.split('\n')
      const kept = lines.filter(line => !out.has(line) && !names.some(name => line.normalize('NFC').includes(name)))
      if (kept.length === lines.length) return source
      changed = true
      app.from = app.from?.filter(({ title }) => kept.includes(title))
      // 남은 제목의 주소를 모두 알 때만 마지막 주소를 뗀다. 모르면 이 자료 전체를 계속 제외한다.
      if (isHidden({ url: app.url }) && kept.length && kept.every(line => app.from?.some(({ title }) => title === line))) {
        const url = app.from!.filter(item => item.url).at(-1)?.url
        if (url) app.url = url
        else delete app.url
      }
      return { ...source, evidence: kept.join('\n') || source.title }
    })
    if (!changed) return data
    const next: WorkData = { ...data, sources, apps }
    if (data.recent) next.recent = relocate(next, data)
    return next
  }

  /** AI에 알려도 되는 작업이나 주제인지. 제외한 자료에서만 나온 이름은 알리지 않는다. */
  function isShared(id: string, topic?: string) {
    const data = dataById.get(id)
    const hidden = data ? hiddenIn(data) : new Set<string>()
    return !hidden.size || data!.sources.some(source => !hidden.has(source.id) && (topic === undefined || source.topic === topic))
  }

  /** 제외한 자료가 든 작업의 요약을 갱신 대상으로 표시하고, 기다리던 분석 결과를 버리게 한다. */
  function outdateHidden() {
    for (const [id, data] of [...dataById]) {
      const cleaned = dropTitles(data)
      if (cleaned === data && !hiddenIn(data).size) continue
      const next = { ...cleaned, revision: data.revision + 1 }
      write(dataFile(id), next)
      dataById.set(id, next)
    }
  }

  /** 지금 내용을 새 기준으로 삼아 다음 변경부터 기록한다. */
  const freshLines = (files: NonNullable<WorkData['files']>, match: (target: Target) => boolean = () => true) => files.map(file => {
    if (!match(file)) return file
    try {
      const next = { ...file, lines: hashLines(readSourceFile(file.path, true).text) }
      delete next.skip
      return next
    } catch {
      // 잠겨 있으면 다음에 읽히는 내용을 기준으로만 삼고 변경으로 기록하지 않는다.
      return { ...file, skip: true }
    }
  })

  /** 전체 기록을 멈추거나 폴더를 제외한 동안 바뀐 내용은 다시 시작해도 가져오지 않는다. */
  function skipChanges(match?: (target: Target) => boolean) {
    for (const [id, data] of [...dataById]) {
      if (!data.files?.length) continue
      const next = { ...data, files: freshLines(data.files, match) }
      if (isDeepStrictEqual(next, data)) continue
      write(dataFile(id), next)
      dataById.set(id, next)
    }
  }

  function stateOf(id: string | null): WorkState {
    const data = { ...((id && dataById.get(id)) || emptyData()) }
    // 경로는 Main에만 두고 확장자만 화면에 알린다.
    const paths = new Map([...(data.files ?? []), ...(data.docs ?? [])].map(({ id, path }) => [id, path]))
    const hidden = hiddenIn(data)
    data.sources = data.sources.map(source => {
      const ext = extname(paths.get(source.id) ?? '').slice(1).toLowerCase() || exampleTypes.get(source.id)
      const shown = ext ? { ...source, ext } : source
      return hidden.has(source.id) ? { ...shown, excluded: true } : shown
    })
    delete data.files
    delete data.apps
    delete data.docs
    delete data.web
    delete data.done
    delete data.seen
    delete data.summaryPending
    delete data.countedUntil
    return { ...data, works: works.filter(work => !work.archivedAt).map(({ id, title }) => ({ id, title })), workId: id }
  }

  const getState = () => stateOf(workId)
  /** 선택은 바꾸지 않고, 열 수 있는 모든 작업의 상태를 읽는다. */
  const getAllStates = () => works.filter(({ id, archivedAt }) => !archivedAt && dataById.has(id)).map(({ id }) => stateOf(id))

  /** 보관한 작업의 이름. 자동 정리가 끝낸 일을 새 작업으로 다시 만들지 않게 하는 데 쓴다. */
  const getArchivedWorks = () => works.filter(({ id, archivedAt }) => archivedAt && dataById.has(id)).map(({ id, title }) => ({ id, title, topics: dataById.get(id)!.topics }))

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
    if (typeof id !== 'string' || !dataById.has(id) || isArchived(id)) throw new Error('작업을 찾을 수 없어요.')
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
    if (isArchived(work.id)) throw new Error('보관한 작업이에요.')
    if (work.data.paused) throw new Error('기록이 일시정지된 작업이에요.')
    return work
  }

  /** 이 작업의 기록만 멈추거나 재개한다. 멈춘 동안 바뀐 내용은 재개해도 가져오지 않는다. */
  function setPaused(target: unknown, paused: unknown): WorkState {
    if (typeof paused !== 'boolean') throw new Error('기록 설정이 올바르지 않아요.')
    const { id, data } = requireWork(target)
    if (data.paused === paused) return getState()
    const next: WorkData = { ...data, paused }
    if (!paused && data.files) {
      next.files = freshLines(data.files)
    }
    write(dataFile(id), next)
    dataById.set(id, next)
    return getState()
  }

  /** 작업의 자료 목록, 요약, 할 일을 지운다. 원본 파일은 건드리지 않는다. */
  function deleteWork(target: unknown): WorkState {
    const { id } = requireWork(target)
    const [oldWorks, oldId, oldPlaces] = [works, workId, places]
    const rest = works.filter(work => work.id !== id)
    saveIndex(rest, workId === id ? firstOpen(rest) : workId)
    try {
      rmSync(dataFile(id), { force: true })
    } catch (error) {
      // 내용이 남았는데 지운 것처럼 보이지 않게 목록을 되돌린다.
      saveIndex(oldWorks, oldId, oldPlaces)
      throw error
    }
    dataById.delete(id)
    return getState()
  }

  /** 보관함을 포함한 모든 작업을 지운다. 읽지 못한 작업의 파일도 지운다. 원본 파일은 건드리지 않는다. */
  function deleteAll(): WorkState {
    const failed: WorkIndex['works'] = []
    let problem: unknown
    for (const work of works) {
      try {
        rmSync(dataFile(work.id), { force: true })
        dataById.delete(work.id)
      } catch (error) {
        // 지우지 못한 작업은 목록에 남겨 지운 것처럼 보이지 않게 한다.
        failed.push(work)
        problem = error
      }
    }
    planned = undefined
    saveIndex(failed, firstOpen(failed))
    if (problem) throw problem
    return getState()
  }

  /** 읽어 둔 본문 발췌가 있는 자료의 수. */
  const countExcerpts = () => [...dataById.values()].flatMap(({ docs = [], web = [] }) => [...docs, ...web]).filter(({ excerptAt }) => excerptAt !== undefined).length

  function requireActive(target: unknown) {
    const work = requireWork(target)
    if (isArchived(work.id)) throw new Error('보관한 작업이에요.')
    return { ...work, title: works.find(({ id }) => id === work.id)!.title }
  }

  /** 이름을 바꾼다. 자동 분류는 이미 있는 작업의 이름을 바꾸지 않는다. */
  function renameWork(target: unknown, input: unknown): WorkState {
    const { id, data, title: before } = requireActive(target)
    const title = typeof input === 'string' ? input.trim() : ''
    if (!title || Array.from(title).length > maxTitle) throw new Error(`작업 이름은 1~${maxTitle}자로 입력해 주세요.`)
    if (title === before) return getState()
    // 이름도 AI에 보내는 내용이라 요약을 갱신 대상으로 표시하고, 옛 이름으로 기다리던 분석은 버린다.
    const next = { ...data, revision: data.revision + 1 }
    commit([[id, next]], () => updateIndex(id, { title }))
    return getState()
  }

  /** 여러 작업을 함께 저장한다. 하나라도 실패하면 먼저 쓴 것을 되돌린다. */
  function commit(changes: [string, WorkData][], finish: () => void) {
    const written: string[] = []
    try {
      for (const [id, data] of changes) {
        write(dataFile(id), data)
        written.push(id)
      }
      finish()
    } catch (error) {
      // 나중에 쓴 것(자료를 내준 작업)부터 되돌린다. 되돌리지 못하면 받은 작업도 그대로 두어 자료가 양쪽에서 사라지지 않게 한다.
      for (const [at, id] of [...written.entries()].reverse()) {
        try {
          write(dataFile(id), dataById.get(id))
        } catch (problem) {
          console.warn('작업 파일을 되돌리지 못했어요.', problem)
          for (const [stuck, data] of changes.slice(0, at + 1)) dataById.set(stuck, data)
          break
        }
      }
      throw error
    }
    for (const [id, data] of changes) dataById.set(id, data)
  }

  // 마지막으로 보여 준 계획만 실행한다. 그사이 작업이 바뀌었으면 다시 확인받는다.
  let planned: { planId: string; current: () => boolean; run: () => void } | undefined

  function plan(kind: EditPlan['kind'], target: ReturnType<typeof requireActive>, source: ReturnType<typeof requireActive>, after: WorkData, result: EditResult, run: () => void): EditPlan {
    const planId = randomUUID()
    planned = {
      planId, run,
      current: () => [target, source].every(({ id, data, title }) => dataById.get(id) === data && !isArchived(id) && works.some(work => work.id === id && work.title === title))
    }
    return {
      planId, kind, target: { id: target.id, title: target.title }, source: { id: source.id, title: source.title },
      sources: after.sources.length, tasks: listTasks({ ...after, workId: target.id }).filter(({ status }) => status === 'open').length,
      duplicates: result.duplicates, dropped: result.dropped, droppedTopics: result.droppedTopics, paused: after.paused
    }
  }

  const placed = (keys: string[], id: string) => {
    const own = new Set(keys)
    return [...places.placements.filter(({ key }) => !own.has(key)), ...[...own].map(key => ({ key, workId: id }))]
  }

  /** 두 작업을 합친 결과를 미리 보여 준다. 아직 아무것도 바꾸지 않는다. */
  function planMerge(keepId: unknown, removeId: unknown): EditPlan {
    planned = undefined
    const keep = requireActive(keepId)
    const remove = requireActive(removeId)
    if (keep.id === remove.id) throw new Error('서로 다른 작업을 골라 주세요.')
    const { data: after, ...result } = mergeWorks(keep, remove, { now: new Date().toISOString(), hashes: evidenceHashes })
    return plan('merge', keep, remove, after, result, () => {
      const [oldWorks, oldId, oldPlaces] = [works, workId, places]
      // 따로 놓았던 자료가 다시 갈라지지 않게 양쪽 자료의 자리를 모두 남은 작업으로 정한다.
      const placements = placed([...placeKeysOf(keep.data), ...placeKeysOf(remove.data)], keep.id)
        .map(item => item.workId === remove.id ? { ...item, workId: keep.id } : item)
      const merged = [...places.merged.map(item => item.to === remove.id ? { ...item, to: keep.id } : item), { from: remove.id, to: keep.id }]
      const category = works.find(({ id }) => id === remove.id)?.category
      commit([[keep.id, after]], () => {
        saveIndex(works.filter(({ id }) => id !== remove.id).map(work =>
          work.id === keep.id && work.category === undefined && category !== undefined ? { ...work, category } : work), keep.id, { placements, merged })
        try {
          rmSync(dataFile(remove.id), { force: true })
        } catch (error) {
          saveIndex(oldWorks, oldId, oldPlaces)
          throw error
        }
      })
      dataById.delete(remove.id)
    })
  }

  /** 고른 자료를 다른 작업으로 옮긴 결과를 미리 보여 준다. 한도를 넘으면 거절해 자료를 잃지 않는다. */
  function planMove(fromId: unknown, sourceIds: unknown, toId: unknown): EditPlan {
    planned = undefined
    const from = requireActive(fromId)
    const to = requireActive(toId)
    if (from.id === to.id) throw new Error('서로 다른 작업을 골라 주세요.')
    if (!Array.isArray(sourceIds) || !sourceIds.length) throw new Error('옮길 자료를 골라 주세요.')
    const ids = [...new Set(sourceIds as string[])]
    if (!ids.every(id => from.data.sources.some(source => source.id === id))) throw new Error('등록된 자료가 아니에요.')
    const { from: rest, to: after, ...result } = moveSources(from, ids, to, { now: new Date().toISOString(), hashes: evidenceHashes })
    return plan('move', to, from, after, result, () =>
      // 받는 쪽부터 써서 도중에 꺼져도 자료가 사라지지 않게 한다.
      commit([[to.id, after], [from.id, rest]], () =>
        saveIndex(works, workId, { ...places, placements: placed(placeKeysOf(from.data, ids), to.id) })))
  }

  function applyEdit(planId: unknown): WorkState {
    const next = planned
    planned = undefined
    if (!next || next.planId !== planId || !next.current()) throw new Error('작업이 바뀌었어요. 바뀔 내용을 다시 확인해 주세요.')
    next.run()
    return getState()
  }

  /** 합쳐서 없어진 작업의 ID면 남은 작업의 ID를 준다. */
  function resolveWork(id: string) {
    return works.some(work => work.id === id) ? id : places.merged.find(({ from }) => from === id)?.to ?? id
  }

  /** 사용자가 이 자료의 자리로 정한 작업. 보관했거나 지운 작업이면 없다. */
  function placeOfWork(keys: string[]) {
    for (const key of keys) {
      const id = places.placements.find(item => item.key === key)?.workId
      if (id && dataById.has(id) && !isArchived(id)) return id
    }
    return undefined
  }

  /** 사용자가 자료를 옮기거나 합쳐 둔 작업인지. */
  const isArranged = (id: string) => places.placements.some(({ workId }) => workId === id)

  function updateIndex(id: string, change: Partial<WorkIndex['works'][number]>) {
    const next = works.map(work => work.id === id ? { ...work, ...change } : work)
    saveIndex(next, workId && next.find(work => work.id === workId)?.archivedAt ? firstOpen(next) : workId ?? firstOpen(next))
    return getState()
  }

  /** 끝낸 작업을 첫 화면에서 빼고 보관함에 둔다. 요약과 할 일은 그대로 남고, 기록은 더하지 않는다. */
  function archiveWork(target: unknown): WorkState {
    const { id } = requireWork(target)
    return isArchived(id) ? getState() : updateIndex(id, { archivedAt: new Date().toISOString() })
  }

  function restoreWork(target: unknown): WorkState {
    return updateIndex(requireWork(target).id, { archivedAt: undefined })
  }

  function setCategory(target: unknown, category: unknown): WorkState {
    const { id } = requireWork(target)
    if (category !== null && !isCategory(category)) throw new Error('카테고리가 올바르지 않아요.')
    return updateIndex(id, { category })
  }

  /** 카테고리를 정한 적이 없는 작업. 사용자가 고른 미분류는 null이라 빠진다. */
  function getUncategorized() {
    return works.filter(({ id, category }) => category === undefined && dataById.has(id) && isShared(id)).map(({ id, title }) => {
      const data = dataById.get(id)!
      const hidden = hiddenIn(data)
      return { id, title, summary: data.briefing?.summary.filter(({ sourceIds }) => !sourceIds.some(source => hidden.has(source))).map(({ text }) => text).join(' ') ?? '' }
    })
  }

  /** 보관한 작업과 모든 작업에서 완료한 할 일. */
  function getArchive(): ArchiveItem[] {
    return works.flatMap(({ id, title, category = null, archivedAt }) => {
      const data = dataById.get(id)
      if (!data) return []
      const base = { workId: id, workTitle: title, category }
      const done = data.done ?? []
      // 완료 시각을 남기기 전에 끝낸 할 일은 날짜 없이 보여 준다.
      const old = data.tasks.filter(task => task.status === 'done' &&
        !done.some(item => item.key === task.key && item.evidenceHash === task.evidenceHash))
      return [
        ...(archivedAt ? [{ ...base, id, kind: 'work' as const, text: title, at: archivedAt,
          summary: data.briefing?.summary.map(({ text }) => text).join(' ') || null }] : []),
        ...[...done, ...old.map(task => ({ ...task, at: null }))].map(({ key, evidenceHash, action, at }) =>
          ({ ...base, id: JSON.stringify([id, key, evidenceHash]), kind: 'task' as const, text: action, summary: null, at }))
      ]
    })
  }

  /** 등록된 파일의 실제 경로다. Main 밖으로 보내지 않는다. */
  function getFiles(target: unknown) {
    return requireWork(target).data.files ?? []
  }

  /** 읽은 파일을 자료에 반영해 저장한다. 내용이 달라졌으면 true를 반환한다. */
  function mergeFiles(id: string, data: WorkData, read: ReturnType<typeof readSourceFile>[], { bundle, nameOnly }: { bundle?: string; nameOnly?: boolean } = {}) {
    const sources = [...data.sources]
    const files = [...(data.files ?? [])]
    let changed = false
    let upgraded = false
    for (const { path, title, text } of read) {
      const lines = hashLines(text)
      const known = files.findIndex(file => file.path === path)
      const at = known < 0 ? -1 : sources.findIndex(source => source.id === files[known].id)
      if (at < 0) {
        const sourceId = randomUUID()
        sources.push({ id: sourceId, kind: 'file', title, evidence: nameOnly ? title : excerpt(text) })
        files.push({ id: sourceId, path, lines, ...(bundle && { bundle }) })
        changed = true
        continue
      }
      const { skip, ...file } = files[known]
      const before = file.lines
      files[known] = { ...file, lines }
      if (skip) {
        upgraded = true
        continue
      }
      // 이전 버전이 저장한 자료에는 지문이 없어 발췌로 비교한다.
      if (before ? isDeepStrictEqual(before, lines) : sources[at].evidence === excerpt(text)) {
        upgraded ||= !before
        continue
      }
      sources[at] = { ...sources[at], evidence: excerpt(text, before, lines) }
      changed = true
    }
    if (sources.length > maxSources) throw new Error(`자료는 작업마다 ${maxSources}개까지 등록할 수 있어요.`)
    if (changed || upgraded) {
      const next: WorkData = { ...data, sources, files }
      if (changed) Object.assign(next, { revision: data.revision + 1, updatedAt: new Date().toISOString() })
      write(dataFile(id), next)
      dataById.set(id, next)
    }
    return changed
  }

  /** 하나라도 읽지 못하거나 한도를 넘으면 아무것도 등록하지 않는다. 이미 등록한 파일은 ID를 유지하고 발췌만 갱신한다. */
  function addFiles(target: unknown, paths: string[]): WorkState {
    const { id, data } = requireRecording(target)
    if (paths.some(path => isHidden({ path }))) throw new Error('기록에서 제외한 폴더의 파일이에요.')
    const read = paths.map(path => readSourceFile(path))
    // 직접 고른 파일은 처음 찾은 앱을 제외해도 계속 쓴다.
    const picked = new Set(read.map(({ path }) => path))
    const isFound = (file: NonNullable<WorkData['files']>[number]) => !!file.bundle && picked.has(file.path)
    mergeFiles(id, data, read)
    const latest = dataById.get(id)!
    if (latest.files?.some(isFound)) {
      const next = { ...latest, files: latest.files.map(file => isFound(file) ? { ...file, bundle: undefined } : file) }
      write(dataFile(id), next)
      dataById.set(id, next)
    }
    return getState()
  }

  /** 자동 기록을 작업에 더한다. 작업이 없으면 만들고, 그 작업을 선택한 뒤 ID를 돌려준다. */
  function addActivity(target: string | null, title: string, { windows, paths, docs: opened = [], web: seen = [], recent: trail = [], lastActiveAt, category, pathTopics, pathBundles, nameOnly, topics: spent = [], days = [], countedUntil }: {
    windows: { app: string; bundle: string; title: string; url?: string; path?: string; topic?: string }[]
    paths: string[]
    docs?: { path: string; bundle: string; place?: Place; excerpt?: string[]; topic?: string }[]
    web?: { page: string; title: string; origin: string; bundle: string; url?: string; scroll?: Scroll; excerpt: string[]; topic?: string }[]
    recent?: { path?: string; page?: string; bundle: string; title: string; topic?: string }[]
    lastActiveAt: string
    category?: Category
    /** 등록할 파일의 세부 주제. */
    pathTopics?: Map<string, string>
    /** 파일을 연 앱. 그 앱을 제외하면 파일도 뺀다. */
    pathBundles?: Map<string, string>
    /** 내용은 읽지 않고 이름만 남길 파일. */
    nameOnly?: Set<string>
    /** 이번에 한 세부 주제와 쓴 시간(분). 최근에 한 것이 뒤에 온다. */
    topics?: { name: string; minutes: number }[]
    /** 이번에 한 일을 날짜별로 나눈 것과, 그 시간을 센 마지막 시각. */
    days?: DayRecord[]
    countedUntil?: number
  }): string {
    if (target === null) createWork(title)
    else selectWork(target)
    const id = workId!
    const { data } = requireRecording(id)
    // 사용자가 정했거나 이미 정해진 카테고리는 바꾸지 않는다.
    if (category && works.find(work => work.id === id)?.category === undefined) updateIndex(id, { category })
    let sources = [...data.sources]
    let apps = [...(data.apps ?? [])]
    let docs = [...(data.docs ?? [])]
    let web = [...(data.web ?? [])]
    const excerptAt = Date.now()
    const touched = new Set<string>()
    /** 자리가 없으면 본 지 가장 오래된 자동 기록 자료를 뺀다. 이번에 본 자료는 같은 종류끼리만 바꾸고, 직접 고른 파일은 빼지 않는다. */
    const makeRoom = (same: { id: string }[], pool: { id: string }[] = [...apps, ...docs, ...web], full = sources.length >= maxSources) => {
      if (!full) return true
      const order = data.seen ?? []
      const oldest = pool.map(({ id }) => id).filter(id => !touched.has(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0]
        ?? [...touched].find(id => same.some(item => item.id === id))
      if (!oldest) return false
      sources = sources.filter(({ id }) => id !== oldest)
      apps = apps.filter(({ id }) => id !== oldest)
      docs = docs.filter(({ id }) => id !== oldest)
      touched.delete(oldest)
      web = web.filter(({ id }) => id !== oldest)
      return true
    }
    for (const { path, bundle, place, excerpt: found, topic } of opened) {
      const at = docs.findIndex(item => item.path === path)
      const last = place ?? docs[at]?.place
      // 이번에 읽지 못한 본문은 지금 파일과 다를 수 있어 남기지 않는다.
      const evidence = clipEvidence([basename(path).normalize('NFC'), ...(last ? [`마지막 위치: ${describePlace(last)}`] : []), ...(found ?? [])])
      if (at >= 0) {
        docs[at] = { id: docs[at].id, path, bundle, ...(last && { place: last }), ...(found && { excerptAt }) }
        const known = sources.findIndex(({ id }) => id === docs[at].id)
        touched.add(docs[at].id)
        if (known >= 0) sources[known] = { ...sources[known], evidence, ...(topic && { topic }) }
      } else if (makeRoom(docs)) {
        const sourceId = randomUUID()
        sources.push({ id: sourceId, kind: 'doc', title: parse(path).name.normalize('NFC'), evidence, ...(topic && { topic }) })
        touched.add(sourceId)
        docs.push({ id: sourceId, path, bundle, ...(last && { place: last }), ...(found && { excerptAt }) })
      }
    }
    for (const { page, title, origin, bundle, url, scroll, excerpt: found, topic } of seen.slice(-maxWeb)) {
      const known = web.find(item => item.page === page && sources.some(({ id }) => id === item.id))
      // 오래된 페이지부터 새 페이지로 바꾼다.
      if (!known && (!makeRoom(web, web, web.length >= maxWeb) || !makeRoom(web))) continue
      const sourceId = known?.id ?? randomUUID()
      const source = { id: sourceId, kind: 'web' as const, title, evidence: clipEvidence([title, ...found]), canOpen: true, ...(topic && { topic }) }
      touched.add(sourceId)
      sources = known ? sources.map(item => item.id === sourceId ? source : item) : [...sources, source]
      web = [...web.filter(item => item.id !== sourceId), { id: sourceId, page, origin, bundle, ...(url && { url }), ...(scroll && { scroll }), excerptAt }]
    }
    // 브라우저처럼 여러 주제에 쓴 앱은 주제마다 나눠야 그 주제의 마지막 페이지로 돌아갈 수 있다.
    const appOf = (bundle: string, topic?: string) =>
      apps.find(item => item.bundle === bundle && sources.some(({ id, topic: own }) => id === item.id && own === topic))
    const kinds = new Map(windows.map(({ bundle, topic }) => [JSON.stringify([bundle, topic]), { bundle, topic }]))
    for (const { bundle, topic } of kinds.values()) {
      const used = windows.filter(item => item.bundle === bundle && item.topic === topic)
      const at = sources.findIndex(source => source.id === appOf(bundle, topic)?.id)
      // 최근에 본 창이 마지막 줄이다. 길면 오래된 제목부터 뺀다.
      const lines = [...new Set([...(at < 0 ? [] : sources[at].evidence.split('\n')), ...used.map(item => item.title)].reverse())]
      while (Array.from(lines.join('\n')).length > 500) lines.pop()
      const evidence = lines.reverse().join('\n')
      // 창은 본 순서대로 온다. 마지막으로 본 페이지로 돌아갈 수 있게 한다.
      const url = used.filter(item => item.url).at(-1)?.url
      // 나중에 폴더나 사이트를 제외하면 그 창 제목만 지울 수 있게 출처를 남긴다.
      const origins = new Map([...(at < 0 ? [] : apps.find(({ id }) => id === sources[at].id)?.from ?? []), ...used.map(({ title, path, url }) => ({ title, ...(path && { path }), ...(url && { url }) }))]
        .filter(({ title }) => lines.includes(title)).map(item => [JSON.stringify(item), item]))
      const from = [...origins.values()].slice(-50)
      if (at >= 0) {
        const { id: sourceId } = sources[at]
        apps = apps.map(item => item.id === sourceId ? { ...item, ...(url && { url }), from } : item)
        sources[at] = { ...sources[at], evidence }
        touched.add(sourceId)
      } else if (makeRoom(apps)) {
        const sourceId = randomUUID()
        sources.push({ id: sourceId, kind: 'app', title: used[0].app, evidence, ...(topic && { topic }) })
        touched.add(sourceId)
        apps.push({ id: sourceId, bundle, ...(url && { url }), from })
      }
    }
    // 실제로 저장된 자료만 가리킨다. 경로와 창 제목을 별도로 복제하지 않는다.
    const recent: NonNullable<WorkState['recent']> = []
    for (const item of trail) {
      const sourceId = item.path ? docs.find(doc => doc.path === item.path)?.id
        : item.page ? web.find(({ page }) => page === item.page)?.id
        : appOf(item.bundle, item.topic)?.id
      const source = sources.find(source => source.id === sourceId)
      if (!source) {
        recent.length = 0
        continue
      }
      const line = item.path || item.page ? 1 : source.evidence.split('\n').indexOf(item.title) + 1
      const previous = recent.at(-1)
      // 자료 제한으로 빠진 활동을 건너뛰어 서로 다른 구간을 연결하지 않는다.
      if (!line) recent.length = 0
      else if (previous?.sourceId !== source.id || previous.line !== line) recent.push({ sourceId: source.id, line })
    }
    const topics = [...(data.topics ?? [])]
    for (const { name, minutes } of spent) {
      const at = topics.findIndex(item => item.name === name)
      const before = at < 0 ? 0 : topics.splice(at, 1)[0].minutes
      topics.unshift({ name, minutes: before + minutes })
    }
    const kept = new Set(sources.map(({ id }) => id))
    const next: WorkData = {
      ...data, sources, apps, docs, web, ...(topics.length && { topics: topics.slice(0, maxTopics) }),
      seen: [...(data.seen ?? []).filter(id => !touched.has(id)), ...touched].filter(id => kept.has(id)),
      // 분류와 같은 파일에 함께 남겨야 앱이 바로 꺼져도 요약할 작업을 다시 찾는다.
      summaryPending: true,
      // 쓴 시간과 센 시각을 한 번에 저장해 같은 활동을 다시 분류해도 두 번 더하지 않는다.
      ...(days.length && { days: mergeDays(data.days, days) }), ...(countedUntil && { countedUntil }),
      recent: recent.slice(-3), lastActiveAt, revision: data.revision + 1, updatedAt: new Date().toISOString()
    }
    write(dataFile(id), next)
    dataById.set(id, next)

    const known = new Set((next.files ?? []).map(({ path }) => path))
    let room = maxSources - sources.length
    for (const path of paths) {
      try {
        const file = readSourceFile(path)
        if (!known.has(file.path) && room-- <= 0) break
        mergeFiles(id, dataById.get(id)!, [file], { bundle: pathBundles?.get(path), nameOnly: nameOnly?.has(path) })
        const topic = pathTopics?.get(path)
        const latest = dataById.get(id)!
        const sourceId = latest.files?.find(item => item.path === file.path)?.id
        if (topic && latest.sources.some(source => source.id === sourceId && source.topic !== topic)) {
          const tagged = { ...latest, sources: latest.sources.map(source => source.id === sourceId ? { ...source, topic } : source) }
          write(dataFile(id), tagged)
          dataById.set(id, tagged)
        }
      } catch { /* 지웠거나 읽을 수 없는 파일은 창 제목만 남긴다. */ }
    }
    return id
  }

  /** 앱 자료를 다시 열 때 쓰는 식별자. */
  function getApps(target: unknown) {
    return requireWork(target).data.apps ?? []
  }

  /** 문서를 마지막 위치에서 다시 열 때 쓴다. 경로는 Main 밖으로 보내지 않는다. */
  function getDocs(target: unknown) {
    return requireWork(target).data.docs ?? []
  }

  /** 웹페이지를 다시 열거나 지울 때 쓴다. 주소는 Main 밖으로 보내지 않는다. */
  function getWeb(target: unknown) {
    return requireWork(target).data.web ?? []
  }

  /** 다른 날 쓴 문서의 마지막 위치. */
  function placeOf(path: string) {
    return [...dataById.values()].flatMap(({ docs = [] }) => docs).filter(doc => doc.path === path).at(-1)?.place
  }

  /** 자료에서 본문 발췌만 지우고 이름과 위치는 남긴다. outdate면 기다리던 분석 결과도 쓰지 않는다. */
  function dropExcerpts(match: (item: { excerptAt: number; origin?: string }) => boolean, outdate = false) {
    let dropped = false
    for (const [id, data] of [...dataById]) {
      const expired = <T extends { id: string; excerptAt?: number; origin?: string }>(items: T[] = []) =>
        items.filter(item => item.excerptAt !== undefined && match({ excerptAt: item.excerptAt, origin: item.origin })).map(item => item.id)
      const ids = [...expired(data.docs), ...expired(data.web)]
      if (!ids.length) continue
      const forget = <T extends { id: string; excerptAt?: number }>(items?: T[]) => items?.map(item => {
        if (!ids.includes(item.id)) return item
        const rest = { ...item }
        delete rest.excerptAt
        return rest
      })
      const next: WorkData = {
        ...data, docs: forget(data.docs), web: forget(data.web),
        sources: data.sources.map(source => ids.includes(source.id) ? { ...source, evidence: withoutExcerpt(source.evidence) } : source),
        revision: data.revision + (outdate ? 1 : 0)
      }
      write(dataFile(id), next)
      dataById.set(id, next)
      dropped = true
    }
    return dropped
  }

  /** 자동 기록에서 이 작업에 넣은 창. 작업을 지울 때 활동 기록도 함께 지우는 데 쓴다. */
  function getWindows(target: unknown) {
    const { apps = [], sources } = requireWork(target).data
    return apps.flatMap(({ id, bundle }) =>
      (sources.find(source => source.id === id)?.evidence.split('\n') ?? []).map(title => ({ bundle, title })))
  }

  /** 사용자의 완료, 수정, 삭제, 되돌리기를 저장한다. 자료 기록과 별개라 일시정지 중에도 할 수 있다. */
  function updateTask(target: unknown, key: unknown, patch: unknown): WorkState {
    const { id, data } = requireWork(target)
    const item = listTasks({ ...data, workId: id }).find(task => task.key === key)
    if (!item) throw new Error('할 일을 찾을 수 없어요.')
    if (!isTaskPatch(patch)) throw new Error('바꿀 내용이 올바르지 않아요.')
    const action = patch.action?.trim() ?? item.action
    if (!action || Array.from(action).length > maxAction) throw new Error(`할 일은 1~${maxAction}자로 입력해 주세요.`)
    const status = patch.status ?? item.status
    if (action === item.action && status === item.status) return getState()

    const task: Task = {
      key: item.key, action, evidenceHash: item.evidenceHash, status,
      userEdited: item.userEdited || action !== item.action
    }
    const at = data.tasks.findIndex(({ key }) => key === task.key)
    const tasks = at < 0 ? [...data.tasks, task] : data.tasks.map((old, index) => index === at ? task : old)
    // 근거가 바뀌어 다시 완료한 일은 따로 남기고, 완료를 되돌리거나 삭제하면 보관함에서도 뺀다.
    const same = (old: { key: string; evidenceHash: string }) => old.key === task.key && old.evidenceHash === task.evidenceHash
    const before = data.done?.find(same)
    const done = (data.done ?? []).filter(old => !same(old))
    if (status === 'done') {
      done.push({ key: task.key, evidenceHash: task.evidenceHash, action, at: before?.at ?? new Date().toISOString() })
    }
    const next: WorkData = { ...data, tasks, done, tasksRevision: data.tasksRevision + 1 }
    write(dataFile(id), next)
    dataById.set(id, next)
    return getState()
  }

  function getWork(target: unknown): { id: string; title: string; archivedAt?: string; data: WorkData } {
    const { id, data } = requireWork(target)
    return { id, title: works.find(work => work.id === id)?.title ?? '', archivedAt: works.find(work => work.id === id)?.archivedAt, data }
  }

  /** 분석 결과를 저장한다. 자료와 할 일은 바꾸지 않으므로 버전도 그대로다. */
  function saveBriefing(briefing: Briefing, mode: 'mock' | 'live') {
    const { id, data } = requireWork(briefing.workId)
    const next: WorkData = { ...data, briefing, mode, briefingAt: new Date().toISOString() }
    delete next.summaryPending
    write(dataFile(id), next)
    dataById.set(id, next)
  }

  /** 자동 기록을 넣었지만 요약을 못 받은 작업. 멈췄거나 보관한 작업은 뺀다. 표시를 남기기 전 버전에서 실패한 작업은 요약이 아예 없다. */
  function getPendingSummaries() {
    return works.flatMap(({ id, archivedAt }) => {
      const data = dataById.get(id)
      // 자료를 모두 기록에서 제외했으면 보낼 것이 없다.
      const hidden = data && hiddenIn(data)
      return data && !archivedAt && !data.paused && data.sources.some(source => !hidden?.has(source.id)) && (data.summaryPending || (data.lastActiveAt && !data.briefing)) ? [id] : []
    })
  }

  /** 기록 중인 모든 작업의 파일 경로. */
  function watchedPaths() {
    return [...new Set([...dataById].flatMap(([id, { paused, files }]) => paused || isArchived(id) ? [] : files ?? []).filter(file => !isHidden(file)).map(({ path }) => path))]
  }

  /** 등록한 파일을 다시 읽는다. 읽지 못한 파일은 마지막 발췌를 유지한다. 바뀐 작업이 있으면 true를 반환한다. */
  function refreshFiles(saved?: string[]) {
    // 저장을 알린 뒤 일시정지됐을 수 있어 지금 기록 중인 파일만 남긴다.
    const paths = watchedPaths().filter(path => !saved || saved.includes(path))
    const read = new Map<string, ReturnType<typeof readSourceFile>>()
    for (const path of paths) {
      try {
        read.set(path, readSourceFile(path, true))
      } catch { /* 옮기거나 지운 파일은 열 때 안내한다. */ }
    }
    let changed = false
    for (const [id, data] of [...dataById]) {
      if (data.paused || isArchived(id)) continue
      const files = (data.files ?? []).filter(file => !isHidden(file)).flatMap(({ path }) => read.get(path) ?? [])
      try {
        if (files.length && mergeFiles(id, data, files)) changed = true
      } catch (error) {
        console.warn('바뀐 자료를 저장하지 못했어요. 다음 확인 때 다시 시도해요.', error)
      }
    }
    return changed
  }

  return { isShared, hiddenSources, outdateHidden, skipChanges, deleteAll, countExcerpts, countWorks: () => works.length, listWorks: () => [...dataById.keys()], renameWork, planMerge, planMove, applyEdit, resolveWork, placeOfWork, isArranged, getState, getAllStates, createWork, selectWork, setPaused, deleteWork, archiveWork, restoreWork, setCategory, getUncategorized, getArchive, getArchivedWorks, requireRecording, getFiles, getApps, getDocs, getWeb, placeOf, dropExcerpts, getWindows, addFiles, addActivity, updateTask, getWork, saveBriefing, getPendingSummaries, watchedPaths, refreshFiles }
}

export type WorkStore = ReturnType<typeof openStore>
