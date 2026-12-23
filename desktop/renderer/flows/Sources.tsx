import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EditPlan } from '../../shared/state'
import type { IeoonApi, Source } from '../bridge'
import type { FlowProps } from '../Handover'
import { briefingOf, isStale, listItems } from '../briefing'
import { canOpen } from '../resume'
import { formatSpent, groupByTopic } from '../topics'
import { SourceName } from './Evidence'
import { PlanView, reasonOf } from './EditWork'
import FileButton from './FileButton'

// 발췌는 두 줄까지 보이고, 실제로 넘칠 때만 ‘더 보기’가 나온다.
function Excerpt({ text, title }: { text: string; title: string }) {
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  const box = useRef<HTMLParagraphElement>(null)

  // 창 너비가 바뀌거나 숨어 있던 탭이 보이면 다시 잰다. 펼친 동안에는 넘침을 알 수 없어 그대로 둔다.
  useLayoutEffect(() => {
    const element = box.current
    if (!element || open) return
    const measure = () => { if (element.clientHeight) setLong(element.scrollHeight > element.clientHeight) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [open, text])

  return <>
    <p ref={box} className={open ? 'excerpt' : 'excerpt short'}>{text}</p>
    {long && <button className="text" aria-expanded={open} aria-label={`${title} 발췌 ${open ? '접기' : '더 보기'}`}
      onClick={() => setOpen(!open)}>{open ? '접기' : '더 보기'}</button>}
  </>
}

function Card({ source, lead, failed, onOpen, picked, onPick }: {
  source: Source; lead: boolean; failed: boolean; onOpen: () => void
  /** 옮길 자료를 고르는 중이면 있다. */
  picked?: boolean; onPick: () => void
}) {
  const { title, evidence } = source
  return <li>
    <div className="source-title">
      {picked !== undefined && <input type="checkbox" checked={picked} onChange={onPick} aria-label={`${title} 옮기기`} />}
      <SourceName source={source}><b>{title}</b></SourceName>
      {lead && <small className="lead-mark">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="m6 .8 1.6 3.3 3.6.5-2.6 2.5.6 3.6L6 9l-3.2 1.7.6-3.6L.8 4.6l3.6-.5z" /></svg>먼저 할 일
      </small>}
      {canOpen(source) && <button className="quiet" onClick={onOpen} aria-label={`${title} 열기`} title="이 자료만 열기">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7 3H4.5A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13h7a1.5 1.5 0 0 0 1.5-1.5V9M9.5 3H13v3.5M13 3 7.5 8.5" /></svg>
      </button>}
    </div>
    <Excerpt text={evidence || '내용이 비어 있어요.'} title={title} />
    {failed && <p className="error">열지 못했어요. 자료가 옮겨졌거나 지워졌을 수 있어요.</p>}
  </li>
}

export default function Sources({ api, state, run, open, ask, files, failedIds, running }: FlowProps & { api: IeoonApi; failedIds: string[] }) {
  const [picked, setPicked] = useState<string[] | null>(null)
  const [target, setTarget] = useState('')
  const [plan, setPlan] = useState<EditPlan | null>(null)
  const [error, setError] = useState('')
  const workId = state.workId!
  const others = state.works.filter(({ id }) => id !== workId)
  const moving = picked?.filter(id => state.sources.some(source => source.id === id)) ?? []
  const key = moving.join()

  // 고른 자료나 작업이 바뀔 때마다 결과를 다시 계산한다.
  useEffect(() => {
    setPlan(null)
    setError('')
    if (!key || !target) return
    let current = true
    api.planMove(workId, key.split(','), target)
      .then(next => { if (current) setPlan(next) }, problem => { if (current) setError(reasonOf(problem)) })
    return () => { current = false }
  }, [api, workId, key, target, state.revision, state.tasksRevision, state.paused])

  function stop() {
    setPicked(null)
    setTarget('')
  }
  async function move() {
    if (!plan) return
    const { planId } = plan
    setPlan(null)
    if (await run(api => api.applyEdit(planId))) stop()
    else setError('작업이 바뀌어 옮기지 못했어요. 자료를 다시 골라 확인해 주세요.')
  }
  const { length } = state.sources
  const groups = groupByTopic(state)
  const named = groups.some(({ name }) => name)
  const lead = listItems(state).open[0]?.sourceIds ?? []
  return <div id="sources" className={length ? 'sources block' : 'sources'} tabIndex={-1}>
    {length > 0 ? <>
      <h3>자료 {length}개</h3>
      {groups.map(({ name, minutes, sources }) => <section key={name ?? ''} className="topic">
        {named && <h4>{name ?? '그 밖의 자료'}{!!minutes && <small>{formatSpent(minutes)}</small>}</h4>}
        <ul>{sources.map(source => <Card key={source.id} source={source} lead={lead.includes(source.id)}
          failed={failedIds.includes(source.id)} onOpen={() => open([source.id])}
          picked={picked ? moving.includes(source.id) : undefined}
          onPick={() => setPicked(moving.includes(source.id) ? moving.filter(id => id !== source.id) : [...moving, source.id])} />)}</ul>
      </section>)}
    </> : <>
      <h2>이어 갈 파일을 추가해 주세요</h2>
      <p>작업하던 .md, .txt, .csv 파일을 추가하면 바뀐 내용을 기록해 두었다가 다음에 이어서 할 일을 알려 드려요.</p>
    </>}
    {picked && length > 0 && <div className="move">
      <label htmlFor="move-target">고른 자료 {moving.length}개를 옮길 작업</label>
      <select id="move-target" value={target} onChange={event => setTarget(event.target.value)}>
        <option value="">작업 고르기</option>
        {others.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select>
      {plan && <PlanView plan={plan} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="primary" disabled={!plan} onClick={() => void move()}>옮기기</button><button onClick={stop}>취소</button></div>
    </div>}
    <div className="row">
      {!picked && length > 0 && others.length > 0 && <button onClick={() => setPicked([])}>다른 작업으로 옮기기</button>}
      <FileButton {...files} primary={!length} />
      {/* 자료가 바뀌었으면 위쪽 안내의 ‘다시 분석’이 같은 일을 한다. */}
      {length > 0 && briefingOf(state) && !isStale(state) && <button className="renew" onClick={ask} disabled={running}>요약 새로 만들기</button>}
    </div>
  </div>
}
