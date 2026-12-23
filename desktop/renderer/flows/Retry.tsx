import { useEffect, useState } from 'react'
import { untilRetry, type Failure, type Mark } from '../progress'

/** 작업 섹션과 전체 작업 목록에 붙는 작은 표시. */
export const WorkMark = ({ mark }: { mark: Mark | null }) => mark &&
  <small className="mark"><i className={mark.kind === 'busy' ? 'dot busy' : 'dot off'} aria-hidden="true" />{mark.kind === 'busy' ? '요약 중' : '요약 실패'}</small>

function Countdown({ at }: { at?: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const left = untilRetry(at, now)
  return left ? <> · {left}</> : null
}

interface Props {
  failure: Failure
  /** 정리하는 동안에는 다시 요청할 수 없다. */
  busy: boolean
  countdown?: boolean
  retry?: (workId: string) => Promise<void>
}

/** 실패한 작업을 다시 시도하는 방법. 자동이면 안내만, 직접 해야 하면 버튼을 보인다. */
export default function Retry({ failure, busy, countdown, retry }: Props) {
  const [failed, setFailed] = useState(false)
  if (failure.retry === 'auto') return <small className="why">자동으로 다시 시도해요{countdown && <Countdown at={failure.nextRetryAt} />}</small>
  if (!retry) return null
  return <>
    <button disabled={busy} aria-label={`${failure.title} ${busy ? '정리 중' : '다시 시도'}`} onClick={event => {
      // 버튼이 사라져도 키보드 위치를 잃지 않게 한다.
      event.currentTarget.closest<HTMLElement>('[tabindex="-1"]')?.focus()
      setFailed(false)
      retry(failure.workId).catch(() => setFailed(true))
    }}>{busy ? '정리 중…' : '다시 시도'}</button>
    {failed && <p className="error" role="alert">다시 시도하지 못했어요. 잠시 뒤에 눌러 주세요.</p>}
  </>
}
