import type { WorkState } from './state'

type Trail = Pick<WorkState, 'recent' | 'sources'>

/** 같은 앱의 창 전환, 두 항목 사이의 왕복은 로컬에서 설명할 수 있다. */
export function needsRecentAI({ recent, sources }: Trail) {
  if (!recent || recent.length !== 3 || new Set(recent.map(step => step.sourceId)).size < 2) return false
  const steps = new Set<string>()
  for (const { sourceId, line } of recent) {
    const source = sources.find(source => source.id === sourceId)
    if (!source?.evidence.split('\n')[line - 1]?.trim()) return false
    steps.add(JSON.stringify([sourceId, line]))
  }
  return steps.size === 3
}

function shortName(label: string) {
  const chars = Array.from(label)
  return chars.length > 20 ? chars.slice(0, 19).join('') + '…' : label
}

function localText(labels: string[]) {
  const last = shortName(labels[labels.length - 1])
  if (labels.length === 1) return '마지막으로 ‘' + last + '’ 화면을 보고 있었어요.'
  const before = shortName(labels[labels.length - 2])
  if (labels.length === 3 && labels[0] === labels[2]) {
    return '‘' + before + '’에서 다시 ‘' + last + '’ 화면으로 돌아왔어요.'
  }
  return '‘' + before + '’에서 ‘' + last + '’ 화면으로 이동했어요.'
}

/** 정리 실패 때도 로컬 흐름은 남기되, 이전 활동의 설명을 새 기록과 섞지 않는다. */
export function recentOf(state: Trail & Pick<WorkState, 'briefing' | 'revision' | 'workId'>) {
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
  return { text: needsRecentAI(state) ? text : localText(labels), labels }
}
