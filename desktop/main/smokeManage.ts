import type { BrowserWindow } from 'electron'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkState } from '../shared/state'
import { createActivity, type Sample } from './activity'
import { createCategorizer } from './categorize'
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
    activity, getStore: () => store, notify: () => {}, retryDelays: [],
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

export async function checkArchive(win: BrowserWindow, base: string) {
  const dir = mkdtempSync(join(base, 'archive-'))
  const storeDir = join(dir, 'store')
  const refuses = (job: () => unknown) => {
    try { job() } catch { return true }
    return false
  }
  const store = openStore(storeDir)
  const id = store.createWork('자료구조 과제').workId!
  const note = join(dir, '메모.md')
  writeFileSync(note, '과제')
  store.addFiles(id, [note])
  const suggest = (evidenceHash: string) => store.saveBriefing({
    workId: id, revision: 1, tasksRevision: 0, question: null, summary: [{ text: '과제를 적었어요.', sourceIds: [] }],
    suggestions: [{ key: 'k', action: '제출하기', evidenceHash, reason: '', sourceIds: [] }]
  }, 'mock')
  const tasks = () => store.getArchive().filter(item => item.workId === id && item.kind === 'task')

  // 완료한 일은 시각과 함께 남고, 되돌리면 빠진다. 근거가 바뀌어 다시 끝낸 일은 따로 남는다.
  suggest('h1')
  store.updateTask(id, 'k', { status: 'done' })
  assert(tasks().length === 1 && !!tasks()[0].at, 'Finished task was not archived')
  assert(!('done' in store.getState()), 'Archive data leaked into the state')
  store.updateTask(id, 'k', { status: 'open' })
  assert(!tasks().length, 'Reopened task stayed in the archive')
  store.updateTask(id, 'k', { status: 'done' })
  suggest('h2')
  store.updateTask(id, 'k', { status: 'done' })
  assert(tasks().length === 2, 'Earlier finished task was lost')

  // 보관한 작업은 첫 화면과 감시에서 빠지고, 다시 켜도 보관함에 남는다.
  for (const value of ['missing', '', 1, null]) assert(refuses(() => store.archiveWork(value)), 'Invalid work was archived')
  for (const value of ['공부', 1, undefined]) assert(refuses(() => store.setCategory(id, value)), 'Invalid category was saved')
  store.setCategory(id, '학업')
  const hidden = store.archiveWork(id)
  assert(hidden.workId !== id && hidden.works.every(work => work.id !== id && !('category' in work)), 'Archived work was still listed')
  assert(!store.watchedPaths().length && refuses(() => store.selectWork(id)) && refuses(() => store.addFiles(id, [note])), 'Archived work was still recording')
  const kept = openStore(storeDir).getArchive().find(item => item.id === id)
  assert(kept?.category === '학업' && kept.summary === '과제를 적었어요.' && !!kept.at, 'Archive was not kept')

  // 보관하기 전의 활동으로는 작업을 다시 만들지 않는다. (정리에 쓰는 기록은 1시간 전 것이다)
  const count = store.getState().works.length
  const old = await summarize(dir, store, { workId: id, title: '자료구조 과제', activityIds: ['a1'] })
  assert(old.sent.includes(id) && !old.analyzed.length && store.getState().works.length === count, 'Archived work came back')
  // 자동 정리가 준 카테고리는 저장하되, 이미 정한 카테고리는 바꾸지 않고 모르는 값은 버린다.
  const categoryOf = (target: string) => {
    store.archiveWork(target)
    return store.getArchive().find(item => item.id === target)?.category
  }
  const trip = (await summarize(dir, store, { workId: null, title: '제주', activityIds: ['a1'], category: '여행' })).analyzed[0]
  await summarize(dir, store, { workId: trip, title: '제주', activityIds: ['a1'], category: '쇼핑' })
  const odd = (await summarize(dir, store, { workId: null, title: '모름', activityIds: ['a1'], category: '이상함' })).analyzed[0]
  assert(categoryOf(trip) === '여행' && categoryOf(odd) === null, 'Unexpected category')
  // 한 작업 안에서 주제별로 자료와 시간을 나누고, 자리가 모자라면 본 지 오래된 자료부터 뺀다.
  const chrome = 'com.google.Chrome'
  const page = (title: string, topic: string) => ({ app: 'Chrome', bundle: chrome, title, url: `https://example.org/${title}`, topic })
  const add = (target: string | null, windows: ReturnType<typeof page>[], minutes: number) => store.addActivity(target, '운영체제 공부', {
    windows, paths: [], lastActiveAt: new Date().toISOString(), topics: [...new Set(windows.map(item => item.topic))].map(name => ({ name, minutes }))
  })
  const study = add(null, [page('FCFS', '스케줄링'), page('LRU', '가상 메모리')], 60)
  add(study, [page('RR', '스케줄링')], 30)
  const split = store.getState()
  assert(split.sources.map(source => `${source.topic}:${source.evidence}`).join() === '스케줄링:FCFS\nRR,가상 메모리:LRU', 'Topics were mixed')
  assert(split.topics?.map(({ name, minutes }) => name + minutes).join() === '스케줄링90,가상 메모리60', 'Unexpected topic time')
  assert(store.getApps(study).map(({ url }) => url?.split('/').at(-1)).join() === 'RR,LRU', 'Topic lost its last page')
  for (let count = 0; count < 19; count++) add(study, [page(`p${count}`, `주제 ${count}`)], 1)
  const full = store.getState()
  assert(full.sources.length === 20 && !full.sources.some(({ topic }) => topic === '가상 메모리') && full.sources.some(({ topic }) => topic === '스케줄링') &&
    store.getApps(study).length === 20 && !('seen' in full), 'Oldest source was not replaced')
  const grouped = await summarize(dir, store, { workId: study, title: '운영체제 공부', activityIds: ['a1'], topics: [{ name: '동시성', activityIds: ['a1'] }] })
  assert(grouped.sent.includes('주제 18') && store.getState().topics?.[0].name === '동시성' && store.getState().sources.at(-1)?.topic === '동시성', 'Topic was not saved')
  store.deleteWork(study)

  // 카테고리가 없는 작업은 보관한 뒤에도 채우고, 사용자가 고른 미분류와 기다리는 동안 정한 값은 그대로 둔다.
  const [plain, chosen, late] = ['중간고사 정리', '비워 둘 작업', '늦은 작업'].map(title => store.createWork(title).workId!)
  store.archiveWork(plain)
  store.setCategory(chosen, null)
  const asked: string[] = []
  let allow = false
  const categorize = createCategorizer({
    getStore: () => store, allowed: () => allow, notify: () => {},
    ask: async body => {
      const { works } = body as { works: { id: string }[] }
      asked.push(...works.map(work => work.id))
      if (works.some(work => work.id === late)) store.setCategory(late, '업무')
      return { body: { works: works.map(work => ({ id: work.id, category: work.id === odd ? '이상함' : '학업' })) } }
    }
  })
  await categorize()
  assert(!asked.length, 'Category was requested without consent')
  allow = true
  await categorize()
  assert(asked.includes(plain) && !asked.includes(chosen) && !asked.includes(trip), 'Unexpected works were sent')
  assert(categoryOf(plain) === '학업' && categoryOf(chosen) === null && categoryOf(late) === '업무' && categoryOf(odd) === null, 'Category was not filled')
  for (const work of [plain, chosen, late]) store.deleteWork(work)
  assert(store.restoreWork(id).works.some(work => work.id === id) && store.watchedPaths().length === 1, 'Work was not restored')
  store.deleteWork(id)
  assert(!store.getArchive().some(item => item.workId === id), 'Deleted work stayed in the archive')

  // 화면에서 보관하고, 카테고리를 바꾸고, 두 가지로 보고, 되돌린다.
  const problem: string | null = await win.webContents.executeJavaScript(`(async () => {
    const until = async test => { while (!await test()) await new Promise(resolve => setTimeout(resolve, 20)) }
    const button = (area, name) => [...document.querySelectorAll(area + ' button')].find(item => item.textContent === name)
    const { works, workId } = await window.ieoon.getState()
    if (document.querySelector('.back')?.checkVisibility()) document.querySelector('.back').click()
    await until(() => document.querySelector('.works'))
    const form = document.querySelector('form:has([name="title"])')
    form.elements.title.value = '화면에서 보관할 작업'
    form.requestSubmit()
    await until(() => document.querySelector('h1')?.textContent === '화면에서 보관할 작업')
    button('.delete', '완료하고 보관').click()
    await until(() => document.querySelector('.works') && !document.querySelector('.back')?.checkVisibility())
    if ((await window.ieoon.getState()).works.length !== works.length) return 'Archived work was listed'
    button('.controls', '보관함').click()
    const row = () => [...document.querySelectorAll('.archive li')].find(item => item.textContent.includes('화면에서 보관할 작업'))
    const folder = key => [...document.querySelectorAll('.archive-folder')].find(item => item.dataset.group === key)
    const openFolder = key => folder(key).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await until(() => folder(''))
    if (row() || !folder('학업')) return 'Expected category folders without archive rows'
    button('.archive', '월별').click()
    const now = new Date()
    const month = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')
    await until(() => folder(month))
    folder(month).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await until(row)
    if (row().closest('section').dataset.group !== month) return 'Not grouped by month'
    button('.archive', '카테고리별').click()
    await until(() => folder(''))
    openFolder('')
    await until(() => row()?.closest('section').dataset.group === '')
    const select = row().querySelector('select')
    select.value = '업무'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await until(() => !row())
    document.querySelector('.archive .back').click()
    await until(() => folder('업무'))
    openFolder('업무')
    await until(() => row()?.closest('section').dataset.group === '업무')
    ;[...row().querySelectorAll('button')].find(item => item.textContent === '되돌리기').click()
    await until(() => !row())
    document.querySelector('.archive .back').click()
    await until(() => folder('학업'))
    document.querySelector('.archive .back').click()
    await until(() => document.querySelector('.works'))
    const restored = (await window.ieoon.getState()).works.find(({ title }) => title === '화면에서 보관할 작업')
    if (!restored) return 'Work was not restored'
    await window.ieoon.deleteWork(restored.id)
    const left = (await window.ieoon.selectWork(workId)).works
    return JSON.stringify(left) === JSON.stringify(works) ? null : 'Unexpected works after restore'
  })()`)
  assert(problem === null, problem ?? '')
}
