import { useState, type KeyboardEvent } from 'react'
import type { ActivityStatus, WorkState } from '../shared/state'
import { formatTime } from './briefing'
import { FailedMark } from './flows/Retry'
import { failureOf } from './progress'
import { resumeTargetOf, targetName } from './resume'
import { itemsOf, pinFirst, searchWorks, SORTS, sortWorks, type Sort } from './workList'
import { describe } from './Works'

const SORT_KEY = 'ieoon.sort'

// 저장 공간을 쓸 수 없어도 목록은 최신순으로 보인다.
function savedSort(): Sort {
  try {
    const saved = localStorage.getItem(SORT_KEY)
    return saved && Object.hasOwn(SORTS, saved) ? saved as Sort : 'recent'
  } catch {
    return 'recent'
  }
}

// 위아래 화살표로 줄을 옮긴다. Tab으로도 한 줄씩 옮길 수 있다.
function moveFocus(event: KeyboardEvent<HTMLUListElement>) {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  event.preventDefault()
  const rows = [...event.currentTarget.querySelectorAll('button')]
  rows[rows.findIndex(row => row === document.activeElement) + step]?.focus()
}

// 표 머리글과 줄에 쓰는 16×16 아이콘의 선
const Icon = ({ path }: { path: string }) => <svg className="kind" viewBox="0 0 16 16" aria-hidden="true"><path d={path} /></svg>
const LINES = 'M2.5 4h11M2.5 8h11M2.5 12h7'
const CALENDAR = 'M3.5 3h9A1.5 1.5 0 0 1 14 4.5v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12.5v-8A1.5 1.5 0 0 1 3.5 3zM2 6.5h12M5 1.5V4M11 1.5V4'
const RECORD = 'M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0zM10 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'
const PIN = 'M5.5 1.5h5M6.5 1.5v5L4 9.5h8L9.5 6.5v-5M8 9.5v5'

interface Props {
  state: WorkState
  all: WorkState[] | null
  openingId: string | null
  disabled: boolean
  error: string
  onOpen: (workId: string) => void
  /** 고정한 작업의 ID. 어떤 정렬에서든 이 순서대로 맨 위에 둔다. */
  pins: string[]
  activity: ActivityStatus | null
  onBack: () => void
}

/** 작업이 많을 때 첫 화면 자리에 나오는 전체 작업 목록. */
export default function AllWorks({ state, all, openingId, disabled, error, pins, activity, onOpen, onBack }: Props) {
  const [sort, setSort] = useState(savedSort)
  const [query, setQuery] = useState('')
  const items = pinFirst(sortWorks(searchWorks(itemsOf(state, all), query), sort), pins)

  function handleSort(next: Sort) {
    setSort(next)
    try {
      localStorage.setItem(SORT_KEY, next)
    } catch { /* 저장하지 못하면 이번 화면에서만 쓴다. */ }
  }

  return <div className="all">
    <button className="back" onClick={onBack}><span aria-hidden="true">←</span>돌아가기</button>
    <h2>전체 작업</h2>
    <div className="row">
      <input type="search" aria-label="작업 이름 검색" placeholder="작업 이름 검색" autoComplete="off" value={query}
        onChange={event => setQuery(event.target.value)} />
      <label>정렬 <select value={sort} onChange={event => handleSort(event.target.value as Sort)}>
        {Object.entries(SORTS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!items.length && <p className="none" role="status">찾는 이름의 작업이 없어요.</p>}
    {/* 줄 전체가 버튼 하나라 내용을 한 번에 읽어 주므로, 머리글은 눈으로만 보인다. */}
    {items.length > 0 && <div className="columns" aria-hidden="true">
      <span><i>Aa</i>작업</span><span><Icon path={LINES} />요약</span>
      <span><Icon path={CALENDAR} />마지막 변경</span><span><Icon path={RECORD} />기록</span>
    </div>}
    <ul aria-label="전체 작업" onKeyDown={moveFocus}>
      {items.map(({ id, title, data, time }) => {
        const target = data ? targetName(resumeTargetOf(data)) : ''
        return <li key={id}>
        <button data-work={id} aria-current={id === state.workId || undefined} aria-disabled={disabled} onClick={() => onOpen(id)}>
          <span title={title}>{pins.includes(id) && <svg className="kind pinned" viewBox="0 0 16 16" role="img" aria-label="고정됨"><path d={PIN} /></svg>}<b>{title}</b></span>
          <span title={describe(data, all !== null)}>{describe(data, all !== null)}{target && <small title={target}>이어하기 · {target}</small>}</span>
          <span>{openingId === id ? '여는 중이에요' : time ? formatTime(time) : ''}</span>
          <span>{data && <><i className={data.paused ? 'dot off' : 'dot'} aria-hidden="true" />{data.paused ? '기록 멈춤' : '기록 중'}</>}{failureOf(activity, id) && <FailedMark />}</span>
        </button>
        </li>
      })}
    </ul>
  </div>
}
