import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import type { WorkState } from '../shared/state'
import type { IeoonApi } from './bridge'
import { listItems } from './briefing'
import AllWorks from './AllWorks'
import Activity from './flows/Activity'
import Archive from './Archive'
import Handover from './Handover'
import Pin, { usePins } from './Pin'
import { markOf, isBusy, type ActivitySource } from './progress'
import Theme from './Theme'
import { useActivity } from './useActivity'
import { MAX_SECTIONS } from './workList'
import Works, { toneOf } from './Works'

export default function App({ api, missing, widget, source }: { api: IeoonApi; missing: string[]; widget: boolean; source?: ActivitySource }) {
  const activity = useActivity(source)
  const progress = activity.status?.progress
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
  const [all, setAll] = useState<WorkState[] | null>(null)
  const [opened, setOpened] = useState(false)
  const [listing, setListing] = useState(false)
  const { pins, toggle: togglePin } = usePins(state?.works ?? [])
  const [resume, setResume] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const archiveButton = useRef<HTMLButtonElement>(null)
  const wasOpened = useRef(false)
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
    if (next.workId !== forWork) setOpened(false)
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

  // 다른 작업의 섹션에 보일 내용도 최신으로 맞춘다.
  useEffect(() => {
    let current = true
    api.getAllStates().then(states => { if (current) setAll(states) }, () => {})
    return () => { current = false }
  }, [api, state])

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
      setArchiving(false)
      setOpened(true)
      form.reset()
      createPopover.current?.hidePopover()
    } catch {
      setError({ from: 'create', message: '작업을 저장하지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.' })
    } finally {
      release()
      setCreating(false)
    }
  }

  async function handleOpen(id: string, resume = false) {
    if (busy.current) return
    if (id === shownId.current) {
      setError(null)
      setResume(resume)
      setOpened(true)
      return
    }
    const previous = shownId.current
    busy.current = true
    shownId.current = id
    setSelectingId(id)
    setError(null)
    try {
      show(await api.selectWork(id))
      setResume(resume)
      setOpened(true)
    } catch {
      shownId.current = previous
      // 여는 동안 버린 이전 작업의 응답이 있을 수 있어 최신 상태를 다시 읽는다.
      missedEvent.current = true
      setError({ from: 'select', message: '작업을 열지 못했어요. 저장 파일이 손상됐거나 저장 공간이 부족할 수 있어요.' })
    } finally {
      release()
      setSelectingId(null)
    }
  }

  // 화면을 다시 불러와도 창의 접힌 상태가 화면과 같도록 처음에도 알린다.
  useEffect(() => { void window.ieoon?.setFolded(folded) }, [folded])

  function fold(next: boolean) {
    // 숨긴 버튼에 포커스가 남지 않도록 화면을 먼저 바꾼 뒤 옮긴다.
    flushSync(() => setFolded(next))
    ;(next ? unfoldButton : foldButton).current?.focus()
  }

  function closeArchive() {
    flushSync(() => setArchiving(false))
    archiveButton.current?.focus()
  }

  const pending = creating || selectingId !== null
  const createError = error?.from === 'create' ? error.message : ''
  const selectError = error?.from === 'select' ? error.message : ''
  const work = state?.works.find(({ id }) => id === state.workId)
  const inside = opened && !!work
  // 작업을 지워 섹션에 모두 들어가면 목록을 닫는다.
  if (listing && state && state.works.length <= MAX_SECTIONS) setListing(false)

  // 작업을 열면 돌아가기 버튼으로, 첫 화면으로 돌아오면 보던 작업으로, 작업이 없으면 작업명 입력으로 포커스를 옮긴다.
  useEffect(() => {
    if (inside === wasOpened.current) return
    wasOpened.current = inside
    const target = inside ? '.back' : '[data-work][aria-current]'
    ;(document.querySelector<HTMLElement>(target) ?? document.getElementById('work-title'))?.focus()
  }, [inside])

  function showList(next: boolean) {
    // 누른 버튼이 사라지므로 화면을 먼저 바꾼 뒤 포커스를 옮긴다.
    flushSync(() => setListing(next))
    document.querySelector<HTMLElement>(next ? '.all .back' : '.show-all')?.focus()
  }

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
    content = <div className="body start">
      <h1>저장된 작업을 불러오지 못했어요</h1>
      <p role="alert">기존 파일은 그대로 두었어요. 저장 폴더를 확인한 뒤 다시 불러와 주세요.</p>
      <div className="row"><button className="primary" onClick={() => void load()}>다시 불러오기</button></div>
    </div>
  } else if (!state) {
    content = <p className="body start" role="status">작업을 불러오는 중이에요.</p>
  } else if (archiving && !inside) {
    content = <Archive api={api} state={state} onState={show} onHome={closeArchive} />
  } else if (!state.works.length) {
    content = <div className="body start">
      <h1>어제의 나에게<br />인수인계받다.</h1>
      <p>이어 갈 작업의 이름을 정하고 자료를 고르면 기록을 시작해요.</p>
      {createForm}
    </div>
  } else {
    // 섹션 화면으로 돌아가도 보던 화면과 진행 중인 분석이 남도록 작업 화면은 숨기기만 한다.
    content = <>
      {work && <div className="opened" hidden={!inside}>
        <Handover key={work.id} api={api} missing={missing} state={state} title={work.title} tone={toneOf(state, work.id)}
          apply={apply} onHome={() => setOpened(false)} mark={markOf(progress, work.id)} tidying={!!activity.status && isBusy(activity.status)} retry={activity.retry}
          pin={state.works.length > 1 && <Pin id={work.id} title={work.title} pins={pins} onToggle={() => togglePin(work.id)} />} resume={resume && inside} onResumed={() => setResume(false)} />
      </div>}
      {!inside && listing && <AllWorks state={state} all={all} openingId={selectingId} disabled={pending} error={selectError} pins={pins} progress={progress}
        onOpen={id => void handleOpen(id)} onBack={() => showList(false)} />}
      {!inside && !listing && <>
        <Works state={state} all={all} openingId={selectingId} disabled={pending} pins={pins} onPin={togglePin} progress={progress}
          onOpen={(id, resume) => void handleOpen(id, resume)} onShowAll={() => showList(true)} />
        {selectError && <p className="toast error" role="alert">{selectError}</p>}
      </>}
    </>
  }

  // 접어도 보던 화면과 진행 중인 분석이 남도록 내용은 지우지 않고 숨긴다.
  const next = state && !failed ? listItems(state).open[0]?.action : undefined
  return <main className={folded ? 'folded' : undefined}>
    {(!widget || folded) && <strong className="brand">이어온</strong>}
    <section className="panel" aria-label="이어온 인수인계">
      {/* 위젯을 끌어 옮기는 띠. 버튼보다 먼저 있어야 그 위의 버튼을 누를 수 있다. */}
      {widget && <div className="strip" aria-hidden="true" />}
      <div className={inside || listing || archiving ? 'controls plain' : 'controls'}>
        {!failed && <Activity hidden={inside || folded} activity={activity} workIds={state?.works.map(({ id }) => id) ?? []} onOpen={id => void handleOpen(id)} />}
        {!failed && state && <button ref={archiveButton} className="quiet" hidden={inside || listing || folded || archiving} onClick={() => setArchiving(true)}>보관함</button>}
        {!failed && !!state?.works.length && <>
          <button className="quiet" popoverTarget="create-work" hidden={inside || listing || folded || archiving}>+ 새 작업</button>
          <div id="create-work" className="sheet" ref={createPopover} popover="auto"
            onToggle={event => { if (event.newState === 'open') event.currentTarget.querySelector('input')?.focus() }}>
            {createForm}
          </div>
        </>}
        {widget && (folded
          ? <button ref={unfoldButton} className="pill" aria-expanded={false} onClick={() => fold(false)}>
            <span><small>{work?.title ?? '작업 없음'}</small>{next ?? '크게 보기'}</span>
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 5l4 4 4-4" /></svg>
          </button>
          : <button ref={foldButton} className="quiet fold" aria-expanded aria-label="작게 보기" title="작게 보기" onClick={() => fold(true)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 10h-4V6M20 4l-6 6M6 14h4v4M10 14l-6 6" /></svg>
          </button>)}
        <Theme hidden={folded} />
        {widget && <button className="quiet close" aria-label="이어온 숨기기" title="숨겨도 계속 기록해요. 작업 표시줄(트레이)이나 메뉴 막대의 아이콘으로 다시 열어요."
          onClick={() => void window.ieoon?.closeWindow()}>×</button>}
      </div>
      <div className="content" hidden={folded}>{content}</div>
    </section>
  </main>
}
