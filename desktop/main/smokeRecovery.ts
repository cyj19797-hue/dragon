import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import type { AnalysisError, Briefing } from '../shared/state'
import { createActivity } from './activity'
import { createAnalysis } from './analysis'
import { createHandover } from './handover'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): void {
  if (!ok) throw new Error(message)
}

/** 요약 일부가 실패한 뒤 그 작업만 다시 받는지 확인한다. 서버와 창은 정해 둔 응답을 쓴다. */
export async function checkRecovery(base: string) {
  const dir = mkdtempSync(join(base, 'recovery-'))
  let time = Date.now() - 60 * 60_000
  let title = ''
  const openActivity = () => createActivity({ file: join(dir, 'activity.json'), sample: async () => ({ app: 'Chrome', bundle: 'com.google.Chrome', title }), idle: () => 0, now: () => time })
  let activity = openActivity()
  let store = openStore(join(dir, 'store'))
  activity.consent()
  const use = async (...titles: string[]) => {
    for (title of titles) for (let count = 0; count < 13; count++) {
      time += 5000
      await activity.tick()
    }
  }

  let problem: (title: string) => string | undefined = () => undefined
  let during = () => {}
  let grouping: AnalysisError | undefined
  let sent: string[] = []
  let groups = 0
  const create = (retryDelays: number[]) => createHandover({
    activity, getStore: () => store, notify: () => {}, retryDelays,
    // 창 하나를 작업 하나로 묶고, 이름이 같으면 이어 붙인다.
    group: async body => {
      groups++
      if (grouping) return grouping
      const { activities, works } = body as { activities: { id: string; title: string }[]; works: { id: string; title: string }[] }
      return { body: { works: activities.map(item => ({ workId: works.find(work => work.title === item.title)?.id ?? null, title: item.title, activityIds: [item.id] })) } }
    },
    analyze: async id => {
      const { title: name, data: { revision, tasksRevision } } = store.getWork(id)
      sent.push(name)
      during()
      const code = problem(name)
      if (code) return { error: { code, message: code } }
      const briefing: Briefing = { workId: id, revision, tasksRevision, summary: [{ text: `${name} ${revision}`, sourceIds: [] }], suggestions: [], question: null }
      store.saveBriefing(briefing, 'mock')
      return briefing
    }
  })
  const idOf = (name: string) => store.getState().works.find(work => work.title === name)!.id
  const until = async (ok: () => boolean, message: string) => {
    for (let count = 0; count < 200 && !ok(); count++) await new Promise(resolve => setTimeout(resolve, 5))
    assert(ok(), message)
  }

  // 분류가 끊기면 기록을 남겨 두었다가 스스로 다시 묶는다.
  let handover = create([20])
  assert(handover.status().progress.stage === 'idle', 'Progress started before work')
  await use('강의', '보고서', '여행')
  grouping = { error: { code: 'AI_UNAVAILABLE', message: '연결 오류' } }
  await handover.run()
  let status = handover.status()
  assert(status.progress.stage === 'waiting' && !!status.progress.grouping?.retryAt && status.error === '연결 오류', 'Failed grouping was not scheduled')
  grouping = undefined
  await until(() => handover.status().progress.stage === 'done', 'Grouping was not retried')
  assert(groups === 2 && sent.length === 3 && handover.status().progress.done === 3 && !handover.status().error, 'Unexpected recovery after grouping')

  // 셋 중 하나만 실패하면 그 하나만 다시 받는다. 그동안 이전 요약은 남는다.
  sent = []
  handover = create([40])
  problem = name => name === '보고서' ? 'AI_UNAVAILABLE' : undefined
  await use('강의', '보고서', '여행')
  await handover.run()
  const report = idOf('보고서')
  status = handover.status()
  assert(status.progress.stage === 'waiting' && status.progress.done === 2 && status.progress.total === 3, 'Unexpected partial progress')
  assert(status.progress.failed.length === 1 && status.progress.failed[0].workId === report && status.progress.failed[0].retryable && !!status.progress.failed[0].retryAt, 'Failed work was not reported')
  assert(store.getWork(report).data.briefing?.summary[0].text === '보고서 1', 'Old summary was lost')
  assert(!('summaryPending' in store.getState()), 'Internal mark was sent to the screen')
  problem = () => undefined
  await until(() => handover.status().progress.stage === 'done', 'Failed summary was not retried')
  assert(sent.filter(name => name !== '보고서').length === 2 && sent.filter(name => name === '보고서').length === 2 && groups === 3, 'Finished work was requested again')
  assert(handover.status().progress.done === 3 && !handover.status().error && store.getWork(report).data.briefing?.summary[0].text === '보고서 2', 'New summary was not saved')

  // 앱을 껐다 켜면 새 활동이 없어도 실패한 작업을 찾는다.
  sent = []
  handover = create([])
  problem = name => name === '여행' ? 'TIMEOUT' : undefined
  await use('강의', '여행')
  await handover.run()
  assert(handover.status().progress.stage === 'failed' && !handover.status().progress.failed[0].retryAt, 'Exhausted retry looked automatic')
  problem = () => undefined
  sent = []
  activity = openActivity()
  store = openStore(join(dir, 'store'))
  handover = create([])
  await handover.run()
  assert(sent.join() === '여행' && groups === 4 && handover.status().progress.total === 1, 'Restart did not recover only the failed work')
  await handover.run()
  assert(sent.length === 1, 'Finished work was requested after restart')

  // 정한 횟수만 다시 보내고, 인증 오류는 스스로 다시 보내지 않는다.
  sent = []
  handover = create([1, 1])
  problem = () => 'TIMEOUT'
  await use('강의')
  await handover.run()
  await until(() => handover.status().progress.stage === 'failed' && sent.length === 3, 'Retries did not stop')
  sent = []
  problem = () => 'UNAUTHORIZED'
  await handover.run(true)
  assert(sent.length === 1 && !handover.status().progress.failed[0].retryable && !handover.status().progress.failed[0].retryAt, 'Rejected token was scheduled')
  await handover.run()
  assert(sent.length === 1, 'Rejected token was sent again')
  problem = () => undefined
  await handover.run(true)
  assert(sent.length === 2 && handover.status().progress.stage === 'done' && !handover.status().error, 'Manual retry did not recover')

  // 기다리는 동안 멈추거나 지운 작업은 보내지 않는다.
  sent = []
  handover = create([15])
  problem = () => 'TIMEOUT'
  await use('강의', '보고서', '여행')
  await handover.run()
  problem = () => undefined
  sent = []
  store.deleteWork(idOf('강의'))
  store.setPaused(idOf('보고서'), true)
  await until(() => handover.status().progress.stage === 'done', 'Remaining work was not retried')
  assert(sent.join() === '여행' && handover.status().progress.total === 1, 'Deleted or paused work was sent')
  store.setPaused(idOf('보고서'), false)
  await handover.run()
  assert(sent.join() === '여행,보고서', 'Resumed work was not summarized')

  // 기록을 멈추면 예약한 요청도 보내지 않고, 다시 켜면 이어서 받는다.
  problem = () => 'TIMEOUT'
  await use('보고서', '여행')
  await handover.run()
  problem = () => undefined
  sent = []
  activity.setPaused(true)
  await new Promise(resolve => setTimeout(resolve, 60))
  assert(!sent.length, 'Paused recording sent a retry')
  activity.setPaused(false)
  await handover.retry()
  assert(sent.length === 2 && handover.status().progress.stage === 'done', 'Resuming did not recover')

  // 요약하는 도중에 설정이 바뀌면 멈추고, 남은 작업은 새로 시작한다.
  sent = []
  await use('보고서', '여행')
  during = () => {
    during = () => {}
    activity.setContent(true)
  }
  await handover.run()
  assert(sent.length === 1 && handover.status().progress.stage === 'waiting', 'Changed consent did not stop the run')
  await until(() => handover.status().progress.stage === 'done', 'Interrupted work was not resumed')
  assert(new Set(sent).size === 2 && sent.length === 2, 'Interrupted run repeated a finished work')

  // 본문 동의를 거두면 전에 저장한 발췌도 다시 보내지 않는다.
  const id = store.addActivity(null, '논문', { windows: [], paths: [], lastActiveAt: new Date().toISOString(),
    web: [{ page: 'p', title: '논문 글', origin: 'https://example.org', bundle: 'com.google.Chrome', excerpt: ['본문: 숨길 내용'] }] })
  let reads = true
  const analysis = createAnalysis(() => store, () => ({ url: '', token: '' }), () => reads)
  const evidence = () => analysis.preview(id, store.getWork(id).data.sources.map(source => source.id)).payload.sources[0].evidence
  assert(evidence().includes('숨길 내용'), 'Excerpt was missing')
  reads = false
  assert(evidence() === '논문 글', 'Withdrawn excerpt was sent')
}
