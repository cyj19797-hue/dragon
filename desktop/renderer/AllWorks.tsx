import { useState, type KeyboardEvent } from 'react'
import type { WorkState } from '../shared/state'
import { formatTime } from './briefing'
import { itemsOf, searchWorks, SORTS, sortWorks, type Sort } from './workList'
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

interface Props {
  state: WorkState
  all: WorkState[] | null
  openingId: string | null
  disabled: boolean
  error: string
  onOpen: (workId: string) => void
  onBack: () => void
}

/** 작업이 많을 때 첫 화면 자리에 나오는 전체 작업 목록. */
export default function AllWorks({ state, all, openingId, disabled, error, onOpen, onBack }: Props) {
  const [sort, setSort] = useState(savedSort)
  const [query, setQuery] = useState('')
  const items = sortWorks(searchWorks(itemsOf(state, all), query), sort)

  function handleSort(next: Sort) {
    setSort(next)
    try {
      localStorage.setItem(SORT_KEY, next)
    } catch { /* 저장하지 못하면 이번 화면에서만 쓴다. */ }
  }

  return <div className="all">
    <button className="back" onClick={onBack}>← 돌아가기</button>
    <h2>전체 작업 {state.works.length}개</h2>
    <div className="row">
      <input type="search" aria-label="작업 이름 검색" placeholder="작업 이름 검색" autoComplete="off" value={query}
        onChange={event => setQuery(event.target.value)} />
      <label>정렬 <select value={sort} onChange={event => handleSort(event.target.value as Sort)}>
        {Object.entries(SORTS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!items.length && <p className="none" role="status">찾는 이름의 작업이 없어요.</p>}
    <ul aria-label="전체 작업" onKeyDown={moveFocus}>
      {items.map(({ id, title, data, time }) => <li key={id}>
        <button data-work={id} aria-current={id === state.workId || undefined} aria-disabled={disabled} onClick={() => onOpen(id)}>
          <b>{title}</b>
          <small>{openingId === id ? '여는 중이에요' : time ? formatTime(time) : ''}</small>
          <span>{describe(data, all !== null)}</span>
          {data && <small><span className={data.paused ? 'dot off' : 'dot'} aria-hidden="true" />{data.paused ? '기록 멈춤' : '기록 중'}</small>}
        </button>
      </li>)}
    </ul>
  </div>
}
