import { copyFileSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createActivity, type Sample } from './activity'
import { createAnalysis } from './analysis'
import { localDate, mergeDays, splitDays } from './days'
import { createHandover } from './handover'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): void {
  if (!ok) throw new Error(message)
}

const minute = 60_000

/** 자정을 넘긴 활동을 현지 날짜로 나누고, 같은 활동을 다시 정리해도 두 번 세지 않는지 확인한다. */
export async function checkDays(base: string) {
  const now = new Date()
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()
  const [before, after] = [localDate(midnight - 1), localDate(midnight)]

  // 위치는 읽은 날에만 남긴다.
  const split = splitDays([
    { from: midnight - 10 * minute, to: midnight + 10 * minute, key: 'a', title: '논문.pdf', topic: '동시성', place: '9쪽' },
    { from: midnight + 10 * minute, to: midnight + 15 * minute, key: 'b', title: '검색' }
  ])
  assert(split.map(({ date, ms }) => `${date} ${ms / minute}`).join() === `${after} 15,${before} 10`, 'Midnight was not split')
  assert(split[0].last?.title === '검색' && !split[0].last?.place && split[1].last?.title === '논문.pdf' && !split[1].last?.place, 'Position was guessed')
  assert(split[0].topics.map(({ name, ms }) => name + ms / minute).join() === '동시성10', 'Unexpected topic time')
  const merged = mergeDays(split, splitDays([{ from: midnight + 20 * minute, to: midnight + 25 * minute, key: 'a', title: '논문.pdf', topic: '스케줄링', place: '12쪽' }]))
  assert(merged.length === 2 && merged[0].ms === 20 * minute && merged[0].last?.place === '12쪽' &&
    merged[0].topics.map(({ name }) => name).join() === '스케줄링,동시성', 'Days were not merged')
  const long = splitDays([{ from: midnight - 1, to: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime(), key: 'a', title: '긴 작업' }])
  assert(long.length === 3 && long.at(-1)!.ms === 1, 'Whole day was not split')

  // 실제 기록부터 저장까지: 23:50~00:10에 쉬지 않고 쓰면 두 날짜에 10분씩 남는다.
  const dir = realpathSync.native(mkdtempSync(join(base, 'days-')))
  const file = join(dir, 'activity.json')
  const paper = join(dir, '강의.pdf')
  writeFileSync(paper, '')
  let time = midnight - 10 * minute - 5000
  const front: Sample = { app: '미리보기', bundle: 'com.apple.Preview', title: '강의.pdf – 9/15페이지', path: paper }
  const open = (from = file) => createActivity({ file: from, sample: async () => front, idle: () => 0, now: () => time })
  let activity = open()
  let store = openStore(join(dir, 'store'))
  activity.consent()
  const use = async (until: number) => {
    while (time < until) {
      time += 5000
      await activity.tick()
    }
    activity.flush()
  }
  await use(midnight + 10 * minute)
  const copy = join(dir, 'before.json')
  copyFileSync(file, copy)

  let id: string | null = null
  let requests = 0
  let body = ''
  let fails = true
  const run = () => createHandover({
    activity, getStore: () => store, notify: () => {}, retryDelays: [], home: dir,
    group: async value => {
      requests++
      body += JSON.stringify(value)
      return { body: { works: [{ workId: id, title: '운영체제', activityIds: ['a1'], topics: [{ name: '동시성', activityIds: ['a1'] }] }] } }
    },
    analyze: async workId => {
      requests++
      if (fails) return { error: { code: 'TIMEOUT', message: '' } }
      const { revision, tasksRevision } = store.getWork(workId).data
      const briefing = { workId, revision, tasksRevision, summary: [], suggestions: [], question: null }
      store.saveBriefing(briefing, 'mock')
      return briefing
    }
  }).run()
  await run()
  id = store.getState().workId
  // 정리한 직후 첫 표본(5초)은 세지 않아 분 단위로 비교한다.
  const days = () => (store.getState().days ?? []).map(({ date, ms }) => `${date} ${Math.round(ms / minute)}`).join()
  const expected = `${after} 10,${before} 10`
  assert(days() === expected, `Unexpected days: ${days()}`)
  const [today, yesterday] = store.getState().days!
  assert(today.last?.title === '강의.pdf' && today.last?.place === '9쪽 (전체 15쪽)' && !yesterday.last?.place, 'Unexpected last position')
  assert(requests === 2, 'History asked the server again')

  // 요약만 다시 받을 때는 시간이 늘지 않는다.
  fails = false
  await run()
  assert(requests === 3 && days() === expected, 'Retry counted the time twice')

  // 작업은 저장했지만 정리 표시를 남기기 전에 꺼진 상태다. 다시 분류해도 새로 쓴 시간만 더한다.
  store = openStore(join(dir, 'store'))
  copyFileSync(copy, file)
  activity = open()
  await run()
  assert(days() === expected && store.getState().topics?.[0].minutes === 20, 'Replayed activity was counted twice')
  await use(midnight + 15 * minute)
  await run()
  assert(days() === `${after} 15,${before} 10` && store.getState().topics?.[0].minutes === 25, `New time was not added: ${days()}`)

  // 날짜를 모르는 이전 시간은 나누지 않고, 이력은 서버로 보내지 않는다.
  const old = store.addActivity(null, '예전 작업', { windows: [{ app: 'Chrome', bundle: 'com.google.Chrome', title: '글' }], paths: [], lastActiveAt: new Date().toISOString(), topics: [{ name: '예전 주제', minutes: 90 }] })
  assert(!store.getWork(old).data.days, 'Old time was split by guess')
  const { payload } = createAnalysis(() => store, () => ({ url: '', token: '' })).preview(id, store.getWork(id).data.sources.map(source => source.id))
  assert(!('days' in payload) && !body.includes(after) && !('countedUntil' in store.getState()), 'History left the main process')
}
