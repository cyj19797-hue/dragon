import { useEffect, useState, type FormEvent } from 'react'
import type { EditPlan, WorkState } from '../../shared/state'
import type { IeoonApi } from '../bridge'
import type { FlowProps } from '../Handover'

/** Main이 준 안내만 남긴다. Electron은 앞에 호출 이름을 붙인다. */
export const reasonOf = (error: unknown) =>
  error instanceof Error && /[가-힣]/.test(error.message) ? error.message.replace(/^.*?Error: /, '') : '바꾸지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.'

const names = (titles: string[]) => titles.map(title => `‘${title}’`).join(', ')

/** 실행하기 전에 무엇이 남고 무엇이 없어지는지 보여 준다. */
export function PlanView({ plan }: { plan: EditPlan }) {
  const { kind, target, source, sources, tasks, duplicates, dropped, droppedTopics, paused } = plan
  return <div className="plan" role="status">
    <p>{kind === 'merge' ? <>‘{source.title}’ 작업이 없어지고 <b>‘{target.title}’</b> 작업에 모여요.</> : <>고른 자료가 <b>‘{target.title}’</b> 작업으로 옮겨져요.</>}</p>
    <ul>
      <li>{target.title}: 자료 {sources}개 · 남은 할 일 {tasks}개</li>
      {duplicates.length > 0 && <li>양쪽에 있던 자료는 하나로 정리해요: {names(duplicates)}</li>}
      {dropped.length > 0 && <li className="error">자료는 20개까지 저장할 수 있어 목록에서 빠져요(원본은 그대로): {names(dropped)}</li>}
      {droppedTopics.length > 0 && <li className="error">세부 주제는 12개까지 저장할 수 있어 사용 시간이 빠져요: {names(droppedTopics)}</li>}
      {paused && <li>이 작업의 기록은 멈춘 상태예요.</li>}
      <li>요약은 갱신이 필요한 상태로 표시돼요.</li>
    </ul>
  </div>
}

type Props = Pick<FlowProps, 'run'> & { api: IeoonApi; state: WorkState; title: string }

export default function EditWork({ api, run, state, title }: Props) {
  const [mode, setMode] = useState<'rename' | 'merge' | null>(null)
  const [other, setOther] = useState('')
  const [keepOther, setKeepOther] = useState(false)
  const [plan, setPlan] = useState<EditPlan | null>(null)
  const [error, setError] = useState('')
  const workId = state.workId!
  const others = state.works.filter(({ id }) => id !== workId)
  const chosen = others.find(({ id }) => id === other)

  // 고른 작업이나 내용이 바뀔 때마다 결과를 다시 계산한다.
  useEffect(() => {
    setPlan(null)
    setError('')
    if (mode !== 'merge' || !chosen) return
    let current = true
    api.planMerge(keepOther ? chosen.id : workId, keepOther ? workId : chosen.id)
      .then(next => { if (current) setPlan(next) }, problem => { if (current) setError(reasonOf(problem)) })
    return () => { current = false }
  }, [api, mode, chosen?.id, chosen?.title, keepOther, workId, title, state.revision, state.tasksRevision, state.paused])

  function close() {
    setMode(null)
    setOther('')
    setKeepOther(false)
    setError('')
  }

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = String(new FormData(event.currentTarget).get('name') ?? '').trim()
    if (!next) return setError('작업 이름을 입력해 주세요.')
    if (await run((api, id) => api.renameWork(id, next))) close()
  }

  async function merge() {
    if (!plan) return
    const { planId } = plan
    setPlan(null)
    if (await run(api => api.applyEdit(planId))) close()
    else setError('합치지 못했어요. 작업을 다시 골라 확인해 주세요.')
  }

  return <div className="delete arrange">
    {mode === 'rename' ? <form onSubmit={event => void rename(event)}>
      <label htmlFor="rename-work">작업 이름</label>
      <input id="rename-work" name="name" defaultValue={title} maxLength={80} autoComplete="off" autoFocus aria-invalid={!!error} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="primary">저장</button><button type="button" onClick={close}>취소</button></div>
    </form> : mode === 'merge' ? <div>
      <label htmlFor="merge-work">합칠 작업</label>
      <select id="merge-work" value={other} autoFocus onChange={event => setOther(event.target.value)}>
        <option value="">작업 고르기</option>
        {others.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
      </select>
      {chosen && <>
        <label htmlFor="merge-keep">남길 작업</label>
        <select id="merge-keep" value={keepOther ? 'other' : 'this'} onChange={event => setKeepOther(event.target.value === 'other')}>
          <option value="this">{title}</option>
          <option value="other">{chosen.title}</option>
        </select>
      </>}
      {plan && <PlanView plan={plan} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="primary" disabled={!plan} onClick={() => void merge()}>합치기</button><button onClick={close}>취소</button></div>
    </div> : <div className="row">
      <button onClick={() => setMode('rename')}>이름 변경</button>
      {others.length > 0 && <button onClick={() => setMode('merge')}>다른 작업과 합치기</button>}
    </div>}
  </div>
}
