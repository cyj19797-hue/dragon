import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { ActivityStatus, Failure, WorkState } from '../shared/state'
import type { IeoonApi } from './bridge'
import Consent from './flows/Consent'
import Days from './flows/Days'
import DeleteWork from './flows/DeleteWork'
import EditWork from './flows/EditWork'
import type { Files } from './flows/FileButton'
import Recap from './flows/Recap'
import Retry from './flows/Retry'
import Sources from './flows/Sources'
import Tasks from './flows/Tasks'
import { briefingOf, explain, formatTime, isStale } from './briefing'
import { headingOf, nameOf, openedText, resumeTargetOf } from './resume'
import ResumeButton from './ResumeButton'

export type Flow = 'recap' | 'tasks'
export interface FlowProps {
  state: WorkState
  /** 실패하면 errorId를 id로 가진 안내를 띄우고 false를 돌려준다. */
  run: (job: (api: IeoonApi, workId: string, now: WorkState) => Promise<WorkState>, errorId?: string) => Promise<boolean>
  open: (sourceIds: string[]) => void
  go: (flow: Flow) => void
  /** 작업 요약 탭의 자료 섹션으로 옮긴다. */
  show: () => void
  ask: () => void
  files: Files
  running: boolean
}

const FLOWS: Record<Flow, string> = { recap: '작업 요약', tasks: '체크리스트' }

interface Props {
  api: IeoonApi
  missing: string[]
  state: WorkState
  title: string
  tone: number
  apply: (next: WorkState, forWork: string) => void
  onHome: () => void
  pin: ReactNode
  activity: ActivityStatus | null
  /** 자동 정리에서 이 작업의 요약이 실패했으면 그 까닭. */
  failure: Failure | null
  retry: () => Promise<boolean>
  /** 섹션에서 이어하기를 눌러 들어왔으면 이어할 자료를 바로 열고, 없으면 파일 추가로 옮긴다. */
  resume: boolean
  onResumed: () => void
}

