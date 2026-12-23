import { useEffect, useState } from 'react'
import type { WorkState } from '../shared/state'

export default function App() {
  const [state, setState] = useState<WorkState | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const result = await window.ieoon.getState()
        if (!Array.isArray(result?.works)) throw new Error('Invalid work list')
        if (active) setState(result)
      } catch {
        if (active) setFailed(true)
      }
    }
    void load()
    return () => { active = false }
  }, [])

  const work = state?.works.find(item => item.id === state.workId)
  const briefing = state?.briefing
  const current = briefing && briefing.workId === state.workId &&
    briefing.revision === state.revision && briefing.tasksRevision === state.tasksRevision
  return (
    <main>
      <strong>이어온</strong>
      <section>
        <svg width="104" height="54" viewBox="0 0 104 54" aria-hidden="true">
          <path d="M4 28 Q26 -16 52 28 T100 28" fill="none" stroke="#126557" strokeWidth="7" strokeLinecap="round"/>
          <circle cx="52" cy="28" r="9" fill="#ffc339"/>
        </svg>
        <h1>{work?.title ?? '어제의 나에게 인수인계받다.'}</h1>
        {failed ? <p role="alert">작업을 불러오지 못했어요.</p>
          : !state ? <p>작업을 불러오는 중이에요.</p>
          : !work ? <p>아직 저장된 작업이 없어요.</p>
          : <>
            {state.mode === 'mock' && <small>예시 데이터</small>}
            {current && briefing.summary.length
              ? briefing.summary.map(({ text }, index) => <p key={index}>{text}</p>)
              : <p>아직 이 작업의 최신 요약이 없어요.</p>}
            {current && briefing.suggestions[0] && <p>먼저 할 일 · {briefing.suggestions[0].action}</p>}
          </>}
      </section>
      <footer>이어온 데스크톱 · {window.ieoon?.platform === 'darwin' ? 'macOS' : window.ieoon?.platform}</footer>
    </main>
  )
}
