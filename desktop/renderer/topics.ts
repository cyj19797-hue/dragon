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
