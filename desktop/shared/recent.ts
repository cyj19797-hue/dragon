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
  const last = state.recent!.at(-1)!
  const detail = lastTopic(state.sources.find(source => source.id === last.sourceId)!.evidence)
  const { briefing } = state
  const text = briefing?.workId === state.workId && briefing.revision === state.revision
    ? briefing.recentText : null
  return { text: needsRecentAI(state) ? text : localText(labels), labels, detail }
}

// 근거에서 본문 발췌가 시작되는 줄. 그 앞은 자료 이름과 위치다. 서버(server/ai/briefing.py)도 같은 표시로 구분한다.
const start = /^(?:(첫 쪽|\d+쪽)|본문): /

/** 본문 발췌를 뺀 이름과 위치만 남긴다. */
export function withoutExcerpt(evidence: string) {
  const lines = evidence.split('\n')
  const at = lines.findIndex((line, index) => index > 0 && start.test(line))
  return at < 0 ? evidence : lines.slice(0, at).join('\n')
}

/** 마지막으로 본 쪽의 제목. 예: 23쪽 · FCFS와 SJF 평균 대기 시간. 쪽을 모르면 없다. */
export function lastTopic(evidence: string) {
  const found = evidence.split('\n').slice(1).map(line => /^(\d+쪽): (.+)$/.exec(line))
  const place = /^마지막 위치: (\d+쪽)/m.exec(evidence)?.[1]
  const last = found.find(item => item && item[1] === place)
  return last ? `${last[1]} · ${last[2]}` : null
}

/** 문서에서 마지막으로 보던 곳. 예: 12쪽. 전체 쪽수는 빼고, 모르면 없다. 본문 발췌에 같은 말이 있어도 쓰지 않는다. */
export function lastPlace(evidence: string) {
  const place = withoutExcerpt(evidence).split('\n').slice(1).map(line => /^마지막 위치: (.+)$/.exec(line)?.[1]).find(text => text)
  return place?.replace(/ \(전체 \d+[장쪽]\)$/, '') ?? null
}
