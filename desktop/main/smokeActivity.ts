import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AnalysisError } from '../shared/state'
import { cleanSample, createActivity, type Sample } from './activity'
import { createHandover, mergeWindows, type Group } from './handover'
import { appLauncher, openSources } from './openSources'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const window = (title: string, bundle = 'com.google.Chrome', app = 'Chrome'): Sample => ({ app, bundle, title })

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
    activity, getStore: () => store, notify: () => {},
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
  calls = 0
  groups({ workId: null, title: '부산 숙소', activityIds: ['a1', 'a2'] })
  await Promise.all([handover.run(), handover.run()])
  let state = store.getState()
  assert(calls === 1 && state.works.length === count + 1 && analyzed.join() === state.workId, 'Handover did not run exactly once')
  assert(state.sources.map(({ kind, evidence }) => `${kind}:${evidence}`).join() === 'app:숙소 비교,app:비교표.md', 'Unexpected sources')
  assert(state.lastActiveAt === new Date(lastUsed).toISOString() && !('apps' in state), 'Unexpected activity state')
  assert(activity.pending().length === 0, 'Entries were not handled')

  // 같은 작업에 이어 붙이고, 열어 둔 글 파일은 자료로 등록한다.
  const id = state.workId!
  const note = join(dir, '메모.md')
  writeFileSync(note, '- [ ] 예약 확인')
  store.addActivity(id, '', { windows: [window('예약 조건'), window('숙소 비교')], paths: [note, join(dir, '없음.md')], lastActiveAt: new Date().toISOString() })
  state = store.getState()
  assert(state.sources.length === 3 && state.sources[0].evidence === '예약 조건\n숙소 비교' && state.sources[2].kind === 'file', 'Activity was not merged')
  store.addActivity(id, '', {
    windows: Array.from({ length: 30 }, (_, at) => window('가'.repeat(100) + at, `test.app${at}`)), paths: [note], lastActiveAt: new Date().toISOString()
  })
  assert(store.getState().sources.length === 20, 'Source limit was exceeded')
  assert(openStore(join(dir, 'store')).getState().sources.length === 20, 'Saved activity was not readable')

  // 앱 자료는 저장한 앱으로만 연다.
  const launched: string[] = []
  const original = appLauncher.open
  appLauncher.open = (async (bundle: string) => { launched.push(bundle) }) as unknown as typeof original
  try {
    const result = await openSources(store.getFiles(id), store.getApps(id), [state.sources[0].id, 'missing'])
    assert(launched.join() === 'com.google.Chrome' && result.failed.join() === 'missing', 'Unexpected app was opened')
  } finally {
    appLauncher.open = original
  }

  // 정리하는 동안 기록을 지우면 결과를 쓰지 않는다. 지운 기록은 파일에도 남지 않는다.
  await use(window('새 일'), 90)
  groups({ workId: null, title: '새 일', activityIds: ['a1'] })
  during = () => activity.clear()
  await handover.run()
  assert(store.getState().works.length === count + 1, 'Cleared activity was saved')
  assert(!readFileSync(file, 'utf8').includes('새 일') && activity.status().count === 0, 'Activity was not cleared')
}
