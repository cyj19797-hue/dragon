import type { FlowProps } from '../Handover'
import { briefingOf, listItems } from '../briefing'
import { recentOf } from '../../shared/recent'
import Evidence from './Evidence'

export default function Recap({ state, run, go, ask, running }: FlowProps) {
  const briefing = briefingOf(state)
  const recent = recentOf(state)
  const trail = recent && <section className="block recent">
    <h3>마지막으로 하던 작업</h3>
    {recent.text && <p title={recent.labels.length === 1 ? recent.labels[0] : undefined}>{recent.text}</p>}
    {recent.labels.length > 1 && <div className="trail">{recent.labels.map((label, index) =>
      <span key={index} title={label}>{label}</span>)}</div>}
  </section>
  if (!briefing) return <>
    {trail}
    <p>아직 이 작업의 요약이 없어요. {state.sources.length ? '자료를 확인하고 보내면 어디까지 했는지 정리해 드려요.' : '먼저 이어 갈 자료를 골라 주세요.'}</p>
    <div className="row">{state.sources.length
      ? <button className="primary" onClick={ask} disabled={running}>요약 만들기</button>
      : <button className="primary" onClick={() => go('assets')}>자료 고르기</button>}</div>
  </>

  const { question } = briefing
  const answer = question && state.answers.find(({ questionId }) => questionId === question.id)
  const [first, ...rest] = listItems(state).open
  return <>
    <h3>여기까지 했어요</h3>
    <ol className="summary">
      {briefing.summary.map(({ text, sourceIds }, index) => <li key={index}>
        <p>{text}</p>
        <Evidence ids={sourceIds} sources={state.sources} />
      </li>)}
    </ol>
    {trail}

    {question && !answer && <div className="block">
      <h3>확인이 필요해요</h3>
      <p>{question.text}</p>
      <div className="row">
        {question.options.map(({ sourceId, label }) => <button key={sourceId}
          onClick={() => void run((api, id) => api.answer(id, question.id, sourceId))}>{label}</button>)}
        <button className="quiet" onClick={async () => {
          if (await run((api, id) => api.skipQuestion(id, question.id))) go('assets')
        }}>건너뛰기</button>
      </div>
    </div>}
    {question && answer && <div className="block">
      <p>‘{question.options.find(({ sourceId }) => sourceId === answer.sourceId)?.label}’에서 이어 갈게요. 고른 내용으로 요약을 새로 만들 수 있어요.</p>
      <div className="row"><button className="primary" onClick={ask} disabled={running}>다시 분석</button></div>
    </div>}

    {first && <div className="block">
      <h3>먼저 할 일</h3>
      <p className="first">{first.action}</p>
      {first.reason && <p className="why">{first.reason}</p>}
      <Evidence ids={first.sourceIds} sources={state.sources} />
      <button className="text" onClick={() => go('tasks')}>{rest.length ? `남은 할 일 ${rest.length}개 더 보기` : '체크리스트 보기'}</button>
    </div>}
  </>
}
