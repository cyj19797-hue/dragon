import { useState, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import type { WorkState } from '../shared/state'
import { briefingOf, formatTime, isStale, listItems } from './briefing'
import { itemsOf, MAX_PINS, MAX_SECTIONS, pinFirst, recentWorks } from './workList'

interface Props {
  state: WorkState
  all: WorkState[] | null
  openingId: string | null
  disabled: boolean
  onOpen: (workId: string, resume?: boolean) => void
  onShowAll: () => void
}

// 카드 색은 목록 순서대로 네 가지를 돌려 쓴다.
export const toneOf = (state: WorkState, workId: string) => state.works.findIndex(({ id }) => id === workId) % 4

/** 섹션과 전체 작업 목록이 함께 쓰는 한 줄 설명. */
export function describe(data: WorkState | undefined, loaded: boolean) {
  if (!data) return loaded ? '저장 파일을 읽지 못해 지금은 열 수 없어요.' : ''
  if (!data.sources.length) return '아직 자료가 없어요. 이어 갈 파일을 골라 주세요.'
  const briefing = briefingOf(data)
  if (!briefing) return '아직 요약이 없어요.'
  if (isStale(data)) return '요약을 만든 뒤 자료가 바뀌었어요.'
  const { question } = briefing
  if (question && !data.answers.some(({ questionId }) => questionId === question.id)) return question.text
  return briefing.summary[0]?.text ?? ''
}

const PIN_KEY = 'ieoon.pins'

// 저장 공간을 쓸 수 없어도 고정하지 않은 채로 보인다.
function savedPins(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PIN_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
}

// 작업 하나가 섹션 하나다. 가리키는 섹션만 넓어지고, 아무것도 가리키지 않으면 모두 같은 크기다.
// 작업이 많으면 고정한 작업과 최근 작업만 두고 마지막 섹션에서 전체 목록을 연다.
export default function Works({ state, all, openingId, disabled, onOpen, onShowAll }: Props) {
  const [saved, setSaved] = useState(savedPins)
  const every = itemsOf(state, all)
  // 지운 작업은 고정에서도 뺀다.
  const pins = saved.filter(pin => every.some(({ id }) => id === pin))
  const many = every.length > MAX_SECTIONS
  const items = many ? recentWorks(every, state.workId, pins) : pinFirst(every, pins)

  function handlePin(id: string, button: HTMLButtonElement) {
    const next = pins.includes(id) ? pins.filter(pin => pin !== id) : [...pins, id]
    // 섹션이 자리를 옮기면 포커스를 잃으므로 다시 준다. 고정을 풀어 섹션이 사라지면 그대로 둔다.
    flushSync(() => setSaved(next))
    button.focus()
    try {
      localStorage.setItem(PIN_KEY, JSON.stringify(next))
    } catch { /* 저장하지 못하면 이 화면에서만 고정한다. */ }
  }

  return <ul className="works" aria-label="작업" style={{ '--count': many ? MAX_SECTIONS : items.length } as CSSProperties}
    // 작업이 많아 넘치면 마우스 휠로도 옆으로 넘긴다.
    onWheel={event => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY }}>
    {items.map(({ id, title, data, time }) => {
      const first = data && listItems(data).open[0]
      const pinned = pins.includes(id)
      const full = !pinned && pins.length >= MAX_PINS
      return <li key={id} className="work" data-tone={toneOf(state, id)}>
        <button className="work-open" data-work={id} aria-current={id === state.workId || undefined} aria-disabled={disabled}
          aria-describedby={`about-${id}`} onClick={() => onOpen(id)}>
          <span className="work-name">{title}</span>
          <small>{openingId === id ? '여는 중이에요' : time ? formatTime(time) : ''}</small>
        </button>
        {every.length > 1 && <button className="pin" aria-pressed={pinned} aria-label={`${title} 앞에 고정`} disabled={full}
          title={full ? `${MAX_PINS}개까지 고정할 수 있어요.` : pinned ? '고정 풀기' : '앞에 고정'}
          onClick={event => handlePin(id, event.currentTarget)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill={pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5.5 1.5h5M6.5 1.5v5L4 9.5h8L9.5 6.5v-5M8 9.5v5" /></svg>
        </button>}
        <div className="about">
          <div id={`about-${id}`}>
            <p className="about-text">{describe(data, all !== null)}</p>
            {first && <p className="about-next"><b>먼저 할 일</b>{first.action}</p>}
          </div>
          {first && first.sourceIds.length > 0 && <button className="resume main" aria-disabled={disabled}
            aria-label={`${title} 이어하기`} onClick={() => onOpen(id, true)}>이어하기 · 자료 {first.sourceIds.length}개 ↗</button>}
          {data?.mode === 'mock' && <small>예시 데이터</small>}
        </div>
      </li>
    })}
    {many && <li className="work">
      <button className="work-open show-all" aria-describedby="about-all" onClick={onShowAll}>
        <span className="work-name">전체 작업 보기 ({every.length}개)</span>
      </button>
      <div className="about"><p id="about-all">이름으로 찾거나 순서를 바꿔 볼 수 있어요.</p></div>
    </li>}
  </ul>
}
