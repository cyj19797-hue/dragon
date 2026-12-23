import type { FlowProps } from '../Handover'
import { Kind } from './Evidence'

export default function Sources({ state, run, open, ask, failedIds, running }: FlowProps & { failedIds: string[]; running: boolean }) {
  return <>
    <ul className="sources">
      {state.sources.map(({ id, kind, title, evidence }) => <li key={id}>
        <div>
          <p><Kind kind={kind} /><b>{title}</b></p>
          <p className="why">{evidence || '저장된 발췌가 없어요.'}</p>
          {failedIds.includes(id) && <p className="error">열지 못했어요. 자료가 옮겨졌거나 지워졌을 수 있어요.</p>}
        </div>
        <button onClick={() => open([id])} aria-label={`${title} 열기`}>열기 ↗</button>
      </li>)}
    </ul>
    {!state.sources.length && <p>아직 자료가 없어요.</p>}
    <div className="row">
      <button onClick={() => void run((api, id) => api.selectFiles(id))}>파일 추가</button>
      {state.sources.length > 0 && <button onClick={ask} disabled={running}>요약 새로 만들기</button>}
    </div>
  </>
}
