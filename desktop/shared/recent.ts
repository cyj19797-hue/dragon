import type { WorkState } from './state'

/** 정리 실패 때도 로컬 흐름은 남기되, 이전 활동의 설명을 새 기록과 섞지 않는다. */
export function recentOf(state: Pick<WorkState, 'sources' | 'recent' | 'briefing' | 'revision' | 'workId'>) {
  const labels: string[] = []
  for (const { sourceId, line } of state.recent ?? []) {
    const label = state.sources.find(source => source.id === sourceId)?.evidence.split('\n')[line - 1]?.trim()
    if (!label) return null
    labels.push(label)
  }
  if (!labels.length) return null
  const { briefing } = state
  const text = briefing?.workId === state.workId && briefing.revision === state.revision
    ? briefing.recentText : null
  return { text, labels }
}