// 작업마다 새로 만들어지므로(key) 열린 화면, 동의, 분석 상태가 다른 작업으로 넘어가지 않는다.
export default function Handover({ api, missing, state, title, tone, apply, onHome, pin, activity, failure, retry, resume, onResumed }: Props) {
  const workId = state.workId!
  const [flow, setFlow] = useState<Flow>('recap')
  const [asking, setAsking] = useState(false)
  const [analysis, setAnalysis] = useState<{ running: true } | { code?: string } | null>(null)
  const [notice, setNotice] = useState<{ text: string; bad?: boolean; id?: string; /** ‘다시 고르기’를 함께 보인다. */ again?: boolean } | null>(null)
  const [failedIds, setFailedIds] = useState<string[]>([])
  const [filesError, setFilesError] = useState('')
  const [picking, setPicking] = useState(false)
  const pickingNow = useRef(false)
  const openingNow = useRef(false)
  const alive = useRef(true)
  const [shown, setShown] = useState(0)
  const adding = useRef(false)
  const panel = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const focused = useRef<Element | null>(null)
  const latest = useRef(state)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  // 동의 화면이 뜨면 그 제목으로, 다른 탭으로 옮기면 그 탭으로 포커스를 옮긴다.
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    panel.current?.querySelector<HTMLElement>(asking ? 'h2' : '.tabs [aria-current]')?.focus()
  }, [flow, asking])

  // 누른 버튼이 사라지는 동작(완료, 답변, 취소 등) 뒤에도 키보드 위치를 잃지 않게 한다.
  useEffect(() => {
    latest.current = state
    if (!focused.current || focused.current.isConnected) return
    focused.current = null
    if (document.activeElement === document.body) panel.current?.querySelector<HTMLElement>('.tabs [aria-current]')?.focus()
  })

  // 자료 섹션이 화면에 나타난 뒤 그 자리로 옮긴다.
  useEffect(() => {
    const section = shown && document.getElementById('sources')
    if (!section) return
    // 자료를 고르러 왔으면 목록 아래의 파일 추가로 간다. 기록을 멈춰 누를 수 없으면 자료 목록만 보인다.
    const add = adding.current && section.querySelector<HTMLElement>('.add-file:not(:disabled)')
    const element = add || section
    adding.current = false
    element.focus({ preventScroll: true })
    element.scrollIntoView({
      block: add ? 'center' : 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    })
  }, [shown])

  const running = !!analysis && 'running' in analysis

  function go(next: Flow) {
    moved.current = true
    setAsking(false)
    setNotice(null)
    setFlow(next)
    body.current?.scrollTo(0, 0)
  }

  function show() {
    setAsking(false)
    setNotice(null)
    setFlow('recap')
    setShown(count => count + 1)
  }

  function pickSources() {
    adding.current = true
    show()
  }

  function cancelAsk() {
    moved.current = true
    setAsking(false)
  }

  function ask() {
    if (!state.sources.length) return show()
    go('recap')
    if (running) return
    setAnalysis(null)
    setAsking(true)
  }

  // 연속으로 눌러도 앞선 변경이 반영된 상태를 기준으로 차례대로 처리한다.
  const run: FlowProps['run'] = (job, errorId) => {
    setNotice(null)
    const result = queue.current.then(async () => {
      const next = await job(api, workId, latest.current)
      if (next.workId === workId) latest.current = next
      apply(next, workId)
      return true
    }).catch(() => {
      if (alive.current) setNotice({ bad: true, id: errorId, text: '바꾸지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.' })
      return false
    })
    queue.current = result
    return result
  }

  const refresh = useCallback(async () => apply(await api.getState(), workId), [api, apply, workId])

  // 연속으로 눌러도 선택창은 하나만 연다.
  async function register(job: () => Promise<WorkState>) {
    if (pickingNow.current) return
    pickingNow.current = true
    setPicking(true)
    setFilesError('')
    try {
      apply(await job(), workId)
    } catch {
      if (alive.current) setFilesError('파일을 등록하지 못했어요. 읽을 수 있는 .md, .txt, .csv 파일인지, 자료가 20개를 넘지 않는지, 저장 공간이 충분한지 확인해 주세요.')
    } finally {
      pickingNow.current = false
      if (alive.current) setPicking(false)
    }
  }

  // 여는 중에 다시 눌러도 같은 자료를 두 번 열지 않는다.
  async function open(sourceIds: string[]) {
    if (openingNow.current) return
    openingNow.current = true
    setNotice(null)
    setFailedIds([])
    try {
      const { opened, failed } = await api.openSources(workId, sourceIds)
      if (!alive.current) return
      const names = state.sources.filter(({ id }) => failed.includes(id)).map(nameOf)
      setFailedIds(failed)
      setNotice(missing.includes('openSources') && !failed.length ? { text: `예시 연결이라 자료 ${opened.length}개를 실제로 열지는 않았어요.` } : failed.length
        ? { bad: true, id: 'open-error', again: true, text: openedText(opened.length, failed.length, names) }
        : { text: openedText(opened.length, 0, []) })
    } catch {
      if (alive.current) setNotice({ bad: true, id: 'open-error', text: '자료를 열지 못했어요. 다시 시도해 주세요.' })
    } finally {
      openingNow.current = false
    }
  }

  async function analyze(previewId: string) {
    go('recap')
    setAnalysis({ running: true })
    let code: string | undefined
    let ok = false
    try {
      const result = await api.analyze(previewId)
      if ('error' in result) code = result.error.code
      else {
        await refresh()
        ok = true
      }
    } catch { /* 아래에서 실패로 안내한다. */ }
    if (alive.current) setAnalysis(ok ? null : { code })
  }

  async function renew() {
    try {
      await api.renewAccess()
      if (alive.current) ask()
    } catch {
      if (alive.current) setNotice({ bad: true, text: '접근 권한을 갱신하지 못했어요.' })
    }
  }

  function handleEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    if (asking) cancelAsk()
    else onHome()
  }

  const briefing = briefingOf(state)
  const target = resumeTargetOf(state)
  const heading = headingOf(state, target)
  const stale = isStale(state)
  const files: Files = {
    pick: () => void register(() => api.selectFiles(workId)),
    picking, error: filesError, paused: state.paused
  }
  const props: FlowProps = { state, run, open: ids => void open(ids), go, show, ask, files, running }

  function resumeNow() {
    if (target.kind === 'none') pickSources()
    else void open(target.sourceIds)
  }

  useEffect(() => {
    if (!resume) return
    onResumed()
    resumeNow()
  }, [resume])

  let status = null
  if (analysis && 'running' in analysis) {
    status = <p className="note" role="status">근거를 살펴보고 있어요.{briefing && ' 그동안 이전 요약을 볼 수 있어요.'}</p>
  } else if (analysis) {
    const { text, fix } = explain(analysis.code)
    status = <div className="note" role="alert">
      <p>{text}{briefing && ' 이전 요약은 그대로예요.'}</p>
      <div className="row">{fix === 'renew'
        ? <button className="primary" onClick={() => void renew()}>접근 권한 갱신</button>
        : <button className="primary" onClick={ask}>{fix === 'pick' ? '자료 다시 고르기' : '다시 시도'}</button>}</div>
    </div>
  } else if (stale && !(failure && flow === 'recap')) {
    status = <div className="note" role="status">
      <p>요약을 만든 뒤 작업 내용이 바뀌었어요.</p>
      <div className="row"><button onClick={ask}>다시 분석</button></div>
    </div>
  }

  return <div className="handover" ref={panel} onKeyDown={handleEscape} onFocus={event => { focused.current = event.target }}>
    <aside className="side" data-tone={tone}>
      <div className="side-top">
        <button className="back" onClick={onHome}><span aria-hidden="true">←</span>전체 작업</button>
        {pin}
      </div>
      <h1>{title}</h1>
      <p className="state">
        <button className="toggle" role="switch" aria-checked={!state.paused} aria-label="이 작업 기록"
          onClick={() => void run((api, id, now) => api.setPaused(id, !now.paused))}>
          <span className="track" aria-hidden="true" />{state.paused ? '기록 멈춤' : '기록 중'}
        </button>
        {state.updatedAt && <time dateTime={state.updatedAt} title="마지막 저장">{formatTime(state.updatedAt)}</time>}
      </p>
      <div className="side-next">
        {heading && <><b>{heading.label}</b><p>{heading.text}</p></>}
        <ResumeButton target={target} className="primary" onClick={resumeNow} />
        {target.kind === 'none' && !briefing && !analysis && !asking && state.sources.length > 0 &&
          <button className="primary main" onClick={ask}>요약 만들기</button>}
      </div>
      <EditWork api={api} run={run} state={state} title={title} />
      <DeleteWork run={run} title={title} />
    </aside>

    <div className="detail">
      <nav className="tabs" aria-label="작업 내용">
        {(Object.keys(FLOWS) as Flow[]).map(id => <button key={id} aria-current={flow === id || undefined} onClick={() => go(id)}>{FLOWS[id]}</button>)}
      </nav>
      <div className="body" ref={body}>
        {asking && <>
          <h2 tabIndex={-1}>AI에 보낼 내용을 확인하세요</h2>
          <Consent api={api} state={state} refresh={refresh} onCancel={cancelAsk} onApprove={id => void analyze(id)} />
        </>}
        {/* 탭을 옮겨도 쓰던 내용이 남도록 숨기기만 한다. */}
        <div hidden={asking}>
          {status}
          <div hidden={flow !== 'recap'}>
            {activity && failure && !running && <div className="note tidy-failed">
              <p>이번 요약을 만들지 못했어요.{briefing && ' 이전 요약을 보여 드려요.'}</p>
              <div className="row"><Retry failure={failure} status={activity} retry={retry} /></div>
            </div>}
            {state.sources.length > 0 && <Recap {...props} />}
            <Days state={state} />
            <Sources {...props} api={api} failedIds={failedIds} />
          </div>
          <div hidden={flow !== 'tasks'}><Tasks {...props} /></div>
        </div>
      </div>
      {notice && <div className={notice.bad ? 'notice error' : 'notice'}>
        <p id={notice.id} role={notice.bad ? 'alert' : 'status'}>{notice.text}</p>
        {notice.again && <button onClick={pickSources}>다시 고르기</button>}
      </div>}
    </div>
  </div>
}
