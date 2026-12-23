import { shell } from 'electron'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AnalysisError } from '../shared/state'
import { cleanSample, createActivity, type Sample } from './activity'
import { createHandover, mergeWindows, type Group } from './handover'
import { appLauncher, openSources } from './openSources'
import { describePlace, documentOpener, pickImported, splitPlace } from './places'
import { popupOf } from './popup'
import { safeAddress } from './webAddress'
import { fileNames, findOpenFile, findWindowsRecent, localPath, openWindowsApp, pathsIn, readWindowsFront } from './windows'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const window = (title: string, bundle = 'com.google.Chrome', app = 'Chrome'): Sample => ({ app, bundle, title })

/** 제목 정리, 열린 파일 찾기, 최근 문서, 감지 프로세스를 확인한다. 실제 최근 문서 대신 임시 폴더를 쓴다. */
async function checkWindows(base: string) {
  for (const [bundle, title, expected] of [
    ['win.msedge', '숙소 비교 외 페이지 2개 - 개인 - Microsoft\u200b Edge', '숙소 비교'],
    ['win.chrome', '숙소 비교 - Chrome', '숙소 비교'], ['win.hwp', '보고서.hwp [C:\\내 문서\\] - 한글', '보고서.hwp - 한글'], ['win.kakaotalk', '카카오톡', undefined], ['win.electron', '이어온', undefined]
  ] as const) assert(cleanSample(window(title, bundle))?.title === expected, `Unexpected Windows title: ${title}`)
  assert(fileNames('notepad', '*메모 - 정리.txt - 메모장').includes('메모 - 정리.txt'), 'File name was not found')
  assert(fileNames('notepad', '메모 - 메모장').includes('메모.md') && !fileNames('chrome', 'README.md - Chrome').length, 'Unexpected file name')
  assert(pathsIn(['"C:\\a b\\notepad.exe" "D:\\내 글\\메모.txt"', 'x.exe C:\\메모.txt.bak'], ['메모.txt']).join() === 'D:\\내 글\\메모.txt', 'Unexpected started file')
  assert(fileNames('hwp', '보고서.hwp [C:\\내 문서\\] - 한글').join() === 'C:\\내 문서\\보고서.hwp', 'Folder in the title was not used')
  assert(!fileNames('someapp', '메모 - 앱').length, 'Title without extension was used')

  const dir = realpathSync.native(mkdtempSync(join(base, 'windows-')))
  const recent = join(dir, 'recent')
  mkdirSync(recent)
  const put = (folder: string, link: string) => {
    mkdirSync(join(dir, folder))
    const path = join(dir, folder, '메모.txt')
    writeFileSync(path, folder)
    assert(shell.writeShortcutLink(join(recent, link), { target: path }), 'Shortcut was not made')
    return path
  }
  const none = async () => []
  const first = put('하나', '메모.lnk')
  assert(await findOpenFile('notepad', '메모 - 메모장', recent, none) === first, 'Open file was not found')
  assert(await findOpenFile('notepad', '메모.txt - 메모장', recent, async () => { throw new Error('No index') }) === first, 'Missing index blocked the search')
  assert(await findOpenFile('chrome', '메모.txt - Chrome', recent, none) === undefined, 'Web page was treated as a file')
  assert((await findWindowsRecent(['txt'], recent)).some(({ path, lastUsedAt }) => path === first && !!lastUsedAt), 'Recent file was not found')
  const second = put('둘', '메모 (2).lnk')
  assert(await findOpenFile('notepad', '메모 - 메모장', recent, none) === undefined, 'Ambiguous file was used')
  assert(await findOpenFile('notepad++', `${second} - Notepad++`, recent, none) === second, 'Full path was not used')

  const shared = `\\\\localhost\\${second.replace(':', '$')}`
  assert(await findOpenFile('notepad++', `${shared} - Notepad++`, recent, async () => [shared]) === undefined, 'Network path was opened')

  // 앱이 알려 준 경로는 이 PC의 파일일 때만 쓴다.
  const pdf = join(dir, '논문 1.pdf')
  writeFileSync(pdf, '')
  const typed = pdf.replaceAll('\\', '/')
  for (const value of [pdf, typed, `${typed}#page=3`, `file:///${encodeURI(typed)}#page=3`]) assert(localPath(value) === pdf, `Path was not read: ${value}`)
  for (const value of [null, 'https://example.com/논문 1.pdf', shared, dir, join(dir, '없음.pdf')]) assert(!localPath(value), `Unexpected path: ${value}`)

  // 감지 프로세스가 실제로 답하고, 이상한 앱 이름은 열지 않는다. 읽은 창은 어디에도 남기지 않는다.
  await readWindowsFront(['win.'])
  for (const name of ['chrome', 'win.', 'win.*', 'win.../a', 'win.a;b', 'win.ieoon-missing-app']) {
    assert(await openWindowsApp(name).then(() => false, () => true), `Unexpected app was opened: ${name}`)
  }
}

