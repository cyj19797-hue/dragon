import type { Source } from '../bridge'

export const Kind = ({ kind }: { kind: Source['kind'] }) =>
  <small className={`kind ${kind}`}>{kind === 'file' ? '파일' : '웹'}</small>

interface Props { ids: string[]; sources: Source[] }

const pick = ({ ids, sources }: Props) => ids.map(id => sources.find(source => source.id === id)).filter(source => !!source)

/** 작업 요약의 근거 이름. 누르면 아래 자료 섹션의 카드로 옮겨 간다. */
export function Refs({ show, ...props }: Props & { show: (sourceId: string) => void }) {
  return <ul className="evidence">
    {pick(props).map(({ id, kind, title }) =>
      <li key={id}><button className="ref" onClick={() => show(id)} title="아래 자료에서 보기"><Kind kind={kind} />{title}</button></li>)}
  </ul>
}

/** 체크리스트의 근거. 자료 카드가 다른 탭에 있으므로 그 자리에서 저장해 둔 발췌를 펼친다. */
export default function Evidence(props: Props) {
  return <ul className="evidence">
    {pick(props).map(({ id, kind, title, evidence }) =>
      <li key={id}><details>
        <summary><Kind kind={kind} />{title}</summary>
        <p>{evidence || '저장된 발췌가 없어요.'}</p>
      </details></li>)}
  </ul>
}
