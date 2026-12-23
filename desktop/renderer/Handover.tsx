import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { WorkState } from '../shared/state'
import type { IeoonApi } from './bridge'
import Capture from './flows/Capture'
import Consent from './flows/Consent'
import FileButton, { type Files } from './flows/FileButton'
import Recap from './flows/Recap'
import Sources from './flows/Sources'
import Tasks from './flows/Tasks'
import { briefingOf, explain, formatTime, isStale, listItems } from './briefing'

export type Flow = 'recap' | 'assets' | 'tasks' | 'capture'
export interface FlowProps {
  state: WorkState
  run: (job: (api: IeoonApi, workId: string, now: WorkState) => Promise<WorkState>) => Promise<boolean>
  open: (sourceIds: string[]) => void
  go: (flow: Flow) => void
  ask: () => void
  files: Files
  running: boolean
}

const FLOWS: Record<Flow, string> = { recap: '작업 요약', assets: '자료 열기', tasks: '체크리스트', capture: '기록 설정' }
const flows = Object.keys(FLOWS) as Flow[]

interface Props {
  api: IeoonApi
  missing: string[]
  state: WorkState
  title: string
  apply: (next: WorkState, forWork: string) => void
}

// 작업마다 새로 만들어지므로(key) 열린 화면, 동의, 분석 상태가 다른 작업으로 넘어가지 않는다.
export default function Handover({ api, missing, state, title, apply }: Props) {
  const workId = state.workId!
  const [flow, setFlow] = useState<Flow | null>(null)
  const [asking, setAsking] = useState(false)
  const [analysis, setAnalysis] = useState<{ running: true } | { code?: string } | null>(null)
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null)
  const [failedIds, setFailedIds] = useState<string[]>([])
  const [filesError, setFilesError] = useState('')
  const [picking, setPicking] = useState(false)
  const pickingNow = useRef(false)
  const alive = useRef(true)
  const panel = useRef<HTMLDivElement>(null)
  const moved = useRef<Flow | 'start' | null>(null)
  const focused = useRef<Element | null>(null)
  const latest = useRef(state)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  // 화면을 옮기면 제목으로, 전체 흐름으로 돌아오면 보던 칸으로 포커스를 옮긴다.
  useEffect(() => {
    if (!moved.current) return
    panel.current?.querySelector<HTMLElement>(flow || asking ? 'h2' : `[data-flow="${moved.current}"]`)?.focus()
  }, [flow, asking])

  // 누른 버튼이 사라지는 동작(완료, 답변, 취소 등) 뒤에도 키보드 위치를 잃지 않게 한다.
  useEffect(() => {
    latest.current = state
    if (!focused.current || focused.current.isConnected) return
    focused.current = null
    if (document.activeElement === document.body) panel.current?.querySelector<HTMLElement>('h2, [data-flow]')?.focus()
  })

  const running = !!analysis && 'running' in analysis

  function go(next: Flow | null) {
    moved.current = flow ?? 'start'
    setAsking(false)
    setNotice(null)
    setFlow(next)
  }

  function ask() {
    go('recap')
    if (running) return
    setAnalysis(null)
    setAsking(true)
  }

  // 연속으로 눌러도 앞선 변경이 반영된 상태를 기준으로 차례대로 처리한다.
  const run: FlowProps['run'] = job => {
    setNotice(null)
    const result = queue.current.then(async () => {
      const next = await job(api, workId, latest.current)
      if (next.workId === workId) latest.current = next
      apply(next, workId)
      return true
    }).catch(() => {
      if (alive.current) setNotice({ bad: true, text: '바꾸지 못했어요. 다시 시도해 주세요.' })
      return false
    })
    queue.current = result
    return result
  }

  const refresh = useCallback(async () => apply(await api.getState(), workId), [api, apply, workId])

  // 연속으로 눌러도 선택창은 하나만 연다. 처음 고른 자료는 바로 목록에서 확인하게 한다.
  async function pickFiles() {
    if (pickingNow.current) return
    pickingNow.current = true
    setPicking(true)
    setFilesError('')
    try {
      const next = await api.selectFiles(workId)
      apply(next, workId)
      if (alive.current && !state.sources.length && next.sources.length) go('assets')
    } catch {
      if (alive.current) setFilesError('파일을 등록하지 못했어요. 읽을 수 있는 .md, .txt, .csv 파일인지, 자료가 20개를 넘지 않는지, 저장 공간이 충분한지 확인해 주세요.')
    } finally {
      pickingNow.current = false
      if (alive.current) setPicking(false)
    }
  }

  async function open(sourceIds: string[]) {
    setNotice(null)
    setFailedIds([])
    try {
      const { opened, failed } = await api.openSources(workId, sourceIds)
      if (!alive.current) return
      const names = state.sources.filter(({ id }) => failed.includes(id)).map(source => `‘${source.title}’`).join(', ')
      setFailedIds(failed)
      setNotice(missing.includes('openSources') && !failed.length ? { text: `예시 연결이라 자료 ${opened.length}개를 실제로 열지는 않았어요.` } : failed.length
        ? { bad: true, text: `${names || '일부 자료'}을(를) 열지 못했어요.${opened.length ? ` 나머지 ${opened.length}개는 열었어요.` : ''}` }
        : { text: `자료 ${opened.length}개를 열었어요.` })
    } catch {
      if (alive.current) setNotice({ bad: true, text: '자료를 열지 못했어요. 다시 시도해 주세요.' })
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
    if (asking) setAsking(false)
    else go(null)
  }

  const briefing = briefingOf(state)
  const [first] = listItems(state).open
  const stale = isStale(state)
  const question = briefing?.question
  const answered = question && state.answers.some(({ questionId }) => questionId === question.id)
  const previews: Record<Flow, string> = {
    recap: stale ? '자료가 바뀌었어요.' : question && !answered ? question.text
      : briefing?.summary[0]?.text ?? '아직 이 작업의 요약이 없어요.',
    assets: state.sources.map(source => source.title).join(', '),
    tasks: first?.action ?? '남은 할 일이 없어요.',
    capture: `${state.paused ? '기록 멈춤' : '기록 중'} · 허용 사이트 ${state.origins.length}곳`
  }
  const files: Files = { pick: () => void pickFiles(), picking, error: filesError, paused: state.paused }
  const props: FlowProps = { state, run, open: ids => void open(ids), go, ask, files, running }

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
  } else if (stale && !asking && flow !== 'capture') {
    status = <div className="note" role="status">
      <p>요약을 만든 뒤 자료가 바뀌었어요.</p>
      <div className="row"><button className="primary" onClick={ask}>다시 분석</button></div>
    </div>
  }

  return <>
    <p className="state">
      <span className={state.paused ? 'dot off' : 'dot'} aria-hidden="true" />
      {state.paused ? '기록 멈춤' : '기록 중'}
      {state.updatedAt && <> · 마지막 저장 <time dateTime={state.updatedAt}>{formatTime(state.updatedAt)}</time></>}
    </p>

    <div ref={panel} onFocus={event => { focused.current = event.target }}>
      {flow ? <div onKeyDown={handleEscape}>
        <nav className="flow-nav" aria-label="작업 흐름">
          <button className="back" onClick={() => go(null)}>← 전체 흐름</button>
          {flows.map(id => <button key={id} aria-current={flow === id || undefined} onClick={() => go(id)}>{FLOWS[id]}</button>)}
        </nav>
        <div className="body enter" key={asking ? 'ask' : flow}>
          <h2 tabIndex={-1}>{asking ? 'AI에 보낼 내용을 확인하세요' : FLOWS[flow]}</h2>
          {asking ? <Consent api={api} state={state} refresh={refresh} onCancel={() => setAsking(false)} onApprove={id => void analyze(id)} /> : <>
            {status}
            {flow === 'recap' && <Recap {...props} />}
            {flow === 'assets' && <Sources {...props} failedIds={failedIds} />}
            {flow === 'tasks' && <Tasks {...props} />}
            {flow === 'capture' && <Capture {...props} api={api} title={title} />}
          </>}
        </div>
      </div> : state.sources.length === 0 ? <div className="body">
        <h2 tabIndex={-1} data-flow="start">이어 갈 자료를 골라 주세요</h2>
        <p>고른 파일의 변화를 기록해 두었다가 다음에 이어서 할 일을 알려 드려요.</p>
        <div className="row">
          <FileButton {...files} primary />
          <button onClick={() => go('capture')}>기록 설정</button>
        </div>
      </div> : <>
        {status && <div className="body">{status}</div>}
        <nav className="flow-grid" aria-label="작업 흐름">
          {flows.map(id => <button key={id} className="flow-card" data-flow={id} aria-describedby={`preview-${id}`} onClick={() => go(id)}>
            <span className="flow-arrow" aria-hidden="true">↗</span>
            <span className="flow-name">{FLOWS[id]}</span>
            <span id={`preview-${id}`} className="flow-preview" aria-hidden="true">{previews[id]}</span>
          </button>)}
        </nav>
      </>}
    </div>

    {notice && <p className={notice.bad ? 'notice error' : 'notice'} role={notice.bad ? 'alert' : 'status'}>{notice.text}</p>}
    {!asking && state.sources.length > 0 && <footer className="foot">
      <div>
        {first && flow !== 'recap' && flow !== 'tasks' && <p className="next"><b>먼저 할 일</b> {first.action}</p>}
        <p className="meta">
          {state.mode === 'mock' && '예시 데이터 · '}
          {briefing && state.briefingAt ? <><time dateTime={state.briefingAt}>{formatTime(state.briefingAt)}</time>에 만든 요약</> : '아직 요약이 없어요'}
        </p>
      </div>
      {first?.sourceIds.length ? <button className="primary" onClick={() => void open(first.sourceIds)}>이어하기 · 자료 {first.sourceIds.length}개 ↗</button>
        : !briefing && !analysis && <button className="primary" onClick={ask}>요약 만들기</button>}
    </footer>}
  </>
}
