import type { CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import type { ActivityStatus, WorkState } from '../shared/state'
import { briefingOf, formatTime, isStale } from './briefing'
import Pin from './Pin'
import { FailedMark } from './flows/Retry'
import { failureOf } from './progress'
import { headingOf, resumeTargetOf } from './resume'
import ResumeButton from './ResumeButton'
import { itemsOf, MAX_SECTIONS, pinFirst, recentWorks } from './workList'

interface Props {
  state: WorkState
  all: WorkState[] | null
  openingId: string | null
  disabled: boolean
  pins: string[]
  activity: ActivityStatus | null
  onPin: (workId: string) => void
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
  if (isStale(data)) return '요약을 만든 뒤 작업 내용이 바뀌었어요.'
  const { question } = briefing
  if (question && !data.answers.some(({ questionId }) => questionId === question.id)) return question.text
  return briefing.summary[0]?.text ?? ''
}

// 작업 하나가 섹션 하나다. 가리키는 섹션만 넓어지고, 아무것도 가리키지 않으면 모두 같은 크기다.
// 작업이 많으면 고정한 작업과 최근 작업만 두고 마지막 섹션에서 전체 목록을 연다.
export default function Works({ state, all, openingId, disabled, pins, activity, onPin, onOpen, onShowAll }: Props) {
  const every = itemsOf(state, all)
  const many = every.length > MAX_SECTIONS
  const items = many ? recentWorks(every, state.workId, pins) : pinFirst(every, pins)

  function handlePin(id: string, button: HTMLButtonElement) {
    // 섹션이 자리를 옮기면 포커스를 잃으므로 다시 준다. 고정을 풀어 섹션이 사라지면 그대로 둔다.
    flushSync(() => onPin(id))
    button.focus()
  }

  return <ul className="works" aria-label="작업" style={{ '--count': many ? MAX_SECTIONS : items.length } as CSSProperties}
    // 작업이 많아 넘치면 마우스 휠로도 옆으로 넘긴다.
    onWheel={event => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY }}>
    {items.map(({ id, title, data, time }) => {
      const target = data && resumeTargetOf(data)
      const heading = target && headingOf(data, target)
      return <li key={id} className="work" data-tone={toneOf(state, id)}>
        <button className="work-open" data-work={id} aria-current={id === state.workId || undefined} aria-disabled={disabled}
          aria-describedby={`about-${id}`} onClick={() => onOpen(id)}>
          <span className="work-name">{title}</span>
          <small>{openingId === id ? '여는 중이에요' : time ? formatTime(time) : ''}</small>
          {failureOf(activity, id) && <FailedMark />}
        </button>
        {every.length > 1 && <Pin id={id} title={title} pins={pins} onToggle={button => handlePin(id, button)} />}
        <div className="about">
          <div id={`about-${id}`}>
            <p className="about-text">{describe(data, all !== null)}</p>
            {data?.topics && data.topics.length > 1 && <p className="about-topics">{data.topics.slice(0, 4).map(({ name }) => name).join(' · ')}</p>}
            {heading && <p className="about-next"><b>{heading.label}</b>{heading.text}</p>}
          </div>
          {target && <ResumeButton target={target} className="resume" work={title} disabled={disabled} onClick={() => onOpen(id, true)} />}
          {data?.mode === 'mock' && <small>예시 데이터</small>}
        </div>
      </li>
    })}
    {many && <li className="work more">
      <button className="work-open show-all" aria-describedby="about-all" onClick={onShowAll}>
        <span className="work-name">전체 작업 보기</span>
      </button>
      <div className="about"><p id="about-all">이름으로 찾거나 순서를 바꿔 볼 수 있어요.</p></div>
    </li>}
  </ul>
}
