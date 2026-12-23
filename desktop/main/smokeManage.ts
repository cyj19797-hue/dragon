import type { BrowserWindow } from 'electron'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkState } from '../shared/state'
import { createActivity, type Sample } from './activity'
import { createHandover, type Group } from './handover'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 1분 동안 쓴 창 하나를 정해 둔 작업으로 묶어 정리한다. */
async function summarize(dir: string, store: ReturnType<typeof openStore>, group: Group, during = () => {}) {
  let time = Date.now() - 60 * 60 * 1000
  const front: Sample = { app: 'Chrome', bundle: 'com.google.Chrome', title: '숙소 비교' }
  const activity = createActivity({ file: join(dir, 'activity.json'), sample: async () => front, idle: () => 0, now: () => time })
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
  return { sent, analyzed, activity }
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
  const press = (name: string, expected: boolean) => run(`(async () => {
    const until = async test => { while (!await test()) await new Promise(resolve => setTimeout(resolve, 20)) }
    const button = () => [...document.querySelectorAll('.setting button')].find(item => item.textContent === '${name}' && !item.disabled)
    await until(button)
    button().click()
    await until(async () => (await window.ieoon.getState()).paused === ${expected} &&
      document.querySelector('.state').textContent.includes('${expected ? '기록 멈춤' : '기록 중'}'))
  })()`)
  assert(!previous.paused, 'Pause check needs a recording work')
  await press('일시정지', true)
  await press('기록 재개', false)
}
