import { useLayoutEffect, useRef, useState } from 'react'
import type { Source } from '../bridge'
import type { FlowProps } from '../Handover'
import { briefingOf, isStale, listItems } from '../briefing'
import { canOpen } from '../resume'
import { formatSpent, groupByTopic } from '../topics'
import { SourceName } from './Evidence'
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

function Card({ source, lead, failed, onOpen }: { source: Source; lead: boolean; failed: boolean; onOpen: () => void }) {
  const { title, evidence } = source
  return <li>
    <div className="source-title">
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

export default function Sources({ state, open, ask, files, failedIds, running }: FlowProps & { failedIds: string[] }) {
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
          failed={failedIds.includes(source.id)} onOpen={() => open([source.id])} />)}</ul>
      </section>)}
    </> : <>
      <h2>이어 갈 파일을 추가해 주세요</h2>
      <p>작업하던 .md, .txt, .csv 파일을 추가하면 바뀐 내용을 기록해 두었다가 다음에 이어서 할 일을 알려 드려요.</p>
    </>}
    <div className="row">
      <FileButton {...files} primary={!length} />
      {/* 자료가 바뀌었으면 위쪽 안내의 ‘다시 분석’이 같은 일을 한다. */}
      {length > 0 && briefingOf(state) && !isStale(state) && <button className="renew" onClick={ask} disabled={running}>요약 새로 만들기</button>}
    </div>
  </div>
}
