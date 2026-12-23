import type { Ieoon } from '../preload'
import type { ActivityStatus, OrganizeProgress } from '../shared/state'
import { formatTime } from './briefing.ts'

export type FailedWork = OrganizeProgress['failed'][number]

/** 자동 기록 연결. 앱에서는 window.ieoon, 브라우저 미리보기에서는 예시 장면이 맡는다. */
export type ActivitySource = Pick<Ieoon, 'getActivity' | 'setActivity' | 'onActivity' | 'removeSite' | 'pauseFor' | 'exclude' | 'include' | 'erase'>

/** 위쪽 자동 기록 버튼의 점과 글. lead는 좁은 창에서 감추는 앞부분이다. justDone은 정리를 막 마쳤는지다. */
export function labelOf(status: ActivityStatus, justDone: boolean): { dot: '' | 'off' | 'busy'; lead?: string; text: string } {
  const { consented, allowed, paused, pausedUntil, running, progress: { stage, done, total, failed, grouping } } = status
  if (!consented) return { dot: 'off', text: '자동 기록 켜기' }
  if (!allowed) return { dot: 'off', text: '기록 권한 필요' }
  if (paused) return pausedUntil ? { dot: 'off', lead: `${formatTime(pausedUntil)}까지 `, text: '멈춤' } : { dot: 'off', text: '기록 멈춤' }
  if (stage === 'grouping') return { dot: 'busy', text: '작업 분류 중…' }
  if (stage === 'summarizing') return { dot: 'busy', text: `요약 중 ${done}/${total}` }
  if (running) return { dot: 'busy', text: '정리 중' }
  if (failed.length) return { dot: 'off', ...(done > 0 && { lead: `${done}개 완료 · ` }), text: `${failed.length}개 실패` }
  if (grouping) return { dot: 'off', text: '분류 실패' }
  return { dot: '', text: stage === 'done' && justDone ? '정리 완료' : '기록 중' }
}

/** 화면 읽기 프로그램에 알릴 말. 단계가 바뀔 때만 달라지도록 개수를 넣지 않는다. */
export function spokenOf({ paused, progress: { stage, failed, grouping } }: ActivityStatus) {
  if (paused) return '모든 자동 기록을 멈췄어요.'
  if (stage === 'grouping') return '지난 작업을 분류하고 있어요.'
  if (stage === 'summarizing') return '작업을 요약하고 있어요.'
  if (failed.length) return '일부 작업을 요약하지 못했어요.'
  if (grouping) return '지난 작업을 분류하지 못했어요.'
  return stage === 'done' ? '정리를 마쳤어요.' : ''
}

/** 이 작업의 요약이 실패했으면 그 까닭. 다시 시도해 성공하면 Main이 목록에서 뺀다. */
export const failureOf = (status: ActivityStatus | null, workId: string) =>
  status?.progress.failed.find(item => item.workId === workId) ?? null

/** 자동 재시도까지 남은 시간. 예: 30초 후. */
export function untilRetry(at: string, now = Date.now()) {
  const left = Math.ceil((Date.parse(at) - now) / 1000)
  return left <= 0 ? '곧' : left < 60 ? `${left}초 후` : `${Math.ceil(left / 60)}분 후`
}
