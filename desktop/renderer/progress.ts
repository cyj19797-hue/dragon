import type { Ieoon } from '../preload'
import type { ActivityStatus } from '../shared/state'

export interface WorkRef { workId: string; title: string }
export interface Failure extends WorkRef {
  /** auto는 Main이 알아서 다시 시도하고, manual은 사용자가 눌러야 한다. */
  retry: 'auto' | 'manual'
  nextRetryAt?: string
}

/**
 * 자동 정리의 진행 상태.
 * TODO(AI 담당 ③): 제안한 모양이다. 확정되면 shared/state.ts의 ActivityStatus 옆으로 옮기고 Main이 activity:changed로 함께 보낸다.
 * 지금 Main은 running과 error만 보내므로 progress가 없으면 예전처럼 ‘정리 중’만 보인다.
 */
export interface Progress {
  stage: 'idle' | 'classifying' | 'summarizing' | 'done' | 'partial' | 'empty'
  /** 요약을 마친 작업 수와 이번에 요약할 전체 작업 수. */
  done: number
  total: number
  failed: Failure[]
  /** 지금 요약하는 작업. 없으면 작업마다 ‘요약 중’을 표시하지 않는다. */
  current?: WorkRef
  /** 이번에 요약을 마친 작업. 없으면 상세 창에 완료한 작업을 나열하지 않는다. */
  finished?: WorkRef[]
}
export type Status = ActivityStatus & { progress?: Progress }

/** 자동 기록 연결. 앱에서는 window.ieoon, 브라우저 미리보기에서는 예시 장면이 맡는다. */
export interface ActivitySource extends Pick<Ieoon, 'setActivity' | 'removeSite'> {
  getActivity: () => Promise<Status>
  onActivity: (listener: (status: Status) => void) => () => void
  /** 실패한 작업 하나를 다시 요약한다. TODO(AI 담당 ③): Main에는 아직 없다. */
  retryWork?: (workId: string) => Promise<Status>
}

/** 정리하는 동안에는 새로 요청하지 않는다. */
export const isBusy = ({ running, progress }: Status) =>
  running || progress?.stage === 'classifying' || progress?.stage === 'summarizing'

/** 위쪽 자동 기록 버튼의 점과 글. lead는 좁은 창에서 감추는 앞부분이다. justDone은 정리를 막 마쳤는지다. */
export function labelOf(status: Status, justDone: boolean): { dot: '' | 'off' | 'busy'; lead?: string; text: string } {
  const { consented, allowed, paused, progress } = status
  if (!consented) return { dot: 'off', text: '자동 기록 켜기' }
  if (!allowed) return { dot: 'off', text: '기록 권한 필요' }
  if (paused) return { dot: 'off', text: '기록 멈춤' }
  if (progress?.stage === 'classifying') return { dot: 'busy', text: '작업 분류 중…' }
  if (progress?.stage === 'summarizing') return { dot: 'busy', text: `요약 중 ${progress.done}/${progress.total}` }
  if (isBusy(status)) return { dot: 'busy', text: '정리 중' }
  if (progress?.stage === 'partial') return { dot: 'off', lead: `${progress.done}개 완료 · `, text: `${progress.failed.length}개 실패` }
  return { dot: '', text: progress?.stage === 'done' && justDone ? '정리 완료' : '기록 중' }
}

const SPOKEN: Record<Progress['stage'], string> = {
  idle: '', classifying: '지난 작업을 분류하고 있어요.', summarizing: '작업을 요약하고 있어요.',
  done: '정리를 마쳤어요.', partial: '일부 작업을 요약하지 못했어요.', empty: '새로 정리할 기록이 없어요.'
}
/** 화면 읽기 프로그램에 알릴 말. 단계가 바뀔 때만 달라지도록 개수를 넣지 않는다. */
export const spokenOf = (progress?: Progress) => progress ? SPOKEN[progress.stage] : ''

export type Mark = { kind: 'busy' } | { kind: 'failed'; failure: Failure }

/** 작업 하나에 붙일 표시. */
export function markOf(progress: Progress | undefined, workId: string): Mark | null {
  if (progress?.stage === 'summarizing' && progress.current?.workId === workId) return { kind: 'busy' }
  const failure = progress?.failed.find(item => item.workId === workId)
  return failure ? { kind: 'failed', failure } : null
}

/** 자동 재시도까지 남은 시간. 예: 30초 후. 시각을 모르면 없다. */
export function untilRetry(at: string | undefined, now = Date.now()) {
  const left = at ? Math.ceil((Date.parse(at) - now) / 1000) : NaN
  if (Number.isNaN(left)) return ''
  return left <= 0 ? '곧' : left < 60 ? `${left}초 후` : `${Math.ceil(left / 60)}분 후`
}
