import type { CSSProperties } from 'react'
import { isBusy, type Status, type WorkRef } from '../progress'
import Retry from './Retry'

interface Props {
  status: Status
  /** 지금 열 수 있는 작업의 ID. */
  workIds: string[]
  retry?: (workId: string) => Promise<void>
  onOpen: (workId: string) => void
}

/** 자동 기록 상세 창의 ‘정리 상태’. */
export default function Progress({ status, workIds, retry, onOpen }: Props) {
  const { progress } = status
  if (!progress || progress.stage === 'idle') return null
  const { stage, done, total, failed, current, finished = [] } = progress
  if (stage === 'empty') return <section className="progress">
    <h3>정리 상태</h3>
    <p>새로 정리할 기록이 없어요.</p>
  </section>

  const classifying = stage === 'classifying'
  // 보관하거나 지운 작업은 이름만 보인다.
  const name = ({ workId, title }: WorkRef) => workIds.includes(workId)
    ? <button className="text" onClick={() => onOpen(workId)} title="이 작업 열기">{title}</button> : <span>{title}</span>
  return <section className="progress" tabIndex={-1} aria-label="정리 상태">
    <h3>정리 상태</h3>
    <ol className="steps">
      <li aria-current={classifying ? 'step' : undefined}>분류{!classifying && ' ✓'}</li>
      <li aria-current={stage === 'summarizing' || stage === 'partial' ? 'step' : undefined}>요약{!classifying && (stage === 'done' ? ' ✓' : ` ${done}/${total}`)}</li>
      <li aria-current={stage === 'done' ? 'step' : undefined}>완료{stage === 'done' && ' ✓'}</li>
    </ol>
    {/* 단계와 개수를 위에 글로 적었으므로 막대는 읽지 않는다. 분류는 얼마나 남았는지 알 수 없다. */}
    <div className={classifying ? 'bar busy' : 'bar'} aria-hidden="true"
      style={{ '--done': classifying ? 1 : total ? done / total : 0 } as CSSProperties} />
    {(finished.length > 0 || current || failed.length > 0) && <ul>
      {finished.map(work => <li key={work.workId}>{name(work)}<small className="why">완료</small></li>)}
      {stage === 'summarizing' && current && <li>{name(current)}<small className="why">요약 중</small></li>}
      {failed.map(failure => <li key={failure.workId}>{name(failure)}<small className="lost">요약 실패</small>
        <Retry failure={failure} busy={isBusy(status)} countdown retry={retry} /></li>)}
    </ul>}
  </section>
}
