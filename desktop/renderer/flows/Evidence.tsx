import type { ReactNode } from 'react'
import type { Source } from '../bridge'
import { sourceType } from '../sourceType'

// 종류마다 16×16 아이콘의 선
const ICONS: Record<Source['kind'], string> = {
  file: 'M9.5 1.5H4A1.5 1.5 0 0 0 2.5 3v10A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5V5.5zv4h4',
  web: 'M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM1.5 8h13M8 1.5c2 1.8 2.8 4 2.8 6.5S10 12.7 8 14.5C6 12.7 5.2 10.5 5.2 8S6 3.3 8 1.5z',
  app: 'M3 2.5h10A1.5 1.5 0 0 1 14.5 4v8a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12V4A1.5 1.5 0 0 1 3 2.5zM1.5 6h13',
  doc: 'M4 1.5h8A1.5 1.5 0 0 1 13.5 3v10a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 13V3A1.5 1.5 0 0 1 4 1.5zM5.5 5h5M5.5 8h5M5.5 11h3'
}

/** 종류 아이콘, 파일 형식(없으면 종류), 자료 이름을 한 묶음으로 그린다. 바깥 여백은 감싸는 상자가 style.css의 --source로 똑같이 준다. */
export const SourceName = ({ source, children }: { source: Pick<Source, 'kind' | 'ext'>; children: ReactNode }) =>
  <span className="source-name">
    <svg className={`kind ${source.kind}`} viewBox="0 0 16 16" aria-hidden="true"><path d={ICONS[source.kind]} /></svg>
    <small className="type">{sourceType(source)}</small>
    {children}
  </span>

interface Props { ids: string[]; sources: Source[] }

const pick = ({ ids, sources }: Props) => ids.map(id => sources.find(source => source.id === id)).filter(source => !!source)
  // 같은 앱이 주제마다 있으면 이름만으로는 구별되지 않는다.
  .map(source => source.kind === 'app' && source.topic ? { ...source, title: `${source.title} · ${source.topic}` } : source)

/** 작업 요약의 근거 이름. 어떤 자료를 썼는지만 알리고, 누르면 바로 연다. 다시 열 수 없는 웹 자료는 이름만 보인다. */
export function Refs({ open, ...props }: Props & { open: (sourceIds: string[]) => void }) {
  return <ul className="evidence">
    {pick(props).map(source => {
      const { id, kind, title, canOpen } = source
      return <li key={id}>{kind !== 'web' || canOpen
        ? <button className="ref" onClick={() => open([id])} aria-label={`${title} 열기`} title="바로 열기"><SourceName source={source}>{title}</SourceName></button>
        : <span className="ref"><SourceName source={source}>{title}</SourceName></span>}</li>
    })}
  </ul>
}

/** 체크리스트의 근거. 자료 카드가 다른 탭에 있으므로 그 자리에서 저장해 둔 발췌를 펼친다. */
export default function Evidence(props: Props) {
  return <ul className="evidence">
    {pick(props).map(source =>
      <li key={source.id}><details>
        <summary><SourceName source={source}>{source.title}</SourceName></summary>
        <p>{source.evidence || '저장된 발췌가 없어요.'}</p>
      </details></li>)}
  </ul>
}
