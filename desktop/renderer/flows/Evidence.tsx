import type { Source } from '../bridge'

export const Kind = ({ kind }: { kind: Source['kind'] }) =>
  <small className={`kind ${kind}`}>{{ file: '파일', web: '웹', app: '앱', doc: '문서' }[kind]}</small>

// 근거 이름을 누르면 저장해 둔 발췌를 펼친다.
export default function Evidence({ ids, sources }: { ids: string[]; sources: Source[] }) {
  return <ul className="evidence">
    {ids.map(id => sources.find(source => source.id === id)).filter(source => !!source).map(({ id, kind, title, evidence }) =>
      <li key={id}><details>
        <summary><Kind kind={kind} />{title}</summary>
        <p>{evidence || '저장된 발췌가 없어요.'}</p>
      </details></li>)}
  </ul>
}
