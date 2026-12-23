import { useEffect, useState } from 'react'
import type { WorkState } from '../../shared/state'
import type { IeoonApi, Payload } from '../bridge'
import { SourceName } from './Evidence'

interface Props {
  api: IeoonApi
  state: WorkState
  refresh: () => Promise<void>
  onCancel: () => void
  onApprove: (previewId: string) => void
}

const STATUS = { open: '남음', done: '완료', dismissed: '삭제함' }

export default function Consent({ api, state, refresh, onCancel, onApprove }: Props) {
  const workId = state.workId!
  const [excluded, setExcluded] = useState<string[]>([])
  const [ready, setReady] = useState<{ key: string; previewId?: string; payload?: Payload } | null>(null)
  const [attempt, setAttempt] = useState(0)
  // 기록에서 제외한 자료는 보내지 않는다.
  const sources = state.sources.filter(source => !source.excluded)
  const skipped = state.sources.length - sources.length
  const picked = sources.map(({ id }) => id).filter(id => !excluded.includes(id))
  // 고른 자료나 기록이 바뀌면 이전 미리보기로는 보낼 수 없다.
  const key = JSON.stringify([workId, state.revision, state.tasksRevision, picked, attempt])

  useEffect(() => {
    const [id, revision, tasksRevision, sourceIds] = JSON.parse(key) as [string, number, number, string[], number]
    if (!sourceIds.length) return
    let current = true
    async function prepare() {
      const result = await api.preview(id, sourceIds)
      if (!current) return
      const { payload } = result
      const sent = payload.sources.map(source => source.id)
      if (payload.workId === id && payload.revision === revision && payload.tasksRevision === tasksRevision &&
        sent.length === sourceIds.length && sent.every(item => sourceIds.includes(item))) setReady({ key, ...result })
      else {
        // 그사이 기록이 바뀌었다. 최신 상태를 받으면 key가 바뀌어 미리보기를 다시 만든다.
        await refresh()
        if (current) setReady({ key })
      }
    }
    prepare().catch(() => { if (current) setReady({ key }) })
    return () => { current = false }
  }, [api, key, refresh])

  const preview = ready?.key === key ? ready : null
  const { payload, previewId } = preview ?? {}
  // 보낼 자료의 이름과 내용은 화면 상태가 아니라 실제로 전송할 payload에서 읽는다.
  const sending = new Map(payload?.sources.map(source => [source.id, source]))
  return <>
    <p>동의하면 아래 내용만 AI 서버로 보내요. 파일 원본, 경로, 웹 주소는 보내지 않아요.</p>
    <fieldset>
      <legend>보낼 자료</legend>
      {sources.map(source => ({ ...source, ...sending.get(source.id) })).map(({ id, kind, ext, title, evidence }) => <label key={id} className="check">
        <input type="checkbox" checked={!excluded.includes(id)}
          onChange={({ target }) => setExcluded(ids => target.checked ? ids.filter(item => item !== id) : [...ids, id])} />
        <span><SourceName source={{ kind, ext }}><b>{title}</b></SourceName>
          <span className="why">{evidence || '내용이 비어 있어요.'}</span></span>
      </label>)}
    </fieldset>
    {skipped > 0 && <p className="why">기록에서 제외한 자료 {skipped}개는 보내지 않아요.</p>}
    {payload && <div className="sending">
      <h3>함께 보내는 내용</h3>
      <dl>
        <dt>작업명</dt><dd>{payload.title}</dd>
        {payload.recent && <><dt>최근 자료 순서</dt><dd>{payload.recent.map(({ sourceId, line }) =>
          sending.get(sourceId)?.evidence.split('\n')[line - 1]).join(' → ')}</dd></>}
        {payload.tasks.length > 0 && <><dt>할 일</dt><dd><ul>{payload.tasks.map(task =>
          <li key={task.key}>{task.action} ({STATUS[task.status]})</li>)}</ul></dd></>}
        {payload.answers.length > 0 && <><dt>고른 답</dt><dd>{payload.answers.map(({ sourceId }) => sending.get(sourceId)?.title ?? sourceId).join(', ')}</dd></>}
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
