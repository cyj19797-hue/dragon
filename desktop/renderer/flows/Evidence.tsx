import type { ReactNode } from 'react'
import type { Source } from '../bridge'

// 종류마다 이름과 16×16 아이콘의 선
const KINDS: Record<Source['kind'], [name: string, path: string]> = {
  file: ['파일', 'M9.5 1.5H4A1.5 1.5 0 0 0 2.5 3v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V5.5zv4h4'],
  web: ['웹', 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM1.5 8h13M8 1.5c2 1.8 2.8 4 2.8 6.5S10 12.7 8 14.5C6 12.7 5.2 10.5 5.2 8S6 3.3 8 1.5z'],
  app: ['앱', 'M3 2.5h10A1.5 1.5 0 0 1 14.5 4v8a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12V4A1.5 1.5 0 0 1 3 2.5zM1.5 6h13'],
  doc: ['문서', 'M4 1.5h8A1.5 1.5 0 0 1 13.5 3v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 13V3A1.5 1.5 0 0 1 4 1.5zM5.5 5h5M5.5 8h5M5.5 11h3']
}

/** 종류 아이콘과 자료 이름을 한 묶음으로 그린다. 바깥 여백은 감싸는 상자가 style.css의 --source로 똑같이 준다. */
export const SourceName = ({ kind, children }: { kind: Source['kind']; children: ReactNode }) =>
  <span className="source-name">
    <svg className={`kind ${kind}`} viewBox="0 0 16 16" role="img" aria-label={KINDS[kind][0]}><title>{KINDS[kind][0]}</title><path d={KINDS[kind][1]} /></svg>
    {children}
  </span>

interface Props { ids: string[]; sources: Source[] }

const pick = ({ ids, sources }: Props) => ids.map(id => sources.find(source => source.id === id)).filter(source => !!source)

/** 작업 요약의 근거 이름. 어떤 자료를 썼는지만 알리고, 누르면 바로 연다. 웹 자료는 Main이 주소를 저장하지 않아 이름만 보인다. */
export function Refs({ open, ...props }: Props & { open: (sourceIds: string[]) => void }) {
  return <ul className="evidence">
    {pick(props).map(({ id, kind, title }) =>
      <li key={id}>{kind !== 'web'
        ? <button className="ref" onClick={() => open([id])} aria-label={`${title} 열기`} title="바로 열기"><SourceName kind={kind}>{title}</SourceName></button>
        : <span className="ref"><SourceName kind={kind}>{title}</SourceName></span>}</li>)}
  </ul>
}

/** 체크리스트의 근거. 자료 카드가 다른 탭에 있으므로 그 자리에서 저장해 둔 발췌를 펼친다. */
export default function Evidence(props: Props) {
  return <ul className="evidence">
    {pick(props).map(({ id, kind, title, evidence }) =>
      <li key={id}><details>
        <summary><SourceName kind={kind}>{title}</SourceName></summary>
        <p>{evidence || '저장된 발췌가 없어요.'}</p>
      </details></li>)}
  </ul>
}
