import type { IeoonApi } from '../bridge'
import type { FlowProps } from '../Handover'
import { Kind } from './Evidence'
import FileButton from './FileButton'
import Suggestions from './Suggestions'

export default function Sources({ api, state, open, ask, files, failedIds, running }: FlowProps & { api: IeoonApi; failedIds: string[] }) {
  const workId = state.workId!
  const { length } = state.sources
  return <div className="sources">
    {length > 0 ? <ul>
      {state.sources.map(({ id, kind, title, evidence }) => <li key={id}>
        <details>
          <summary><Kind kind={kind} /><b>{title}</b></summary>
          <p className="why">{evidence || '내용이 비어 있어요.'}</p>
        </details>
        {/* 웹 자료는 Main이 아직 주소를 저장하지 않아 열 수 없다. */}
        {kind !== 'web' && <button onClick={() => open([id])} aria-label={`${title} 열기`}>열기 ↗</button>}
        {failedIds.includes(id) && <p className="error">열지 못했어요. 자료가 옮겨졌거나 지워졌을 수 있어요.</p>}
      </li>)}
    </ul> : <>
      <h2>이어 갈 자료를 골라 주세요</h2>
      <p>고른 파일의 변화를 기록해 두었다가 다음에 이어서 할 일을 알려 드려요.</p>
    </>}
    {/* 추천은 운영체제의 파일 사용 기록으로 만든다. */}
    {['darwin', 'win32'].includes(window.ieoon?.platform ?? '') && !state.paused &&
      <Suggestions key={`${workId}:${length}`} api={api} workId={workId} auto={!length} disabled={files.picking} onAdd={files.add} />}
    <div className="row">
      <FileButton {...files} primary={!length} />
      {length > 0 && <button onClick={ask} disabled={running}>요약 새로 만들기</button>}
    </div>
  </div>
}
