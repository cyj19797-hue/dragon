import type { ReactNode } from 'react'
import type { Source } from '../bridge'

const KINDS: Record<Source['kind'], string> = { file: '파일', web: '웹', app: '앱', doc: '문서' }

/** 종류 배지와 자료 이름을 한 묶음으로 그린다. 바깥 여백은 감싸는 상자가 style.css의 --source로 똑같이 준다. */
export const SourceName = ({ kind, children }: { kind: Source['kind']; children: ReactNode }) =>
  <span className="source-name"><small className={`kind ${kind}`}>{KINDS[kind]}</small>{children}</span>

interface Props { ids: string[]; sources: Source[] }

const pick = ({ ids, sources }: Props) => ids.map(id => sources.find(source => source.id === id)).filter(source => !!source)
  // 같은 앱이 주제마다 있으면 이름만으로는 구별되지 않는다.
  .map(source => source.kind === 'app' && source.topic ? { ...source, title: `${source.title} · ${source.topic}` } : source)

/** 작업 요약의 근거 이름. 어떤 자료를 썼는지만 알리고, 누르면 바로 연다. 다시 열 수 없는 웹 자료는 이름만 보인다. */
export function Refs({ open, ...props }: Props & { open: (sourceIds: string[]) => void }) {
  return <ul className="evidence">
    {pick(props).map(({ id, kind, title, canOpen }) =>
      <li key={id}>{kind !== 'web' || canOpen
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
