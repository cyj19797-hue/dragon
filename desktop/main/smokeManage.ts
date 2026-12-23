import type { BrowserWindow } from 'electron'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkState } from '../shared/state'
import { createActivity, type Sample } from './activity'
import { createHandover, type Group } from './handover'
import { openStore, writeJson } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 1분 동안 쓴 창 하나를 정해 둔 작업으로 묶어 정리한다. */
async function summarize(dir: string, store: ReturnType<typeof openStore>, group: Group, during = () => {}) {
  let time = Date.now() - 60 * 60 * 1000
  const front: Sample = { app: 'Chrome', bundle: 'com.google.Chrome', title: '숙소 비교' }
  // 이미 정리한 기록으로 넘어가지 않게 매번 새 파일을 쓴다.
  const file = join(mkdtempSync(join(dir, 'log-')), 'activity.json')
  const activity = createActivity({ file, sample: async () => front, idle: () => 0, now: () => time })
  activity.consent()
  for (let passed = 0; passed <= 90; passed += 5) {
    time += 5000
    await activity.tick()
  }
  let sent = ''
  const analyzed: string[] = []
  await createHandover({
    activity, getStore: () => store, notify: () => {},
    group: async body => { sent = JSON.stringify(body); during(); return { body: { works: [group] } } },
    analyze: async id => { analyzed.push(id); return { error: { code: 'TIMEOUT', message: '' } } }
  }).run()
  assert(!!sent, 'Activity was not sent')
  return { sent, analyzed, activity, file }
}

export async function checkPause(win: BrowserWindow, base: string) {
  const dir = mkdtempSync(join(base, 'pause-'))
  const store = openStore(join(dir, 'store'))
  const id = store.createWork('여행').workId!
  const note = join(dir, '메모.md')
  writeFileSync(note, '처음')
  store.addFiles(id, [note])
  const evidence = () => store.getState().sources[0].evidence

  for (const value of ['true', 1, null, undefined]) {
    let refused = false
    try { store.setPaused(id, value) } catch { refused = true }
    assert(refused && !store.getState().paused, 'Invalid pause value was accepted')
  }
  // 멈춘 동안의 변경은 재개해도 가져오지 않고, 재개한 뒤의 변경만 기록한다.
  const before = store.getState().revision
  assert(store.setPaused(id, true).paused && !store.watchedPaths().length, 'Paused work was still watched')
  writeFileSync(note, '멈춘 동안')
  assert(!store.refreshFiles() && openStore(join(dir, 'store')).getState().paused, 'Pause was not kept')
  assert(!store.setPaused(id, false).paused && store.watchedPaths().length === 1, 'Work was not resumed')
  assert(!store.refreshFiles() && evidence() === '처음' && store.getState().revision === before, 'Change during pause was recorded')
  writeFileSync(note, '재개한 뒤')
  assert(store.refreshFiles() && evidence() === '재개한 뒤', 'Change after resume was not recorded')

  // 멈춘 작업의 활동은 그 작업에도, 새 작업에도 넣지 않는다.
  const count = store.getState().works.length
  const same = { workId: id, title: '여행', activityIds: ['a1'] }
  store.setPaused(id, true)
  const paused = await summarize(dir, store, same)
  assert(paused.sent.includes(id) && !paused.analyzed.length && !paused.activity.pending().length, 'Paused work was summarized')
  store.setPaused(id, false)
  const late = await summarize(dir, store, same, () => store.setPaused(id, true))
  assert(!late.analyzed.length && store.getState().sources.length === 1 && store.getState().works.length === count, 'Late pause was ignored')

  // 화면의 버튼으로 멈추고 재개한다.
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const previous: WorkState = await run('window.ieoon.getState()')
  const press = (expected: boolean) => run(`(async () => {
    const until = async test => { while (!await test()) await new Promise(resolve => setTimeout(resolve, 20)) }
    const button = () => document.querySelector('.toggle[aria-checked="${expected}"]')
    await until(button)
    button().click()
    await until(async () => (await window.ieoon.getState()).paused === ${expected} &&
      document.querySelector('.state').textContent.includes('${expected ? '기록 멈춤' : '기록 중'}'))
  })()`)
  assert(!previous.paused, 'Pause check needs a recording work')
  await press(true)
  await press(false)
}

