import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { WorkState } from '../shared/state'
import type { IeoonApi } from './bridge'
import Handover from './Handover'

export default function App({ api, missing }: { api: IeoonApi; missing: string[] }) {
  const [state, setState] = useState<WorkState | null>(null)
  const [failed, setFailed] = useState(false)
  const [creating, setCreating] = useState(false)
  const [selectingId, setSelectingId] = useState<string | null>(null)
  const [error, setError] = useState<{ from: 'create' | 'select'; message: string } | null>(null)
  // 생성과 전환은 한 번에 하나만 실행해 늦은 응답이 화면을 덮지 않게 한다.
  // state는 다음 렌더링부터 반영되므로 연속 입력은 ref로 막는다.
  const busy = useRef(false)
  const shownId = useRef<string | null>(null)
  const createPopover = useRef<HTMLDivElement>(null)

  const show = useCallback((next: WorkState) => {
    shownId.current = next.workId
    setState(next)
  }, [])

  // forWork에서 시작한 요청의 응답은 그 작업을 보고 있을 때만, 더 오래된 상태가 아닐 때만 반영한다.
  const apply = useCallback((next: WorkState, forWork: string) => {
    if (shownId.current !== forWork) return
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
    return api.onChange(next => { if (!busy.current) show(next) })
  }, [api, load, show])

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
      setError({ from: 'create', message: '작업을 만들지 못했어요. 다시 시도해 주세요.' })
    } finally {
      busy.current = false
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
      setError({ from: 'select', message: '작업을 바꾸지 못했어요. 다시 시도해 주세요.' })
    } finally {
      busy.current = false
      setSelectingId(null)
    }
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
      <h1>작업을 불러오지 못했어요</h1>
      <p role="alert">이어온을 다시 연결해 주세요.</p>
      <div className="row"><button className="primary" onClick={() => void load()}>다시 불러오기</button></div>
    </div>
  } else if (!state) {
    content = <p className="body" role="status">작업을 불러오는 중이에요.</p>
  } else if (!work) {
    content = <div className="body start">
      <h1>어제의 나에게<br />인수인계받다.</h1>
      <p>이어 갈 작업의 이름을 정하고 자료를 고르면 기록을 시작해요.</p>
      {createForm}
    </div>
  } else {
    content = <>
      <header className="top">
        <h1 className="hidden-text">{work.title}</h1>
        <div className="picker">
          <select id="work-select" aria-label="작업 선택" value={selectedId} aria-disabled={pending}
            aria-invalid={!!selectError} aria-describedby={selectError ? 'select-error' : undefined}
            onChange={event => void handleSelect(event.target.value)}>
            {state.works.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
          <button className="quiet" popoverTarget="create-work">+ 새 작업</button>
          <div id="create-work" ref={createPopover} popover="auto"
            onToggle={event => { if (event.newState === 'open') event.currentTarget.querySelector('input')?.focus() }}>
            {createForm}
          </div>
        </div>
        {selectError && <p id="select-error" className="error" role="alert">{selectError}</p>}
      </header>
      {selectingId ? <p className="body" role="status">작업을 불러오는 중이에요.</p>
        : <Handover key={work.id} api={api} state={state} title={work.title} apply={apply} />}
    </>
  }

  return <main>
    <strong className="brand">이어온</strong>
    <section className="panel" aria-label="이어온 인수인계">{content}</section>
    {missing.length > 0 && <p className="linked">예시 연결 · 일부 기능은 실제 파일이나 AI를 쓰지 않아요</p>}
  </main>
}
