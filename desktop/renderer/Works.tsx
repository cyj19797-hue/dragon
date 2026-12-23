import type { CSSProperties } from 'react'
import type { WorkState } from '../shared/state'
import { briefingOf, formatTime, isStale, listItems } from './briefing'

interface Props {
  state: WorkState
  all: WorkState[] | null
  openingId: string | null
  disabled: boolean
  onOpen: (workId: string, resume?: boolean) => void
}

// 카드 색은 목록 순서대로 네 가지를 돌려 쓴다.
export const toneOf = (state: WorkState, workId: string) => state.works.findIndex(({ id }) => id === workId) % 4

function describe(data: WorkState | undefined, loaded: boolean) {
  if (!data) return loaded ? '저장 파일을 읽지 못해 지금은 열 수 없어요.' : ''
  if (!data.sources.length) return '아직 자료가 없어요. 이어 갈 파일을 골라 주세요.'
  const briefing = briefingOf(data)
  if (!briefing) return '아직 요약이 없어요.'
  if (isStale(data)) return '요약을 만든 뒤 자료가 바뀌었어요.'
  const { question } = briefing
  if (question && !data.answers.some(({ questionId }) => questionId === question.id)) return question.text
  return briefing.summary[0]?.text ?? ''
}

// 작업 하나가 섹션 하나다. 가리키는 섹션만 넓어지고, 아무것도 가리키지 않으면 모두 같은 크기다.
export default function Works({ state, all, openingId, disabled, onOpen }: Props) {
  return <ul className="works" aria-label="작업" style={{ '--count': state.works.length } as CSSProperties}
    // 작업이 많아 넘치면 마우스 휠로도 옆으로 넘긴다.
    onWheel={event => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY }}>
    {state.works.map(({ id, title }) => {
      const current = id === state.workId
      const data = current ? state : all?.find(({ workId }) => workId === id)
      const first = data && listItems(data).open[0]
      return <li key={id} className="work" data-tone={toneOf(state, id)}>
        <button className="work-open" data-work={id} aria-current={current || undefined} aria-disabled={disabled}
          aria-describedby={`about-${id}`} onClick={() => onOpen(id)}>
          <span className="work-name">{title}</span>
          <small>{openingId === id ? '여는 중이에요' : data?.updatedAt ? formatTime(data.lastActiveAt ?? data.updatedAt) : ''}</small>
        </button>
        <div className="about">
          <div id={`about-${id}`}>
            <p className="about-text">{describe(data, all !== null)}</p>
            {data?.topics && data.topics.length > 1 && <p className="about-topics">{data.topics.slice(0, 4).map(({ name }) => name).join(' · ')}</p>}
            {first && <p className="about-next"><b>먼저 할 일</b>{first.action}</p>}
          </div>
          {first && first.sourceIds.length > 0 && <button className="resume main" aria-disabled={disabled}
            aria-label={`${title} 이어하기`} onClick={() => onOpen(id, true)}>이어하기 · 자료 {first.sourceIds.length}개 ↗</button>}
          {data?.mode === 'mock' && <small>예시 데이터</small>}
        </div>
      </li>
    })}
  </ul>
}
