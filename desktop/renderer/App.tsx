import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { TaskPatch, WorkState } from '../shared/state'
import { Suggestions } from './Suggestions'
import { Tasks } from './Tasks'

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })

export default function App() {
  const [state, setState] = useState<WorkState | null>(null)
  const [failed, setFailed] = useState(false)
  const [creating, setCreating] = useState(false)
  const [selectingId, setSelectingId] = useState<string | null>(null)
  const [pickingFiles, setPickingFiles] = useState(false)
  const [opening, setOpening] = useState(false)
  const [savingTask, setSavingTask] = useState(false)
  const [error, setError] = useState<{ from: 'create' | 'select' | 'files' | 'open' | 'task'; message: string } | null>(null)
  // 생성, 전환, 파일 등록, 자료 열기, 할 일 변경은 한 번에 하나만 실행해 늦은 응답이 화면을 덮지 않게 한다.
  // state는 다음 렌더링부터 반영되므로 연속 입력은 ref로 막는다.
  const busy = useRef(false)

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
    const unsubscribe = window.ieoon.onChange(setState)
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const form = event.currentTarget
    const title = String(new FormData(form).get('title') ?? '').trim()
    if (!title) {
      setError({ from: 'create', message: '작업명을 입력해 주세요.' })
      return
    }
    busy.current = true
    setCreating(true)
    setError(null)
    try {
      setState(await window.ieoon.createWork(title))
      form.reset()
    } catch {
      setError({ from: 'create', message: '작업을 저장하지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.' })
    } finally {
      busy.current = false
      setCreating(false)
    }
  }

  async function handleSelect(id: string) {
    if (busy.current) return
    busy.current = true
    setSelectingId(id)
    setError(null)
    try {
      setState(await window.ieoon.selectWork(id))
    } catch {
      setError({ from: 'select', message: '작업을 바꾸지 못했어요. 저장 파일이 손상됐거나 저장 공간이 부족할 수 있어요.' })
    } finally {
      busy.current = false
      setSelectingId(null)
    }
  }

  async function handleFiles(register: () => Promise<WorkState>) {
    if (busy.current) return
    busy.current = true
    setPickingFiles(true)
    setError(null)
    try {
      setState(await register())
    } catch {
      setError({ from: 'files', message: '파일을 등록하지 못했어요. 읽을 수 있는 .md, .txt, .csv 파일인지, 자료가 20개를 넘지 않는지, 저장 공간이 충분한지 확인해 주세요.' })
    } finally {
      busy.current = false
      setPickingFiles(false)
    }
  }

  async function handleOpen({ id, sources }: { id: string; sources: WorkState['sources'] }) {
    if (busy.current) return
    busy.current = true
    setOpening(true)
    setError(null)
    try {
      const { failed } = await window.ieoon.openSources(id, sources.map(source => source.id))
      const titles = sources.filter(source => failed.includes(source.id)).map(({ title }) => title)
      if (titles.length) setError({ from: 'open', message: `열지 못한 자료: ${titles.join(', ')}. 파일을 옮기거나 지웠는지 확인해 주세요.` })
    } catch {
      setError({ from: 'open', message: '자료를 열지 못했어요. 다시 시도해 주세요.' })
    } finally {
      busy.current = false
      setOpening(false)
    }
  }

  async function handleTask(id: string, key: string, patch: TaskPatch) {
    if (busy.current) return false
    busy.current = true
    setSavingTask(true)
    setError(null)
    try {
      setState(await window.ieoon.updateTask(id, key, patch))
      return true
    } catch {
      setError({ from: 'task', message: '할 일을 저장하지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.' })
      return false
    } finally {
      busy.current = false
      setSavingTask(false)
    }
  }

  const pending = creating || savingTask || opening || pickingFiles || selectingId !== null
  const createError = error?.from === 'create' ? error.message : ''
  const selectError = error?.from === 'select' ? error.message : ''
  const filesError = error?.from === 'files' ? error.message : ''
  const openError = error?.from === 'open' ? error.message : ''
  const taskError = error?.from === 'task' ? error.message : ''
  const shownId = selectingId ?? state?.workId
  const work = state?.works.find(item => item.id === shownId)
  const briefing = state?.briefing?.workId === state?.workId ? state?.briefing : undefined
  // 할 일을 바꾼 것은 요약의 근거와 무관하므로 자료 버전만 비교한다.
  const outdated = briefing && briefing.revision !== state?.revision
  return (
    <main>
      <header>
        <strong>이어온</strong>
        {state && state.works.length > 0 && <div>
          <label htmlFor="work-select">작업 선택</label>
          <select id="work-select" value={shownId ?? ''} aria-disabled={pending}
            aria-invalid={!!selectError} aria-describedby={selectError ? 'select-error' : undefined}
            onChange={event => void handleSelect(event.target.value)}>
            {!shownId && <option value="">작업을 선택하세요</option>}
            {state.works.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
          {selectError && <p id="select-error" role="alert">{selectError}</p>}
        </div>}
      </header>
      <section>
        <svg width="104" height="54" viewBox="0 0 104 54" aria-hidden="true">
          <path d="M4 28 Q26 -16 52 28 T100 28" fill="none" stroke="#126557" strokeWidth="7" strokeLinecap="round"/>
          <circle cx="52" cy="28" r="9" fill="#ffc339"/>
        </svg>
        <h1>{work?.title ?? '어제의 나에게 인수인계받다.'}</h1>
        {failed ? <p role="alert">저장된 작업을 불러오지 못했어요. 기존 파일은 그대로 두었으니 저장 폴더를 확인한 뒤 앱을 다시 실행해 주세요.</p>
          : !state || selectingId ? <p>작업을 불러오는 중이에요.</p>
          : !work ? <p>{state.works.length ? '열 수 있는 작업이 없어요. 새 작업을 만들어 주세요.' : '아직 저장된 작업이 없어요.'}</p>
          : <>
            {briefing
              ? <>
                <small>{state.mode === 'mock' ? '예시 데이터' : 'AI 요약'}{state.briefingAt && ` · ${formatTime(state.briefingAt)} 작성`}</small>
                {outdated && <p>요약한 뒤 자료가 바뀌었어요. 아래는 이전 요약이에요.</p>}
                {briefing.summary.map(({ text }, index) => <p key={index}>{text}</p>)}
              </>
              : <p>아직 이 작업의 요약이 없어요.</p>}
            <Tasks key={work.id} state={state} disabled={pending} error={taskError}
              onUpdate={(key, patch) => handleTask(work.id, key, patch)}
              onResume={ids => void handleOpen({ id: work.id, sources: state.sources.filter(({ id }) => ids.includes(id)) })}/>
            {openError && <p id="open-error" role="alert">{openError}</p>}
            <div className="sources">
              {state.updatedAt && <small>자료 갱신 · {formatTime(state.updatedAt)}</small>}
              {state.sources.map(source => <div className="source" key={source.id}>
                <details>
                  <summary>{source.kind === 'file' ? '파일' : '웹'} · {source.title}</summary>
                  <p>{source.evidence || '내용이 비어 있어요.'}</p>
                </details>
                {source.kind === 'file' && <button type="button" disabled={pending} aria-label={`${source.title} 열기`}
                  onClick={() => void handleOpen({ id: work.id, sources: [source] })}>열기</button>}
              </div>)}
              {window.ieoon.platform === 'darwin' && !state.paused &&
                <Suggestions key={`${work.id}:${state.sources.length}`} workId={work.id} disabled={pending}
                  auto={state.sources.length === 0}
                  onAdd={ids => void handleFiles(() => window.ieoon.addSuggested(work.id, ids))}/>}
              <button type="button" disabled={pending || state.paused}
                aria-describedby={filesError ? 'files-error' : undefined}
                onClick={() => void handleFiles(() => window.ieoon.selectFiles(work.id))}>{pickingFiles ? '등록하는 중' : '파일 선택'}</button>
              {filesError && <p id="files-error" role="alert">{filesError}</p>}
            </div>
          </>}
        {state && <form onSubmit={handleCreate}>
          <label htmlFor="work-title">작업명</label>
          <input id="work-title" name="title" autoComplete="off" readOnly={creating}
            aria-invalid={!!createError} aria-describedby={createError ? 'create-error' : undefined}/>
          <button type="submit" disabled={pending}>{creating ? '만드는 중' : '작업 만들기'}</button>
          {createError && <p id="create-error" role="alert">{createError}</p>}
        </form>}
      </section>
      <footer>이어온 데스크톱 · {window.ieoon?.platform === 'darwin' ? 'macOS' : window.ieoon?.platform} · 창을 닫아도 메뉴 막대에서 계속 기록해요. 완전히 끝내려면 메뉴 막대 아이콘에서 종료하세요.</footer>
    </main>
  )
}
