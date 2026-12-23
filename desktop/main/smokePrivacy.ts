import type { BrowserWindow } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createActivity, type Sample } from './activity'
import { createAnalysis } from './analysis'
import { isExcluded, readExclusions, siteOf } from './exclusions'
import { createHandover } from './handover'
import { evidenceHashes, openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const refuses = (job: () => unknown) => {
  try { job() } catch { return true }
  return false
}
const chrome = 'com.google.Chrome'
const page = (title: string, url?: string): Sample => ({ app: 'Chrome', bundle: chrome, title, ...(url && { url }) })

function checkRules(dir: string) {
  for (const [input, expected] of [
    ['https://www.YouTube.com/watch?v=1', 'youtube.com'], ['youtube.com', 'youtube.com'], ['m.youtube.com/a', 'm.youtube.com'], [' example.org:8080 ', 'example.org'],
    ['한글.한국', 'xn--bj0bj06e.xn--3e0b707e'], ['', undefined], ['유튜브', undefined], ['a b.com', undefined], [null, undefined]
  ] as const) assert(siteOf(input) === expected, `Unexpected site: ${input} → ${siteOf(input)}`)
  const rules = readExclusions({ apps: [{ bundle: 'win.game', name: '게임' }, { bundle: 1 }], sites: ['youtube.com', 3], folders: [join(dir, '비밀'), ''] })
  assert(rules.apps.length === 1 && rules.sites.length === 1 && rules.folders.length === 1, 'Broken rules removed valid ones')
  for (const [target, expected] of [
    [{ bundle: 'win.game' }, true], [{ bundle: 'win.gamebar' }, false], [{ url: 'https://m.youtube.com/a' }, true], [{ url: 'https://notyoutube.com/' }, false],
    [{ url: 'https://example.org/youtube.com' }, false], [{ path: join(dir, '비밀', '안', 'a.pdf') }, true], [{ path: join(dir, '비밀 아님', 'a.pdf') }, false], [{}, false]
  ] as const) assert(isExcluded(rules, target) === expected, `Unexpected exclusion: ${JSON.stringify(target)}`)
}

/** 여러 자료가 한 작업에 섞였을 때 제외한 것만 빠지는지 확인한다. */
async function checkMixed(base: string) {
  const home = join(base, 'mixed')
  for (const name of ['비밀', '공개']) mkdirSync(join(home, name), { recursive: true })
  const at = (name: string) => join(home, name)
  const [secret, open, draft] = [at('비밀/일기.md'), at('공개/계획.md'), at('공개/초안.md')]
  for (const path of [secret, open, draft]) writeFileSync(path, '처음 내용')
  let time = Date.now() - 60 * 60_000
  let front: Sample | null = null
  const store = openStore(at('store'), undefined, target => activity.excludes(target))
  const activity = createActivity({ file: at('activity.json'), sample: async () => front, idle: () => 0, now: () => time, beforeResume: () => store.skipChanges() })
  const use = async (sample: Sample, seconds = 40) => {
    front = sample
    for (let passed = 0; passed < seconds; passed += 5) {
      time += 5000
      await activity.tick()
    }
  }
  const edit = (path: string, title: string): Sample => ({ app: 'Code', bundle: 'win.code', title, path })
  let target: string | null = null
  let sent = ''
  const handover = createHandover({
    activity, home, getStore: () => store, notify: () => {}, retryDelays: [],
    group: async body => {
      sent = JSON.stringify(body)
      const { activities } = body as { activities: { id: string }[] }
      return { body: { works: [{ workId: target, title: '섞인 작업', activityIds: activities.map(({ id }) => id), topics: [{ name: '메모', activityIds: activities.map(({ id }) => id) }] }] } }
    },
    analyze: async () => ({ error: { code: 'TIMEOUT', message: '' } })
  })
  const analysis = createAnalysis(() => store, () => ({ url: '', token: '' }), () => true, () => activity.exclusions())
  const payload = (id: string) => {
    const hidden = store.hiddenSources(id)
    return JSON.stringify(analysis.preview(id, store.getWork(id).data.sources.map(source => source.id).filter(source => !hidden.has(source))).payload)
  }
  activity.consent()

  // 정리하기 전에 본 파일을 멈춘 동안 고쳤으면 그 내용은 가져오지 않는다.
  await use(edit(draft, '초안.md - Code'))
  await use(edit(secret, '일기.md - Code'))
  await use(edit(open, '계획.md - Code'))
  await use(page('영상 제목', 'https://youtube.com/a'))
  await use(page('여행 지도', 'https://example.org/b'))
  activity.setPaused(true)
  writeFileSync(draft, '멈춘 동안 쓴 비밀')
  utimesSync(draft, new Date(time + 60_000), new Date(time + 60_000))
  for (const path of [secret, open]) utimesSync(path, new Date(time - 60 * 60_000), new Date(time - 60 * 60_000))
  time += 5 * 60_000
  activity.setPaused(false)
  await handover.run(true)
  const id = store.getState().workId!
  target = id
  const titles = store.getState().sources.map(({ evidence }) => evidence)
  assert(titles.includes('초안') && !titles.join().includes('멈춘 동안') && titles.join().includes('처음 내용'), `Paused edit was read: ${titles}`)

  // 폴더와 사이트를 제외하면 여러 창을 모은 앱 자료에서도 그 제목만 빠진다.
  const before = analysis.preview(id, store.getState().sources.map(source => source.id))
  activity.exclude('folders', at('비밀'))
  const late = await analysis.analyze(before.previewId)
  assert('error' in late && late.error.code === 'OUTDATED', 'Preview from before the exclusion was sent')
  store.outdateHidden()
  activity.exclude('sites', 'youtube.com')
  store.outdateHidden()
  assert(!/일기|영상 제목/.test(payload(id)) && payload(id).includes('계획.md - Code') && payload(id).includes('여행 지도'), 'Excluded title was sent')

  // 제외한 자료에서 끝낸 할 일은 새 요약에서 빠진 뒤에도 보내지 않고, 다른 자료의 할 일은 보낸다.
  const sourceOf = (path: string) => store.getState().sources.find(source => source.id === store.getFiles(id).find(file => file.path === path)?.id)!
  const task = (key: string, path: string) => ({ key, action: `${key} 할 일`, status: 'done' as const, evidenceHash: evidenceHashes(sourceOf(path).id, sourceOf(path).evidence)[0], userEdited: false })
  store.getWork(id).data.tasks.push(task('숨김', secret), task('공개', open))
  assert(!payload(id).includes('숨김 할 일') && payload(id).includes('공개 할 일'), 'Task from an excluded source was sent')
  const link = (path: string, text: string) => ({ text, sourceIds: [sourceOf(path).id] })
  const { revision, tasksRevision } = store.getWork(id).data
  store.saveBriefing({ workId: id, revision, tasksRevision, summary: [link(secret, '숨길 요약'), link(open, '보낼 요약')], suggestions: [], question: null }, 'mock')
  assert(store.getUncategorized().find(work => work.id === id)?.summary === '보낼 요약', 'Excluded summary was shared')

  // 파일을 연 앱을 제외하면 자동으로 찾은 파일도 읽거나 보내지 않고, 직접 고른 파일은 남는다.
  store.addFiles(id, [open])
  activity.exclude('apps', { bundle: 'win.code', name: 'Code' })
  store.outdateHidden()
  assert(store.watchedPaths().join() === open && !payload(id).includes('초안'), 'File from an excluded app was read')
  assert(!activity.apps().some(({ name }) => name === 'Code'), 'Excluded app stayed in the log')

  // 다시 시작할 때 읽지 못한 파일은 나중에 읽혀도 멈춘 동안의 변경을 기록하지 않는다.
  activity.setPaused(true)
  writeFileSync(open, '잠긴 동안 고침')
  renameSync(open, `${open}.locked`)
  activity.setPaused(false)
  renameSync(`${open}.locked`, open)
  assert(!store.refreshFiles() && !sourceOf(open).evidence.includes('잠긴'), 'Change behind a lock was recorded')
  writeFileSync(open, '다시 시작한 뒤 고침')
  assert(store.refreshFiles() && sourceOf(open).evidence.includes('다시 시작한 뒤'), 'Later change was missed')

  // 모든 자료를 제외한 작업은 분류 요청에 이름과 주제도 넣지 않는다.
  activity.exclude('apps', { bundle: chrome, name: 'Chrome' })
  activity.exclude('folders', at('공개'))
  await use({ app: '메모장', bundle: 'win.notepad', title: '장보기' }, 90)
  target = null
  await handover.run(true)
  assert(sent.includes('장보기') && !sent.includes('섞인 작업'), 'Excluded work was shared')
  assert(store.getUncategorized().every(work => work.id !== id || work.summary === ''), 'Excluded work was categorized')

  // 크롬을 제외하면 확장이 보낸 본문과 위치도 받지 않는다.
  activity.setContent(true)
  activity.addOrigins([], true)
  assert(!activity.addPage({ id: 'p', origin: 'https://example.org', title: '글', excerpt: '본문' }), 'Page from excluded Chrome was saved')

  // 작업만 지울 때 아직 정리하지 않은 활동은 이름이 같아도 남고, 정리한 활동은 모두 없어진다.
  await use({ app: '메모장', bundle: 'win.notepad', title: '장보기' })
  activity.forgetHandled()
  store.deleteAll()
  assert(activity.pending().length === 1 && activity.status().count === 1, 'Unsorted activity was erased')
}

/** 제외 목록, 시간제 일시정지, 삭제 범위를 확인한다. */
export async function checkPrivacy(win: BrowserWindow, base: string, reopen: () => Promise<void>) {
  const dir = realpathSync.native(mkdtempSync(join(base, 'privacy-')))
  checkRules(dir)
  await checkMixed(dir)
  const home = join(dir, 'home')
  for (const name of ['비밀', '공개']) mkdirSync(join(home, name), { recursive: true })
  const secret = join(home, '비밀', '일기.pdf')
  const open = join(home, '공개', '강의.pdf')
  const note = join(home, '비밀', '메모.md')
  for (const path of [secret, open, note]) writeFileSync(path, '처음')

  const file = join(dir, 'activity.json')
  let time = Date.now() - 60 * 60_000
  let front: Sample | null = null
  let resumed = 0
  let resumeFails = false
  const store = openStore(join(dir, 'store'), undefined, target => activity.excludes(target))
  const activity = createActivity({
    file, sample: async () => front, idle: () => 0, now: () => time, onResume: () => { resumed += 1 },
    beforeResume: () => {
      if (resumeFails) throw new Error('Disk is full')
      store.skipChanges()
    }
  })
  const use = async (sample: Sample | null, seconds = 30) => {
    front = sample
    for (let passed = 0; passed < seconds; passed += 5) {
      time += 5000
      await activity.tick()
    }
  }
  const titles = () => [...new Set(activity.pending().map(({ title }) => title))].join()
  const doc = (title: string, path: string): Sample => ({ app: 'Acrobat', bundle: 'win.acrobat', title, path })
  activity.consent()

  // 제외한 사이트와 일반 사이트를 번갈아 써도 새 기록과 분석 요청에는 일반 사이트만 있다.
  await use(page('제외 전 영상', 'https://youtube.com/0'))
  await use(doc('일기', secret))
  activity.exclude('sites', 'youtube.com')
  activity.exclude('folders', join(home, '비밀'))
  assert(!activity.pending().length && !readFileSync(file, 'utf8').includes('제외 전 영상'), 'Excluded activity stayed in the log')
  for (let round = 0; round < 2; round++) {
    await use(page('숙소 비교', 'https://example.org/a'))
    await use(page('재미있는 영상', 'https://www.youtube.com/watch'))
    await use(page('주소 모름'))
    await use({ ...page('주소는 확인함'), bundle: 'win.chrome', siteChecked: true })
    await use(doc('일기', secret))
    await use(doc('강의', open))
    await use({ app: '게임', bundle: 'win.game', title: '게임 화면' })
  }
  assert(titles() === '숙소 비교,주소는 확인함,강의,게임 화면', `Unexpected activity: ${titles()}`)
  activity.exclude('apps', activity.apps().find(({ name }) => name === '게임')!)
  await use({ app: '게임', bundle: 'win.game', title: '게임 화면' })
  activity.flush()
  assert(!/영상|일기|주소 모름|게임 화면|siteChecked/.test(JSON.stringify(JSON.parse(readFileSync(file, 'utf8')).entries)), 'Excluded activity was saved')

  let sent = ''
  let during = () => {}
  const handover = createHandover({
    activity, home, getStore: () => store, notify: () => {},
    group: async body => {
      sent = JSON.stringify(body)
      const { activities } = body as { activities: { id: string }[] }
      during()
      return { body: { works: [{ workId: null, title: '여행 공부', activityIds: activities.map(({ id }) => id) }] } }
    },
    analyze: async () => ({ error: { code: 'TIMEOUT', message: '' } })
  })
  const count = store.getState().works.length
  // 정리를 기다리는 동안 제외 목록을 바꾸면 늦은 결과를 쓰지 않는다.
  during = () => activity.exclude('sites', 'example.net')
  await handover.run()
  during = () => {}
  assert(store.getState().works.length === count, 'Result from before the exclusion was used')
  await handover.run()
  assert(sent.includes('숙소 비교') && sent.includes('강의') && !/영상|일기|게임|주소 모름/.test(sent), 'Excluded activity was sent')
  const id = store.getState().workId!
  assert(store.getState().works.length === count + 1 && store.getDocs(id).map(({ path }) => path).join() === open, 'Unexpected sources')

  // 껐다 켜도 제외 목록이 남고, 확장이 보낸 본문도 받지 않는다.
  const again = createActivity({ file, idle: () => 0, now: () => time })
  assert(again.exclusions().sites.join() === 'youtube.com,example.net' && again.excludes({ path: secret }), 'Exclusions were not kept')
  activity.setContent(true)
  activity.addOrigins([], true)
  const web = (origin: string, title: string) => activity.addPage({ id: title, origin, title, excerpt: '본문' })
  assert(!web('https://m.youtube.com', '영상') && web('https://example.org', '글') && activity.pageCount() === 1, 'Excluded page was saved')

  // 이미 만든 작업에 든 자료도 제외하면 분석에 보내지 않고, 요약을 갱신 대상으로 만든다.
  const analysis = createAnalysis(() => store, () => ({ url: '', token: '' }))
  const all = store.getState().sources.map(source => source.id)
  const docId = store.getDocs(id)[0].id
  const before = store.getState().revision
  activity.exclude('folders', join(home, '공개'))
  store.outdateHidden()
  assert(store.getState().revision === before + 1 && store.getState().sources.find(source => source.id === docId)?.excluded === true, 'Excluded source was not marked')
  assert(refuses(() => analysis.preview(id, all)) && refuses(() => analysis.preview(id, [docId])), 'Excluded source was accepted')
  const { payload } = analysis.preview(id, all.filter(source => source !== docId))
  assert(!JSON.stringify(payload).includes('강의'), 'Excluded source was sent')
  activity.include('folders', join(home, '공개'))
  assert(!store.hiddenSources(id).size, 'Included source stayed hidden')

  // 제외한 폴더의 파일은 등록하거나 다시 읽지 않고, 해제해도 그동안의 변경은 가져오지 않는다.
  assert(refuses(() => store.addFiles(id, [note])), 'File in an excluded folder was added')
  activity.include('folders', join(home, '비밀'))
  store.addFiles(id, [note])
  const evidence = () => store.getState().sources.find(({ kind }) => kind === 'file')?.evidence
  activity.exclude('folders', join(home, '비밀'))
  writeFileSync(note, '제외한 동안')
  assert(!store.refreshFiles() && !store.watchedPaths().length, 'Excluded file was read')
  store.skipChanges(target => activity.excludes(target))
  activity.include('folders', join(home, '비밀'))
  assert(!store.refreshFiles() && evidence() === '처음', 'Change during exclusion was recorded')

  // 시간을 정해 멈추면 그동안 기록하지 않고, 시간이 지나면 저절로 다시 시작한다.
  activity.setPaused(true, 30)
  const until = activity.status().pausedUntil!
  assert(until === time + 30 * 60_000 && createActivity({ file, idle: () => 0, now: () => time }).status().pausedUntil === until, 'Pause end was not kept')
  await use(page('멈춘 동안', 'https://example.org/b'), 60)
  writeFileSync(note, '멈춘 동안 고침')
  assert(activity.status().paused && !titles().includes('멈춘 동안'), 'Recorded during a timed pause')
  time = until
  resumeFails = true
  await use(page('아직 멈춤', 'https://example.org/c'), 5)
  assert(activity.status().paused && !resumed, 'Resumed after a failure')
  resumeFails = false
  await use(page('다시 시작', 'https://example.org/d'), 20)
  assert(!activity.status().paused && activity.status().pausedUntil === null && resumed === 1 && titles().includes('다시 시작') && !titles().includes('아직'), 'Did not resume on time')
  assert(!store.refreshFiles() && evidence() === '처음', 'Change during a timed pause was recorded')
  activity.setPaused(true)
  time += 24 * 60 * 60_000
  await use(page('계속 멈춤', 'https://example.org/e'), 10)
  assert(activity.status().paused && resumed === 1, 'Untimed pause ended by itself')
  activity.setPaused(false)

  // 본문 동의를 거두면 기다리던 분석에서도 발췌를 뺀다.
  store.addActivity(id, '여행 공부', {
    windows: [], paths: [], docs: [{ path: open, bundle: 'win.acrobat', excerpt: ['첫 쪽: 비밀 본문'] }], lastActiveAt: new Date().toISOString()
  })
  const waiting = analysis.preview(id, [docId])
  assert(JSON.stringify(waiting.payload).includes('비밀 본문') && store.countExcerpts() === 1, 'Excerpt was not prepared')
  activity.setContent(false)
  store.dropExcerpts(() => true, true)
  const late = await analysis.analyze(waiting.previewId)
  assert('error' in late && late.error.code === 'OUTDATED', 'Withdrawn excerpt was sent')
  assert(!JSON.stringify(analysis.preview(id, [docId]).payload).includes('비밀 본문') && !activity.pageCount() && !store.countExcerpts(), 'Excerpt remained')

  // 작업을 모두 지우면 보관함까지 비고, 다시 열어도 예시가 되살아나지 않는다. 원본은 그대로다.
  store.archiveWork(id)
  store.deleteAll()
  const works = join(dir, 'store', 'works')
  assert(!store.getArchive().length && !readdirSync(works).length && existsSync(open), 'Works remained')
  assert(!openStore(join(dir, 'store')).getState().works.length, 'Examples came back')

  // 화면: 사이트를 제외하고, 시간을 정해 멈추고, 지워질 내용을 확인한 뒤 작업만 지운다.
  await reopen()
  const problem: string | null = await win.webContents.executeJavaScript(`(async () => {
    const until = async test => { while (!await test()) await new Promise(resolve => setTimeout(resolve, 20)) }
    await until(() => document.getElementById('activity'))
    const sheet = document.getElementById('activity')
    const button = name => [...sheet.querySelectorAll('button')].find(item => item.textContent.includes(name))
    if (sheet.querySelector('.privacy')) return 'Settings were shown before consent'
    button('동의하고 시작').click()
    await until(() => sheet.querySelector('.privacy') || sheet.textContent.includes('권한이 필요해요'))
    if (!sheet.querySelector('.privacy')) return null
    const form = sheet.querySelector('.privacy form')
    form.elements.site.value = '유튜브'
    form.requestSubmit()
    await until(() => sheet.textContent.includes('사이트 주소를 확인해 주세요'))
    form.elements.site.value = 'https://www.youtube.com/'
    form.requestSubmit()
    await until(() => sheet.querySelector('.privacy .sites')?.textContent.includes('youtube.com'))
    button('해제').click()
    await until(async () => !(await window.ieoon.getActivity()).excluded.sites.length)
    button('30분만 멈추기').click()
    await until(() => sheet.textContent.includes('에 다시 시작해요'))
    button('지금 다시 기록').click()
    await until(async () => !(await window.ieoon.getActivity()).paused)
    if (!button('고른 정보 지우기').disabled) return 'Erase was allowed without a choice'
    sheet.querySelectorAll('.privacy .check input')[1].click()
    await until(() => sheet.querySelector('.privacy .plan'))
    const text = sheet.querySelector('.privacy .plan').textContent
    if (!text.includes('보관함을 포함한 모든 작업') || !text.includes('원본 파일')) return 'Erase result was not shown'
    const { works } = await window.ieoon.getState()
    button('고른 정보 지우기').click()
    await until(() => button('되돌릴 수 없어요'))
    if (!works.length || (await window.ieoon.getState()).works.length !== works.length) return 'Erased without confirmation'
    button('되돌릴 수 없어요').click()
    await until(() => document.querySelector('h1')?.textContent.includes('어제의 나에게'))
    for (const bad of [[], ['all'], null]) if (await window.ieoon.erase(bad).then(() => true, () => false)) return 'Invalid scope was accepted'
    for (const bad of [0, 1.5, 9999, null]) if (await window.ieoon.pauseFor(bad).then(() => true, () => false)) return 'Invalid pause was accepted'
    return (await window.ieoon.getState()).works.length ? 'Works remained after erase' : null
  })()`)
  assert(problem === null, problem ?? '')
}