/** 실제 창과 서버 대신 정해 둔 창과 응답을 넣어 기록부터 요약 요청까지 확인한다. */
export async function checkActivity(base: string) {
  // 저장하면 안 되는 창은 버리고, 자주 바뀌는 꼬리는 뗀다.
  for (const sample of [
    window('회의', 'com.kakao.KakaoTalkMac'), window('새 탭 - Google Chrome (시크릿)'), window('받은편지함 (3) - Gmail'),
    window('로그인 - 서비스'), window('비밀번호 재설정'), window('  ')
  ]) assert(cleanSample(sample) === null, `Private window was kept: ${sample.title}`)
  assert(cleanSample(window('(3) 숙소 비교 - Google Chrome - 프로필'))?.title === '숙소 비교', 'Title was not cleaned')
  assert(cleanSample(window('숙소 비교 - Chrome - 홍길동 (내 Chrome)'))?.title === '숙소 비교', 'Profile name was kept')
  assert(cleanSample(window('숙소 비교 - 메모리 사용량 많음 - 1.1GB - Chrome - 홍길동'))?.title === '숙소 비교', 'Tab notice was kept')
  assert(!cleanSample(window(`보고서 ${homedir()}/비밀/a.md`))?.title.includes('비밀'), 'Path was kept in title')

  if (process.platform === 'win32') await checkWindows(base)

  const dir = mkdtempSync(join(base, 'activity-'))
  const file = join(dir, 'activity.json')
  let time = Date.now() - 24 * 60 * 60 * 1000
  let idle = 0
  let front: Sample | null = window('숙소 비교')
  const open = () => createActivity({ file, sample: async () => front, idle: () => idle, now: () => time })
  let activity = open()
  const use = async (sample: Sample | null, seconds: number) => {
    front = sample
    for (let passed = 0; passed < seconds; passed += 5) {
      time += 5000
      await activity.tick()
    }
  }

  await use(front, 60)
  assert(activity.status().count === 0, 'Recorded before consent')
  activity.consent()
  await use(window('숙소 비교'), 60)
  await use(window('비교표.md', 'com.apple.TextEdit', 'TextEdit'), 60)
  await use(window('회의', 'com.kakao.KakaoTalkMac'), 60)
  await use(window('음악'), 30)
  idle = 100
  await use(window('자리 비움'), 60)
  idle = 0
  assert(activity.status().count === 3, 'Unexpected entries')
  // 한 번만 보인 창도 다음 창으로 넘어갈 때까지 본 것으로 센다.
  assert(activity.pending().every(({ from, to }) => to - from >= 25_000), 'Window time was lost')
  activity.setPaused(true)
  await use(window('멈춘 동안'), 60)
  activity.setPaused(false)
  activity.flush()
  assert(!/회의|자리 비움|멈춘 동안/.test(readFileSync(file, 'utf8')), 'Excluded window was saved')

  // 껐다 켜도 남은 기록을 묶어 새 작업으로 만들고 분석을 부탁한다.
  activity = open()
  const windows = mergeWindows(activity.pending())
  assert(windows.map(({ title }) => title).join() === '숙소 비교,비교표.md,음악', 'Unexpected windows')
  const lastUsed = windows[1].to
  const store = openStore(join(dir, 'store'))
  const count = store.getState().works.length
  const analyzed: string[] = []
  let answer: { body: unknown } | AnalysisError = { error: { code: 'TIMEOUT', message: '늦어요' } }
  let during = () => {}
  let calls = 0
  const handover = createHandover({
    activity, getStore: () => store, notify: () => {}, retryDelays: [],
    group: async () => { calls += 1; during(); return answer },
    analyze: async id => { analyzed.push(id); return { error: { code: 'TIMEOUT', message: '' } } }
  })
  const groups = (...works: Group[]) => { answer = { body: { works } } }

  await handover.run()
  assert(handover.status().error === '늦어요' && activity.pending().length === 3, 'Failed grouping lost entries')
  for (const bad of [
    { workId: 'missing', title: '여행', activityIds: ['a1'] }, { workId: null, title: '여행', activityIds: ['a9'] },
    { workId: null, title: ' ', activityIds: ['a1'] }, { workId: null, title: '여행', activityIds: ['a1', 'a1'] }
  ]) {
    groups(bad)
    await handover.run()
    assert(store.getState().works.length === count && !analyzed.length, 'Invalid group was saved')
  }
  groups()
  await handover.run(true)
  assert(!!handover.status().error && activity.pending().length === 3, 'Empty result was silent or lost entries')
  const emptyCalls = calls
  await handover.run()
  assert(calls === emptyCalls, 'Repeated empty result spent another request')
  calls = 0
  groups({ workId: null, title: '부산 숙소', activityIds: ['a1', 'a2'] })
  await Promise.all([handover.run(true), handover.run(true)])
  let state = store.getState()
  assert(calls === 1 && state.works.length === count + 1 && analyzed.join() === state.workId, 'Handover did not run exactly once')
  assert(state.sources.map(({ kind, evidence }) => `${kind}:${evidence}`).join() === 'app:숙소 비교,app:비교표.md', 'Unexpected sources')
  assert(state.lastActiveAt === new Date(lastUsed).toISOString() && !('apps' in state), 'Unexpected activity state')
  assert(activity.pending().length === 0, 'Entries were not handled')

  // 같은 작업에 이어 붙이고, 열어 둔 글 파일은 자료로 등록한다.
  const id = state.workId!
  assert(popupOf(store.getWork(id)).recent?.labels.join() === '숙소 비교,비교표.md', 'Failed analysis lost local activity')
  const note = join(dir, '메모.md')
  writeFileSync(note, '- [ ] 예약 확인')
  store.addActivity(id, '', { windows: [window('예약 조건'), window('숙소 비교')],
    recent: ['예약 조건', '숙소 비교', '숙소 비교', '예약 조건', '숙소 비교'].map(title => window(title)), paths: [note, join(dir, '없음.md')], lastActiveAt: new Date().toISOString() })
  state = store.getState()
  const restored = openStore(join(dir, 'store')).getWork(id)
  assert(popupOf(restored).recent?.labels.join() === '숙소 비교,예약 조건,숙소 비교', 'Return to same window lost')
  assert(state.sources.length === 3 && state.sources[0].evidence === '예약 조건\n숙소 비교' && state.sources[2].kind === 'file', 'Activity was not merged')
  store.addActivity(id, '', {
    windows: Array.from({ length: 30 }, (_, at) => window('가'.repeat(100) + at, `test.app${at}`)), paths: [note], lastActiveAt: new Date().toISOString()
  })
  const crowded = store.getState().sources
  assert(crowded.length === 20 && crowded.some(({ kind }) => kind === 'file') && crowded.at(-1)!.evidence.endsWith('29'), 'Latest activity or picked file was dropped')
  const [kept] = store.getApps(id)
  assert(openStore(join(dir, 'store')).getState().sources.length === 20, 'Saved activity was not readable')

  // 앱 자료는 저장한 앱으로만 연다.
  const launched: string[] = []
  const original = appLauncher.open
  appLauncher.open = (async (bundle: string) => { launched.push(bundle) }) as unknown as typeof original
  try {
    const result = await openSources(store.getFiles(id), store.getApps(id), store.getDocs(id), [kept.id, 'missing'])
    assert(launched.join() === kept.bundle && result.failed.join() === 'missing', 'Unexpected app was opened')
  } finally {
    appLauncher.open = original
  }

  // 브라우저는 마지막으로 본 페이지를 연다. 인증값이 든 주소는 남기지 않는다.
  const address = 'https://example.org/search?q=%EC%9A%B4%EC%98%81%EC%B2%B4%EC%A0%9C'
  assert(safeAddress(address) === address, 'Search address was changed')
  for (const bad of ['https://example.org/a?access_token=1', 'https://example.org/login', 'https://a:b@example.org/', 'file:///a', 'chrome://settings', 'https://example.org/#id_token=1', undefined]) {
    assert(!safeAddress(bad), `Address was kept: ${bad}`)
  }
  const browsing = createActivity({ file: join(dir, 'browsing.json'), sample: async () => front, idle: () => 0, now: () => time })
  browsing.consent()
  for (const url of ['https://example.org/first', address]) {
    front = { ...window(url), title: url === address ? '운영체제 검색' : '첫 글', url }
    for (let count = 0; count < 8; count++) {
      time += 5000
      await browsing.tick()
    }
  }
  let body = ''
  await createHandover({
    activity: browsing, getStore: () => store, notify: () => {},
    group: async value => { body = JSON.stringify(value); return { body: { works: [{ workId: null, title: '검색', activityIds: ['a1', 'a2'] }] } } },
    analyze: async () => ({ error: { code: 'TIMEOUT', message: '' } })
  }).run()
  const browsed = store.getState()
  assert(!body.includes('example.org') && !JSON.stringify(browsed).includes('example.org/search'), 'Address left the main process')
  const pages: string[] = []
  const { openPage } = appLauncher
  appLauncher.openPage = async (bundle, url) => { pages.push(`${bundle} ${url}`) }
  await openSources([], openStore(join(dir, 'store')).getApps(browsed.workId), [], [browsed.sources[0].id]).finally(() => { appLauncher.openPage = openPage })
  assert(pages.join() === `com.google.Chrome ${address}`, 'Last page was not opened')
  store.deleteWork(browsed.workId)

  // 문서는 하나씩 자료로 남기고, 다시 쓰면 마지막 위치만 바꾼다.
  const preview = 'com.apple.Preview'
  for (const [title, name, at] of [
    ['논문.pdf – 9/15페이지', '논문.pdf', 9], ['paper.pdf – Page 3 of 7', 'paper.pdf', 3], ['논문.pdf – 15페이지', '논문.pdf', undefined], ['논문.pdf', '논문.pdf', undefined]
  ] as const) {
    const found = cleanSample(window(title, preview))
    assert(found?.title === name && found.place?.at === at, `Unexpected page: ${title}`)
  }
  assert(!splitPlace('com.google.Chrome', '논문.pdf – 9/15페이지').place, 'Page was read from another app')
  assert(describePlace({ unit: 'sheet', at: 2, of: 3, name: '예산' }) === '‘예산’ 시트', 'Unexpected sheet')
  const sheets = ['/a/예산.xlsx', '/a/예산 2026.xlsx', '/a/예산.pdf', '/a/표.xlsx', '/b/표.xlsx']
  for (const [title, path] of [
    ['예산', '/a/예산.xlsx'], ['예산 3', '/a/예산.xlsx'], ['예산 2026', '/a/예산 2026.xlsx'], ['예산 — 편집됨', '/a/예산.xlsx'], ['표', undefined], ['무제', undefined]
  ] as const) assert(pickImported('com.apple.iWork.Numbers', title, sheets.map(item => item.normalize('NFD')))?.normalize('NFC') === path, `Unexpected file: ${title}`)
  assert(!pickImported('com.google.Chrome', '예산', sheets), 'File was guessed from another app')
  const paper = join(realpathSync.native(dir), '논문.pdf')
  writeFileSync(paper, '')
  const docWork = store.addActivity(null, '논문 읽기', {
    windows: [], paths: [], docs: [{ path: paper, bundle: preview, place: { unit: 'page', at: 4, of: 15 } }], lastActiveAt: new Date().toISOString()
  })
  const [doc] = store.getState().sources
  assert(doc.kind === 'doc' && doc.ext === 'pdf' && doc.title === '논문' && doc.evidence === '논문.pdf\n마지막 위치: 4쪽 (전체 15쪽)', 'Document was not listed')
  store.addActivity(docWork, '', { windows: [], paths: [], docs: [{ path: paper, bundle: preview, place: { unit: 'page', at: 9, of: 15 } }], lastActiveAt: new Date().toISOString() })
  // 위치를 읽지 못한 날에는 전에 알던 위치를 지우지 않는다.
  store.addActivity(docWork, '', { windows: [], paths: [], docs: [{ path: paper, bundle: preview }], lastActiveAt: new Date().toISOString() })
  state = openStore(join(dir, 'store')).getState()
  assert(state.sources.length === 1 && state.sources[0].id === doc.id && state.sources[0].evidence.includes('9쪽'), 'Document position was not updated')
  assert(!JSON.stringify(state).includes(dir) && !('docs' in state), 'Document path was sent to the screen')

  const popup = popupOf(store.getWork(docWork), [doc.id])
  assert(popup.stoppedAt === '논문 9쪽 (전체 15쪽)' && !popupOf(store.getWork(docWork)).stoppedAt, 'Popup did not tell the last position')

  const steps: string[] = []
  const { open: openDocument, go } = documentOpener
  const { openPath } = shell
  documentOpener.open = async path => { steps.push(`open:${path === paper}`) }
  documentOpener.go = async (_path, _bundle, place) => { steps.push(`go:${place.at}`); throw new Error('Cannot move') }
  shell.openPath = async path => { steps.push(`open:${path === paper}`); return '' }
  try {
    const openAll = () => openSources([], [], store.getDocs(docWork), [doc.id])
    assert((await openAll()).opened.join() === doc.id, 'Document was not opened')
    assert(steps.join() === (['darwin', 'win32'].includes(process.platform) ? 'open:true,go:9' : 'open:true'), 'Unexpected document steps')
    rmSync(paper)
    assert((await openAll()).failed.join() === doc.id, 'Missing document was opened')
  } finally {
    Object.assign(documentOpener, { open: openDocument, go })
    shell.openPath = openPath
  }
  store.deleteWork(docWork)

  // 정리하는 동안 기록을 지우면 결과를 쓰지 않는다. 지운 기록은 파일에도 남지 않는다.
  await use(window('새 일'), 90)
  groups({ workId: null, title: '새 일', activityIds: ['a1'] })
  during = () => activity.clear()
  await handover.run()
  assert(store.getState().works.length === count + 1, 'Cleared activity was saved')
  assert(!readFileSync(file, 'utf8').includes('새 일') && activity.status().count === 0, 'Activity was not cleared')

  // 세 작업을 넘겨도 모두 저장하고, 한도 때문에 거절된 요약만 다시 요청한다.
  const titles = ['여행 계획', '발표 준비', '시험 공부', '예산 정리', '회의 준비']
  for (const title of titles) await use(window(title), 30)
  const batch = titles.map((title, i) => ({ workId: null, title, activityIds: ['a' + (i + 1)] })).reverse()
  // 앞에서 요약에 실패한 작업은 여기서 세지 않는다.
  for (const old of store.getPendingSummaries()) store.deleteWork(old)
  const attempts: string[] = []
  let requests = 0
  const many = createHandover({
    activity, getStore: () => store, notify: () => {}, retryDelays: [],
    group: async () => { requests++; return { body: { works: batch } } },
    analyze: async id => {
      attempts.push(id)
      if (attempts.length === 4) return { error: { code: 'RATE_LIMITED', message: '', retryAfter: 0.001 } }
      const { revision, tasksRevision } = store.getWork(id).data
      const briefing = { workId: id, revision, tasksRevision, summary: [], suggestions: [], question: null }
      store.saveBriefing(briefing, 'mock')
      return briefing
    }
  })
  await Promise.all([many.run(), many.run()])
  await many.run()
  const added = openStore(join(dir, 'store')).getState().works.slice(-titles.length)
  assert(added.map(w => w.title).join() === titles.join(), 'Some groups disappeared')
  assert(requests === 1 && attempts.length === 6 && attempts[3] === attempts[4] &&
    added.every(w => attempts.includes(w.id)), 'Unexpected group or analysis count')
}
