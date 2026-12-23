import type { CSSProperties } from 'react'
import type { ActivityStatus } from '../../shared/state'
import Retry from './Retry'

interface Props {
  status: ActivityStatus
  /** 지금 열 수 있는 작업. */
  works: { id: string; title: string }[]
  retry: () => Promise<boolean>
  onOpen: (workId: string) => void
}

/** 자동 기록 상세 창의 ‘정리 상태’. */
export default function Progress({ status, works, retry, onOpen }: Props) {
  const { running, error, progress: { stage, done, total, failed, grouping } } = status
  if (stage === 'idle') return running || error ? null : <section className="progress">
    <h3>정리 상태</h3>
    <p>새로 정리할 기록이 없어요.</p>
  </section>

  // 분류하는 중이거나 분류하지 못해 요약을 시작하지 않았다.
  const first = stage === 'grouping' || (!!grouping && stage !== 'summarizing')
  const finished = stage === 'done'
  return <section className="progress" tabIndex={-1} aria-label="정리 상태">
    <h3>정리 상태</h3>
    <ol className="steps">
      <li aria-current={first ? 'step' : undefined}>분류{!first && ' ✓'}</li>
      <li aria-current={!first && !finished ? 'step' : undefined}>요약{finished ? ' ✓' : !first && ` ${done}/${total}`}</li>
      <li aria-current={finished ? 'step' : undefined}>완료{finished && ' ✓'}</li>
    </ol>
    {/* 단계와 개수를 위에 글로 적었으므로 막대는 읽지 않는다. 분류는 얼마나 남았는지 알 수 없다. */}
    <div className={stage === 'grouping' ? 'bar busy' : 'bar'} aria-hidden="true"
      style={{ '--done': stage === 'grouping' ? 1 : !first && total ? done / total : 0 } as CSSProperties} />
    {(grouping || failed.length > 0) && <ul>
      {grouping && <li><span>작업 분류</span><small className="lost">실패</small><Retry failure={grouping} status={status} countdown retry={retry} /></li>}
      {failed.map(failure => {
        const work = works.find(({ id }) => id === failure.workId)
        return <li key={failure.workId}>
          {work ? <button className="text" onClick={() => onOpen(work.id)} title="이 작업 열기">{work.title}</button> : <span>보관한 작업</span>}
          <small className="lost">요약 실패</small><Retry failure={failure} status={status} countdown retry={retry} />
        </li>
      })}
    </ul>}
  </section>
}
