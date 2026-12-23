import type { WorkState } from '../shared/state'

export interface TopicGroup {
  /** 주제가 없는 자료 묶음은 비어 있다. */
  name?: string
  minutes?: number
  sources: WorkState['sources']
}

/** 자료를 세부 주제로 묶는다. 최근에 한 주제가 먼저고, 주제가 없는 자료는 마지막이다. */
export function groupByTopic({ sources, topics = [] }: Pick<WorkState, 'sources' | 'topics'>): TopicGroup[] {
  const names = new Set([...topics.map(({ name }) => name), ...sources.flatMap(({ topic }) => topic ?? [])])
  return [...[...names].map(name => ({
    name, minutes: topics.find(topic => topic.name === name)?.minutes, sources: sources.filter(({ topic }) => topic === name)
  })), { sources: sources.filter(({ topic }) => !topic) }].filter(group => group.sources.length)
}

export function formatSpent(minutes: number) {
  const hours = Math.floor(minutes / 60)
  return [hours && `${hours}시간`, minutes % 60 && `${minutes % 60}분`].filter(Boolean).join(' ')
}

/** 밀리초로 쌓은 시간을 분 단위로 적는다. */
export function formatMs(ms: number) {
  return formatSpent(Math.round(ms / 60_000)) || '1분 미만'
}

/** 2026-12-23을 12월 23일 (수)로 적는다. 올해가 아니면 연도를 붙인다. */
export function dayLabel(date: string, year = new Date().getFullYear()) {
  const [y, m, d] = date.split('-').map(Number)
  const week = '일월화수목금토'[new Date(y, m - 1, d).getDay()]
  return `${y === year ? '' : `${y}년 `}${m}월 ${d}일 (${week})`
}
