import { useRef, useState, type FormEvent } from 'react'
import type { FlowProps } from '../Handover'
import type { TaskPatch } from '../../shared/state'
import type { TaskItem } from '../../shared/tasks'
import { listItems } from '../briefing'
import { linkedOf } from '../resume'
import Evidence from './Evidence'

export default function Tasks({ state, run, open, go }: FlowProps) {
  const [editing, setEditing] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const { open: items, done, dismissed } = listItems(state)
  const update = (key: string, patch: TaskPatch) => run((api, id) => api.updateTask(id, key, patch), 'task-error')
  const setStatus = (key: string, status: TaskItem['status']) => update(key, { status })

  // 수정을 마치면 누르던 '수정' 버튼으로 돌아간다.
  function closeEdit(key: string) {
    setEditing(null)
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-edit="${CSS.escape(key)}"]`)?.focus())
  }

  async function save(event: FormEvent<HTMLFormElement>, item: TaskItem) {
    event.preventDefault()
    const action = String(new FormData(event.currentTarget).get('action') ?? '').trim()
    if (!action) return
    if (action === item.action || await update(item.key, { action })) closeEdit(item.key)
  }

  const row = (item: TaskItem, index: number) => {
    const { sourceIds } = linkedOf(state.sources, item.sourceIds)
    return <li key={item.key} className={index ? 'task' : 'task lead'}>
    <input type="checkbox" checked={false} onChange={() => void setStatus(item.key, 'done')} aria-label={`${item.action} 완료`} />
    <div>
      {editing === item.key
        ? <form className="edit" onSubmit={event => void save(event, item)}
            onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeEdit(item.key) } }}>
            <input name="action" defaultValue={item.action} maxLength={200} required autoFocus aria-label="할 일 수정" />
            <button className="primary">저장</button>
            <button type="button" onClick={() => closeEdit(item.key)}>취소</button>
          </form>
        : <p className={index ? undefined : 'first'}>{item.action}</p>}
      {item.reason && <p className="why">{item.reason}</p>}
      <Evidence ids={item.sourceIds} sources={state.sources} />
      <div className="ops">
        {sourceIds.length > 0 && <button onClick={() => open(sourceIds)} title="이 할 일의 근거 자료를 열어요">이어하기</button>}
        <button data-edit={item.key} onClick={() => setEditing(item.key)} aria-label={`${item.action} 수정`}>수정</button>
        <button onClick={() => void setStatus(item.key, 'dismissed')} aria-label={`${item.action} 삭제`}>삭제</button>
      </div>
    </div>
    </li>
  }

  return <div ref={list} className="tasks">
    {items.length > 0 ? <>
      <h3>먼저 할 일</h3>
      <ul>{row(items[0], 0)}</ul>
      {items.length > 1 && <><h3 className="gap">남은 할 일</h3><ul>{items.slice(1).map((item, index) => row(item, index + 1))}</ul></>}
    </> : state.briefing?.question ? <>
      <p>이어 갈 자료를 고르면 할 일을 정리해 드려요.</p>
      <div className="row"><button onClick={() => go('recap')}>자료 고르기</button></div>
    </> : <p>{done.length + dismissed.length ? '남은 할 일이 없어요.' : '지금은 제안할 일이 없어요.'}</p>}
    {done.length > 0 && <>
      <h3 className="gap">완료한 일</h3>
      <ul>{done.map(({ key, action }) => <li key={key} className="closed">
        <label><input type="checkbox" checked onChange={() => void setStatus(key, 'open')} /><s>{action}</s></label>
        <button className="text" onClick={() => void setStatus(key, 'dismissed')} aria-label={`${action} 삭제`}>삭제</button>
      </li>)}</ul>
    </>}
    {dismissed.length > 0 && <>
      <h3 className="gap">삭제한 일</h3>
      <ul>{dismissed.map(({ key, action }) => <li key={key} className="closed">
        <span><s>{action}</s></span>
        <button className="text" onClick={() => void setStatus(key, 'open')} aria-label={`${action} 되돌리기`}>되돌리기</button>
      </li>)}</ul>
    </>}
  </div>
}
