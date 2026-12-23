import type { FlowProps } from '../Handover'
import { Kind } from './Evidence'
import FileButton from './FileButton'

export default function Sources({ state, open, ask, files, failedIds, running }: FlowProps & { failedIds: string[] }) {
  return <>
    <ul className="sources">
      {state.sources.map(({ id, kind, title, evidence }) => <li key={id}>
        <details>
          <summary><Kind kind={kind} /><b>{title}</b></summary>
          <p className="why">{evidence || '내용이 비어 있어요.'}</p>
        </details>
        <button onClick={() => open([id])} aria-label={`${title} 열기`}>열기 ↗</button>
        {failedIds.includes(id) && <p className="error">열지 못했어요. 자료가 옮겨졌거나 지워졌을 수 있어요.</p>}
      </li>)}
    </ul>
    {!state.sources.length && <p>아직 자료가 없어요.</p>}
    <div className="row">
      <FileButton {...files} />
      {state.sources.length > 0 && <button onClick={ask} disabled={running}>요약 새로 만들기</button>}
    </div>
  </>
}
