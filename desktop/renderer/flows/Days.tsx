import { useState } from 'react'
import type { FlowProps } from '../Handover'
import { dayLabel, formatMs } from '../topics'

const shown = 3

/** 날짜마다 다룬 주제, 쓴 시간, 마지막으로 본 자료. 이 PC의 기록만으로 만든다. */
export default function Days({ state }: Pick<FlowProps, 'state'>) {
  const [all, setAll] = useState(false)
  const days = state.days ?? []
  if (!days.length) return null
  return <section className="days block" aria-label="날짜별 기록">
    <h3>날짜별 기록</h3>
    <ul>{(all ? days : days.slice(0, shown)).map(({ date, ms, topics, last }) => <li key={date}>
      <h4><time dateTime={date}>{dayLabel(date)}</time><small>{formatMs(ms)}</small></h4>
      {topics.length > 0 && <p>{topics.map(({ name, ms: spent }) => `${name} ${formatMs(spent)}`).join(' · ')}</p>}
      {last && <p className="last">마지막으로 본 자료 <b>{last.title}</b>{last.place && ` · ${last.place}`}</p>}
    </li>)}</ul>
    {days.length > shown && <button className="text" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? '최근 기록만 보기' : `이전 기록 ${days.length - shown}일 더 보기`}</button>}
  </section>
}
