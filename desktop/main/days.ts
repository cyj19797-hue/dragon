import type { DayRecord } from '../shared/state'

/** 한 자료를 이어서 본 구간. */
export interface Span {
  from: number
  to: number
  /** 같은 자료인지 구분하는 값. */
  key: string
  title: string
  topic?: string
  /** 구간이 끝날 때 보던 곳. 모르면 없다. */
  place?: string
}

const maxDays = 366

/** 이 기기의 현지 날짜. */
export function localDate(time: number) {
  const date = new Date(time)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}

function nextMidnight(time: number) {
  const date = new Date(time)
  // 하루가 23시간이나 25시간인 날도 있어 24시간을 더하지 않는다.
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime()
}

/** 구간을 현지 자정에서 나눠 날짜별로 더한다. */
export function splitDays(spans: Span[]): DayRecord[] {
  const days = new Map<string, DayRecord & { key: string; last: NonNullable<DayRecord['last']> }>()
  for (const { from, to, key, title, topic, place } of [...spans].sort((a, b) => a.to - b.to)) {
    for (let start = from; start < to;) {
      const end = Math.min(to, nextMidnight(start))
      const date = localDate(start)
      const day = days.get(date)
      // 자정을 넘겼으면 앞 날짜에 보던 위치는 알 수 없다. 같은 자료의 위치를 그날 이미 읽었으면 그것을 쓴다.
      const known = end === to && place ? place : day?.key === key ? day.last.place : undefined
      const topics = [...(day?.topics ?? [])]
      if (topic) {
        const at = topics.findIndex(({ name }) => name === topic)
        const before = at < 0 ? 0 : topics.splice(at, 1)[0].ms
        topics.unshift({ name: topic, ms: before + end - start })
      }
      days.set(date, { date, ms: (day?.ms ?? 0) + end - start, topics, key, last: { title, at: end, ...(known && { place: known }) } })
      start = end
    }
  }
  return [...days.values()].map(({ date, ms, topics, last }) => ({ date, ms, topics, last })).sort((a, b) => b.date.localeCompare(a.date))
}

/** 서로 겹치지 않는 두 이력을 날짜마다 더한다. 최근 날짜가 앞이다. */
export function mergeDays(old: DayRecord[] = [], added: DayRecord[] = []): DayRecord[] {
  const days = new Map(old.map(day => [day.date, day]))
  for (const day of added) {
    const before = days.get(day.date)
    if (!before) {
      days.set(day.date, day)
      continue
    }
    const [late, early] = (day.last?.at ?? 0) >= (before.last?.at ?? 0) ? [day, before] : [before, day]
    const names = [...new Set([...late.topics, ...early.topics].map(({ name }) => name))]
    const spent = (name: string) => [...late.topics, ...early.topics].reduce((sum, topic) => topic.name === name ? sum + topic.ms : sum, 0)
    days.set(day.date, { date: day.date, ms: before.ms + day.ms, topics: names.map(name => ({ name, ms: spent(name) })), ...(late.last && { last: late.last }) })
  }
  return [...days.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, maxDays)
}
