import type { BrowserWindow } from 'electron'
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { inspect, isDeepStrictEqual } from 'node:util'
import type { WorkState } from '../shared/state'
import { mockState } from './mockState'
import { openStore, writeJson } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

function throws(action: () => unknown) {
  try {
    action()
    return false
  } catch {
    return true
  }
}

/** dir은 smoke 전용 임시 폴더다. reopen은 저장소를 디스크에서 다시 열고 화면을 새로 고친다. */
export async function checkStorage(win: BrowserWindow, dir: string, reopen: () => Promise<void>) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const indexFile = join(dir, 'index.json')
  const files = () => [readFileSync(indexFile, 'utf8'), ...readdirSync(join(dir, 'works')).sort()]
  const before: WorkState = await run('window.ieoon.getState()')
  const { workId } = before
  const tripId = mockState.workId
  assert(!!workId && !!tripId && workId !== tripId, 'Storage check needs a new selected work')

  // 목록 파일 자리에 폴더를 두어 마지막 교체 단계를 실패시킨다.
  const saved = files()
  renameSync(indexFile, `${indexFile}.bak`)
  mkdirSync(indexFile)
  const failed: boolean[] = await run(`Promise.all([
    window.ieoon.createWork('저장 실패'), window.ieoon.selectWork(${JSON.stringify(tripId)})
  ].map(call => call.then(() => false, () => true)))`)
  assert(failed.every(Boolean), 'Failed save was reported as success')
  const formOk: boolean = await run(`(async () => {
    const form = document.querySelector('form:has([name="title"])')
    form.elements.title.value = '저장 실패'
    form.requestSubmit()
    while (!form.querySelector('[role="alert"]')) await new Promise(resolve => setTimeout(resolve, 20))
    return form.elements.title.value === '저장 실패'
  })()`)
  assert(formOk, 'Failed save cleared the title')
  assert(isDeepStrictEqual(await run('window.ieoon.getState()'), before), 'Failed save changed memory')
  rmdirSync(indexFile)
  renameSync(`${indexFile}.bak`, indexFile)
  assert(isDeepStrictEqual(files(), saved), 'Failed save changed files')
  assert(!readdirSync(dir).some(name => name.endsWith('.tmp')), 'Failed save left a temporary file')

  // 임시 파일 경로가 이미 쓰이고 있으면 저장을 거절하고 그 파일을 보존한다.
  const taken = `${indexFile}.tmp`
  writeFileSync(taken, 'keep')
  assert(throws(() => writeJson(indexFile, {}, taken)), 'Existing temporary file was reused')
  assert(readFileSync(taken, 'utf8') === 'keep', 'Existing temporary file was overwritten')
  assert(isDeepStrictEqual(files(), saved), 'Temporary file conflict changed files')
  rmSync(taken)

  // 다시 열면 목록, 마지막 선택, 작업별 데이터가 모두 돌아온다.
  await reopen()
  assert(isDeepStrictEqual(await run('window.ieoon.getState()'), before), 'State was not restored')
  const title = before.works.find(({ id }) => id === workId)?.title
  await run(`(async () => {
    while (document.querySelector('h1')?.textContent !== ${JSON.stringify(title)}) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  })()`)
  const trip = await run(`window.ieoon.selectWork(${JSON.stringify(tripId)})`)
  assert(isDeepStrictEqual(trip, { ...mockState, works: before.works }), 'Example work was not restored')
  assert(openStore(dir).getState().workId === tripId, 'Last selection was not saved')

  // 손상 검사는 복사본에서 한다.
  const copy = `${dir}-damaged`
  const copyIndex = join(copy, 'index.json')
  const reset = () => {
    rmSync(copy, { recursive: true, force: true })
    cpSync(dir, copy, { recursive: true })
  }
  const brokenIndexes = [
    '{broken',
    JSON.stringify({ version: 1, works: [{ id: '../outside', title: 'x' }], workId: null }),
    JSON.stringify({ version: 1, works: [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }], workId: 'a' })
  ]
  for (const text of brokenIndexes) {
    reset()
    writeFileSync(copyIndex, text)
    assert(throws(() => openStore(copy)), 'Damaged index was accepted')
    assert(readFileSync(copyIndex, 'utf8') === text, 'Damaged index was overwritten')
  }
  reset()
  rmSync(copyIndex)
  assert(throws(() => openStore(copy)), 'Lost index was treated as first run')
  // 예시 작업 파일 하나만 남아도 원본을 덮어쓰지 않는다.
  const tripFile = join(copy, 'works', `${tripId}.json`)
  for (const name of readdirSync(join(copy, 'works'))) {
    if (name !== `${tripId}.json`) rmSync(join(copy, 'works', name))
  }
  writeFileSync(tripFile, 'keep')
  assert(throws(() => openStore(copy)), 'Lone example work was treated as first run')
  assert(readFileSync(tripFile, 'utf8') === 'keep', 'Lone example work was overwritten')

  // 첫 실행에서 목록 저장이 실패하면 방금 만든 예시만 지우고, 다음 실행은 정상으로 시작한다.
  rmSync(copy, { recursive: true })
  assert(throws(() => openStore(copy, (file, value) => {
    if (file === copyIndex) throw new Error('Index write failed')
    writeJson(file, value)
  })), 'Failed first run was reported as success')
  assert(readdirSync(join(copy, 'works')).length === 0, 'Failed first run left the example work')
  const first = openStore(copy)
  assert(isDeepStrictEqual(first.getState(), mockState), 'First run did not recover')
  // 형식을 넣기 전에 저장한 예시에도 형식이 보인다.
  writeFileSync(tripFile, JSON.stringify({ ...JSON.parse(readFileSync(tripFile, 'utf8')), sources: mockState.sources.map(source => ({ ...source, ext: undefined })) }))
  assert(isDeepStrictEqual(openStore(copy).getState(), mockState), 'Saved example lost its file type')
  assert(first.getAllStates().length === mockState.works.length, 'Example works are missing or invalid')

  // 손상된 파일의 내용은 오류와 로그에 남기지 않는다.
  reset()
  const logged: unknown[] = []
  const { warn } = console
  console.warn = (...args) => { logged.push(...args) }
  try {
    writeFileSync(tripFile, 'PRIVATE')
    openStore(copy)
    writeFileSync(copyIndex, 'PRIVATE')
    openStore(copy)
  } catch (error) {
    logged.push(error)
  } finally {
    console.warn = warn
  }
  assert(logged.length === 3 && !inspect(logged).includes('PRIVATE'), 'Damaged content leaked to logs')

  reset()
  writeFileSync(copyIndex, JSON.stringify({ version: 1, works: before.works, workId: 'missing' }))
  assert(openStore(copy).getState().workId === tripId, 'Unknown selection was not replaced')

  // 작업 파일 하나가 손상돼도 나머지는 열리고, 손상된 작업은 목록과 파일에 남는다.
  reset()
  writeFileSync(tripFile, '{"revision":-1}')
  const store = openStore(copy)
  assert(isDeepStrictEqual(store.getState().works, before.works), 'Damaged work left the list')
  assert(throws(() => store.selectWork(tripId)), 'Damaged work was selected')
  assert(store.getState().workId === before.works[1].id, 'Healthy work was not selected')
  store.selectWork(workId)
  assert(isDeepStrictEqual(openStore(copy).getState(), before), 'Healthy work was not restored')
  assert(readFileSync(tripFile, 'utf8') === '{"revision":-1}', 'Damaged work was overwritten')

  // 목록이 손상된 채 시작하면 모든 호출을 거절하고 화면이 안내한다.
  writeFileSync(indexFile, '{broken')
  await reopen()
  const blocked: boolean = await run(`(async () => {
    while (!document.querySelector('[role="alert"]')) await new Promise(resolve => setTimeout(resolve, 20))
    const calls = [window.ieoon.getState(), window.ieoon.createWork('새 작업'), window.ieoon.selectWork('trip')]
    const results = await Promise.all(calls.map(call => call.then(() => false, () => true)))
    return results.every(Boolean) && !document.querySelector('form:has([name="title"])')
  })()`)
  assert(blocked, 'Damaged index did not block the app')
  assert(readFileSync(indexFile, 'utf8') === '{broken', 'Damaged index was overwritten by the app')
}