export async function checkDelete(win: BrowserWindow, base: string) {
  const dir = mkdtempSync(join(base, 'delete-'))
  const storeDir = join(dir, 'store')
  const fileOf = (id: string) => join(storeDir, 'works', `${id}.json`)
  const refuses = (job: () => unknown) => {
    try { job() } catch { return true }
    return false
  }
  let failIndex = false
  const store = openStore(storeDir, (file, value) => {
    if (failIndex && file.endsWith('index.json')) throw new Error('Disk is full')
    writeJson(file, value)
  })
  const examples = store.getState().works
  const [first] = examples
  const id = store.createWork('지울 작업').workId!
  const note = join(dir, '메모.md')
  writeFileSync(note, '원본')
  store.addFiles(id, [note])

  // 없는 작업은 거절하고, 저장하지 못하면 작업을 그대로 둔다.
  for (const value of ['missing', '', 1, null, undefined]) assert(refuses(() => store.deleteWork(value)), 'Invalid work was deleted')
  failIndex = true
  assert(refuses(() => store.deleteWork(id)) && store.getState().workId === id && existsSync(fileOf(id)), 'Failed delete lost the work')
  failIndex = false

  // 묶인 활동 기록도 지워 다음 정리에서 다시 생기지 않게 한다. 다른 창의 기록은 남긴다.
  const { activity, file, analyzed: made } = await summarize(dir, store, { workId: id, title: '여행', activityIds: ['a1'] })
  assert(made.join() === id && store.getWindows(id).length === 1, 'Activity was not grouped')
  const total = activity.status().count
  activity.forget([{ bundle: 'com.google.Chrome', title: '다른 창' }])
  assert(total > 0 && activity.status().count === total, 'Other activity was deleted')
  activity.forget(store.getWindows(id))
  assert(activity.status().count === 0 && !readFileSync(file, 'utf8').includes('숙소 비교'), 'Activity remained')

  // 지운 작업은 다시 열어도 없고, 원본과 다른 작업은 그대로다.
  const state = store.deleteWork(id)
  assert(state.workId === first.id && state.works.length === examples.length && !existsSync(fileOf(id)), 'Work was not deleted')
  assert(readFileSync(note, 'utf8') === '원본' && openStore(storeDir).getState().works.length === examples.length, 'Delete was not kept')
  // 정리를 기다리는 동안 지운 작업은 다시 만들지 않는다.
  const late = store.createWork('곧 지울 작업').workId!
  const { analyzed } = await summarize(dir, store, { workId: late, title: '여행', activityIds: ['a1'] }, () => store.deleteWork(late))
  assert(!analyzed.length && store.getState().works.length === examples.length, 'Deleted work came back')
  // 마지막 작업까지 지우면 빈 상태로 다시 열리고 예시가 되살아나지 않는다.
  for (const work of examples) store.deleteWork(work.id)
  assert(store.getState().workId === null && !openStore(storeDir).getState().works.length, 'Empty list was not kept')

  // 화면에서 확인을 거쳐 지우면 첫 화면으로 돌아간다.
  const problem: string | null = await win.webContents.executeJavaScript(`(async () => {
    const until = async test => { while (!await test()) await new Promise(resolve => setTimeout(resolve, 20)) }
    const button = name => [...document.querySelectorAll('.delete button')].find(item => item.textContent === name)
    const { works, workId } = await window.ieoon.getState()
    if (document.querySelector('.back')?.checkVisibility()) document.querySelector('.back').click()
    await until(() => document.querySelector('.works'))
    const form = document.querySelector('form:has([name="title"])')
    form.elements.title.value = '화면에서 지울 작업'
    form.requestSubmit()
    await until(() => document.querySelector('h1')?.textContent === '화면에서 지울 작업')
    button('작업 삭제').click()
    await until(() => button('취소'))
    if ((await window.ieoon.getState()).works.length !== works.length + 1) return 'Deleted without confirmation'
    button('지우기').click()
    await until(() => document.querySelector('.works') && !document.querySelector('.back')?.checkVisibility())
    // 다음 검사가 보던 작업에서 이어지게 되돌린다.
    const left = (await window.ieoon.selectWork(workId)).works
    return JSON.stringify(left) === JSON.stringify(works) ? null : 'Unexpected works after delete'
  })()`)
  assert(problem === null, problem ?? '')
}
