import { targetName, type ResumeTarget } from './resume'

interface Props {
  target: ResumeTarget
  className: string
  disabled?: boolean
  /** 첫 화면처럼 버튼이 여럿이면 어느 작업인지 함께 읽어 준다. */
  work?: string
  onClick: () => void
}

/** 작업 섹션과 왼쪽 패널이 함께 쓰는 이어하기 버튼. 이어할 대상이 없으면 보조 버튼 ‘자료 고르기’가 된다. */
export default function ResumeButton({ target, className, disabled, work, onClick }: Props) {
  const name = targetName(target)
  const label = target.kind === 'none' ? '자료 고르기' : `이어하기 · ${name}`
  return <>
    <button className={target.kind === 'none' ? 'main pick' : `main ${className}`} aria-disabled={disabled}
      aria-label={work ? `${work} ${label}` : undefined} title={target.kind === 'recent' ? name : undefined} onClick={onClick}>
      {target.kind === 'none' ? label : <>이어하기 · <span className="target">{name}</span> ↗</>}
    </button>
    {target.missing > 0 && <small className="missing">{target.missing}개는 찾을 수 없어요</small>}
  </>
}
