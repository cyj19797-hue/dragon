import { useEffect, useState } from 'react'
import type { WorkState } from '../../shared/state'
import type { IeoonApi, Payload } from '../bridge'
import { Kind } from './Evidence'

interface Props {
  api: IeoonApi
  state: WorkState
  onCancel: () => void
  onApprove: (previewId: string) => void
}

const STATUS = { open: '남음', done: '완료', dismissed: '삭제함' }

export default function Consent({ api, state, onCancel, onApprove }: Props) {
  const workId = state.workId!
  const [excluded, setExcluded] = useState<string[]>([])
  const [ready, setReady] = useState<{ key: string; previewId?: string; payload?: Payload } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const picked = state.sources.map(({ id }) => id).filter(id => !excluded.includes(id))
  // 고른 자료나 기록이 바뀌면 이전 미리보기로는 보낼 수 없다.
  const key = JSON.stringify([workId, state.revision, state.tasksRevision, picked, attempt])

  useEffect(() => {
    const [id, , , sourceIds] = JSON.parse(key) as [string, number, number, string[], number]
    if (!sourceIds.length) return
    let current = true
    api.preview(id, sourceIds).then(
      result => { if (current) setReady({ key, ...result }) },
      () => { if (current) setReady({ key }) }
    )
    return () => { current = false }
  }, [api, key])

  const preview = ready?.key === key ? ready : null
  const { payload, previewId } = preview ?? {}
  const names = new Map(state.sources.map(({ id, title }) => [id, title]))
  return <>
    <p>동의하면 아래 내용만 AI 서버로 보내요. 파일 원본, 경로, 웹 주소는 보내지 않아요.</p>
    <fieldset>
      <legend>보낼 자료</legend>
      {state.sources.map(({ id, kind, title, evidence }) => <label key={id} className="check">
        <input type="checkbox" checked={!excluded.includes(id)}
          onChange={({ target }) => setExcluded(ids => target.checked ? ids.filter(item => item !== id) : [...ids, id])} />
        <span><Kind kind={kind} /><b>{title}</b>
          <span className="why">{payload?.sources.find(source => source.id === id)?.evidence ?? evidence}</span></span>
      </label>)}
    </fieldset>
    {payload && <div className="sending">
      <h3>함께 보내는 내용</h3>
      <dl>
        <dt>작업명</dt><dd>{payload.title}</dd>
        {payload.tasks.length > 0 && <><dt>할 일</dt><dd><ul>{payload.tasks.map(task =>
          <li key={task.key}>{task.action} ({STATUS[task.status]})</li>)}</ul></dd></>}
        {payload.answers.length > 0 && <><dt>고른 답</dt><dd>{payload.answers.map(({ sourceId }) => names.get(sourceId) ?? sourceId).join(', ')}</dd></>}
      </dl>
    </div>}
    <p className="why" role="status">{!picked.length ? '자료를 하나 이상 골라 주세요.' : !preview ? '보낼 내용을 준비하고 있어요.' : ''}</p>
    {preview && !previewId && <p className="error" role="alert">보낼 내용을 준비하지 못했어요. <button className="text" onClick={() => setAttempt(attempt + 1)}>다시 시도</button></p>}
    <div className="row">
      <button className="primary" disabled={!previewId || !picked.length} onClick={() => { if (previewId) onApprove(previewId) }}>동의하고 분석</button>
      <button onClick={onCancel}>보내지 않기</button>
    </div>
  </>
}
