import { useEffect, useState } from 'react'
import type { ActivityStatus, Failure } from '../../shared/state'
import { untilRetry } from '../progress'

/** 작업 섹션과 전체 작업 목록에 붙는 작은 표시. */
export const FailedMark = () => <small className="mark"><i className="dot off" aria-hidden="true" />요약 실패</small>

function Countdown({ at }: { at: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <> · {untilRetry(at, now)}</>
}

interface Props {
  failure: Failure
  status: ActivityStatus
  countdown?: boolean
  retry: () => Promise<boolean>
}

/** 실패한 정리를 다시 시도하는 방법. 자동이면 안내만, 직접 해야 하면 버튼을 보인다. */
export default function Retry({ failure: { retryAt }, status: { running, paused }, countdown, retry }: Props) {
  const [failed, setFailed] = useState(false)
  // 기록을 멈춘 동안에는 Main이 아무것도 보내지 않는다.
  if (paused) return <small className="why">기록을 다시 켜면 시도할 수 있어요</small>
  if (retryAt && !running) return <small className="why">자동으로 다시 시도해요{countdown && <Countdown at={retryAt} />}</small>
  return <>
    <button disabled={running} title="요약하지 못한 작업을 모두 다시 정리해요" onClick={async event => {
      // 버튼이 사라져도 키보드 위치를 잃지 않게 한다.
      event.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus()
      setFailed(false)
      setFailed(!await retry())
    }}>{running ? '정리 중…' : '다시 시도'}</button>
    {failed && <p className="error" role="alert">다시 시도하지 못했어요. 잠시 뒤에 눌러 주세요.</p>}
  </>
}
