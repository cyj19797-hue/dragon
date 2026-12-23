import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import type { WorkState } from '../shared/state'
import type { IeoonApi } from './bridge'
import { listItems } from './briefing'
import Handover from './Handover'

export default function App({ api, missing, widget }: { api: IeoonApi; missing: string[]; widget: boolean }) {
  const [state, setState] = useState<WorkState | null>(null)
  const [failed, setFailed] = useState(false)
  const [creating, setCreating] = useState(false)
  const [selectingId, setSelectingId] = useState<string | null>(null)
  const [error, setError] = useState<{ from: 'create' | 'select'; message: string } | null>(null)
  // 생성과 전환은 한 번에 하나만 실행해 늦은 응답이 화면을 덮지 않게 한다.
  // state는 다음 렌더링부터 반영되므로 연속 입력은 ref로 막는다.
  const busy = useRef(false)
  const shownId = useRef<string | null>(null)
  const missedEvent = useRef(false)
  const createPopover = useRef<HTMLDivElement>(null)
  const [folded, setFolded] = useState(false)
  const foldButton = useRef<HTMLButtonElement>(null)
  const unfoldButton = useRef<HTMLButtonElement>(null)

  const show = useCallback((next: WorkState) => {
    shownId.current = next.workId
    setState(next)
  }, [])

  // forWork에서 시작한 요청의 응답은 그 작업을 보고 있을 때만, 더 오래된 상태가 아닐 때만 반영한다.
  // 다른 작업의 상태가 오면 늦은 응답이다. 단, 그 작업을 지운 경우에는 다음 작업으로 넘어간다.
  const apply = useCallback((next: WorkState, forWork: string) => {
    if (shownId.current !== forWork) return
    if (next.workId !== forWork && next.works.some(({ id }) => id === forWork)) return
    shownId.current = next.workId
    setState(now => now?.workId === next.workId &&
      (next.revision < now.revision || next.tasksRevision < now.tasksRevision) ? now : next)
  }, [])

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const result = await api.getState()
      if (!Array.isArray(result?.works)) throw new Error('Invalid work list')
      show(result)
    } catch {
      setFailed(true)
    }
  }, [api, show])

  useEffect(() => {
    void load()
    return api.onChange(next => {
      if (busy.current) missedEvent.current = true
      else show(next)
    })
  }, [api, load, show])

  // 생성이나 전환 중에 온 변경 알림은 버리지 않고, 끝난 뒤 최신 상태를 다시 읽는다.
  function release() {
    busy.current = false
    if (!missedEvent.current) return
    missedEvent.current = false
    api.getState().then(next => { if (!busy.current) show(next) }, () => {})
  }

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
      show(await api.createWork(title))
      form.reset()
      createPopover.current?.hidePopover()
    } catch {
      setError({ from: 'create', message: '작업을 저장하지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.' })
    } finally {
      release()
      setCreating(false)
    }
  }

  async function handleSelect(id: string) {
    if (busy.current) return
    const previous = shownId.current
    busy.current = true
    shownId.current = id
    setSelectingId(id)
    setError(null)
    try {
      show(await api.selectWork(id))
    } catch {
      shownId.current = previous
      setError({ from: 'select', message: '작업을 바꾸지 못했어요. 저장 파일이 손상됐거나 저장 공간이 부족할 수 있어요.' })
    } finally {
      release()
      setSelectingId(null)
    }
  }

  function fold(next: boolean) {
    // 숨긴 버튼에 포커스가 남지 않도록 화면을 먼저 바꾼 뒤 옮긴다.
    flushSync(() => setFolded(next))
    ;(next ? unfoldButton : foldButton).current?.focus()
  }

  const pending = creating || selectingId !== null
  const createError = error?.from === 'create' ? error.message : ''
  const selectError = error?.from === 'select' ? error.message : ''
  const selectedId = selectingId ?? state?.workId ?? ''
  const work = state?.works.find(({ id }) => id === selectedId) ?? state?.works.find(({ id }) => id === state.workId)

  const createForm = <form className="create" onSubmit={handleCreate}>
    <label htmlFor="work-title">작업명</label>
    <div className="row">
      <input id="work-title" name="title" autoComplete="off" maxLength={80} placeholder="예: 부산 여행 준비" readOnly={creating}
        aria-invalid={!!createError} aria-describedby={createError ? 'create-error' : undefined} />
      <button className="primary" disabled={pending}>{creating ? '만드는 중' : '작업 만들기'}</button>
    </div>
    {createError && <p id="create-error" className="error" role="alert">{createError}</p>}
  </form>

  let content
  if (failed) {
    content = <div className="body">
      <h1>저장된 작업을 불러오지 못했어요</h1>
      <p role="alert">기존 파일은 그대로 두었어요. 저장 폴더를 확인한 뒤 다시 불러와 주세요.</p>
      <div className="row"><button className="primary" onClick={() => void load()}>다시 불러오기</button></div>
    </div>
  } else if (!state) {
    content = <p className="body" role="status">작업을 불러오는 중이에요.</p>
  } else {
    content = <>
      {state.works.length > 0 && <header className="top">
        {work && <h1 className="hidden-text">{work.title}</h1>}
        <div className="picker">
          <select id="work-select" aria-label="작업 선택" value={selectedId} aria-disabled={pending}
            aria-invalid={!!selectError} aria-describedby={selectError ? 'select-error' : undefined}
            onChange={event => void handleSelect(event.target.value)}>
            {!selectedId && <option value="">작업을 선택하세요</option>}
            {state.works.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
          {work && <>
            <button className="quiet" popoverTarget="create-work">+ 새 작업</button>
            <div id="create-work" ref={createPopover} popover="auto"
              onToggle={event => { if (event.newState === 'open') event.currentTarget.querySelector('input')?.focus() }}>
              {createForm}
            </div>
          </>}
        </div>
        {selectError && <p id="select-error" className="error" role="alert">{selectError}</p>}
      </header>}
      {selectingId ? <p className="body" role="status">작업을 불러오는 중이에요.</p>
        : work ? <Handover key={work.id} api={api} missing={missing} state={state} title={work.title} apply={apply} />
        : <div className="body start">
          <h1>어제의 나에게<br />인수인계받다.</h1>
          <p>{state.works.length > 0 ? '열 수 있는 작업이 없어요. 새 작업을 만들어 주세요.'
            : '이어 갈 작업의 이름을 정하고 자료를 고르면 기록을 시작해요.'}</p>
          {createForm}
        </div>}
    </>
  }

  // 접어도 보던 화면과 진행 중인 분석이 남도록 내용은 지우지 않고 숨긴다.
  const next = state && !failed ? listItems(state).open[0]?.action : undefined
  return <main className={folded ? 'folded' : undefined}>
    <div className="bar">
      <strong className="brand">이어온</strong>
      {widget && (folded
        ? <button ref={unfoldButton} className="pill" aria-expanded={false} onClick={() => fold(false)}>
          <span><small>{work?.title ?? '작업 없음'}</small>{next ?? '펼쳐서 보기'}</span>
          <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5l4 4 4-4" /></svg>
        </button>
        : <button ref={foldButton} className="quiet" aria-expanded onClick={() => fold(true)}>접기</button>)}
      {widget && <button className="quiet close" aria-label="이어온 닫기" onClick={() => window.close()}>×</button>}
    </div>
    <section className="panel" aria-label="이어온 인수인계" hidden={folded}>{content}</section>
    {missing.length > 0 && !folded && <p className="linked">예시 연결 · 일부 기능은 실제 파일이나 AI를 쓰지 않아요</p>}
  </main>
}
