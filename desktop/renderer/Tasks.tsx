import { useState, type FormEvent } from 'react'
import type { TaskPatch, WorkState } from '../shared/state'
import { listTasks, type TaskItem } from '../shared/tasks'

interface Props {
  state: WorkState
  disabled: boolean
  error: string
  /** 저장에 성공하면 true를 반환한다. */
  onUpdate: (key: string, patch: TaskPatch) => Promise<boolean>
  onResume: (sourceIds: string[]) => void
}

export function Tasks({ state, disabled, error, onUpdate, onResume }: Props) {
  const [editing, setEditing] = useState<string | null>(null)
  const items = listTasks(state)
  const shown = items.filter(({ status }) => status !== 'dismissed')
  const dismissed = items.filter(({ status }) => status === 'dismissed')
  const first = shown.find(({ status }) => status === 'open')
  if (!items.length) return null

  async function handleEdit(event: FormEvent<HTMLFormElement>, key: string) {
    event.preventDefault()
    const action = String(new FormData(event.currentTarget).get('action') ?? '').trim()
    if (action && await onUpdate(key, { action })) setEditing(null)
  }

  function row(item: TaskItem) {
    const { key, action, status, reason, sourceIds } = item
    if (editing === key) {
      return <form className="task" onSubmit={event => void handleEdit(event, key)}>
        <input name="action" aria-label="할 일 문구" defaultValue={action} maxLength={200} required autoFocus/>
        <button type="submit" disabled={disabled}>저장</button>
        <button type="button" onClick={() => setEditing(null)}>취소</button>
      </form>
    }
    return <div className="task">
      <label>
        <input type="checkbox" checked={status === 'done'} disabled={disabled}
          onChange={event => void onUpdate(key, { status: event.target.checked ? 'done' : 'open' })}/>
        <span>
          {item === first && <b>먼저 할 일 · </b>}
          {status === 'done' ? <s>{action}</s> : action}
          {item === first && reason && <small>{reason}</small>}
        </span>
      </label>
      {status === 'open' && sourceIds.length > 0 &&
        <button type="button" disabled={disabled} onClick={() => onResume(sourceIds)}>이어하기</button>}
      <button type="button" disabled={disabled} aria-label={`${action} 수정`} onClick={() => setEditing(key)}>수정</button>
      <button type="button" disabled={disabled} aria-label={`${action} 삭제`}
        onClick={() => void onUpdate(key, { status: 'dismissed' })}>삭제</button>
    </div>
  }

  return <div className="tasks">
    <h2>할 일</h2>
    {shown.length > 0 && !first && <p>남은 할 일이 없어요.</p>}
    <ul>{shown.map(item => <li key={item.key}>{row(item)}</li>)}</ul>
    {dismissed.length > 0 && <details>
      <summary>삭제한 할 일 {dismissed.length}개</summary>
      <ul>{dismissed.map(({ key, action }) => <li className="task" key={key}>
        <span>{action}</span>
        <button type="button" disabled={disabled} aria-label={`${action} 되돌리기`}
          onClick={() => void onUpdate(key, { status: 'open' })}>되돌리기</button>
      </li>)}</ul>
    </details>}
    {error && <p id="task-error" role="alert">{error}</p>}
  </div>
}
