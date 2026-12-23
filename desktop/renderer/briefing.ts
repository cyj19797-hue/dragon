import type { WorkState } from '../shared/state'
import { listTasks } from '../shared/tasks.ts'

export const briefingOf = (state: WorkState) =>
  state.briefing?.workId === state.workId ? state.briefing : null

// 자료가 바뀐 뒤 다시 분석하지 않은 요약인지 확인한다.
export const isStale = (state: WorkState) => {
  const briefing = briefingOf(state)
  return !!briefing && briefing.revision !== state.revision
}

// 끝냈거나 지운 할 일을 나눈다. 합치는 규칙은 Main과 같은 shared/tasks.ts를 쓴다.
export function listItems(state: WorkState) {
  const items = listTasks({ briefing: briefingOf(state), tasks: state.tasks })
  const pick = (wanted: typeof items[number]['status']) => items.filter(({ status }) => status === wanted)
  return { open: pick('open'), done: pick('done'), dismissed: pick('dismissed') }
}

export function toOrigin(text: string) {
  try {
    const url = new URL(text.includes('://') ? text.trim() : `https://${text.trim()}`)
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.username ? url.origin : null
  } catch {
    return null
  }
}

export function formatTime(iso: string, now = new Date()) {
  const date = new Date(iso)
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.ceil((midnight.getTime() - date.getTime()) / 86_400_000)
  const time = date.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
  const day = days <= 0 ? '오늘' : days === 1 ? '어제' : date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })
  return `${day} ${time}`
}

const FAILURES: Record<string, { text: string; fix: 'renew' | 'pick' | 'retry' }> = {
  UNAUTHORIZED: { text: '접근 권한이 만료됐어요.', fix: 'renew' },
  INVALID_INPUT: { text: '보낼 수 없는 내용이 있어요. 자료를 다시 골라 주세요.', fix: 'pick' },
  RATE_LIMITED: { text: '요청이 많았어요. 1분쯤 뒤에 다시 시도해 주세요.', fix: 'retry' },
  INVALID_MODEL_OUTPUT: { text: '분석 결과가 올바르지 않아 쓰지 않았어요.', fix: 'retry' },
  AI_UNAVAILABLE: { text: '지금은 AI를 사용할 수 없어요.', fix: 'retry' },
  TIMEOUT: { text: '분석이 너무 오래 걸려 멈췄어요.', fix: 'retry' }
}
export const explain = (code?: string) =>
  FAILURES[code ?? ''] ?? { text: '분석하지 못했어요.', fix: 'retry' as const }
