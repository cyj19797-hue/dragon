import { useCallback, useEffect, useState } from 'react'
import { categories, groupArchive, type ArchiveItem, type Category } from '../shared/archive'
import type { WorkState } from '../shared/state'
import type { IeoonApi } from './bridge'

interface Props {
  api: IeoonApi
  state: WorkState
  onState: (next: WorkState) => void
  onHome: () => void
}

const VIEWS = { date: '날짜별', category: '카테고리별' } as const
const dayName = (key: string) => {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
}

/** 완료해서 보관한 작업과 완료한 할 일을 날짜나 카테고리로 모아 본다. */
export default function Archive({ api, state, onState, onHome }: Props) {
  const [items, setItems] = useState<ArchiveItem[] | null>(null)
  const [by, setBy] = useState<keyof typeof VIEWS>('date')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(() => api.getArchive().then(setItems, () => setError('보관함을 불러오지 못했어요. 다시 열어 주세요.')), [api])
  useEffect(() => { void load() }, [load, state])

  async function act(job: Promise<WorkState>) {
    setError('')
    setConfirming(null)
    try {
      onState(await job)
    } catch {
      setError('바꾸지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.')
    }
  }

  return <div className="archive" onKeyDown={event => { if (event.key === 'Escape') onHome() }}>
    <div className="archive-head">
      <button className="back" autoFocus onClick={onHome}>← 전체 작업</button>
      <h1>보관함</h1>
      <nav className="tabs" aria-label="보관함 보기">
        {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map(id =>
          <button key={id} aria-current={by === id || undefined} onClick={() => setBy(id)}>{VIEWS[id]}</button>)}
      </nav>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {items?.length === 0 && <p>아직 보관한 내용이 없어요. 체크리스트에서 할 일을 완료하거나 작업을 ‘완료하고 보관’하면 여기에 모여요.</p>}
    {groupArchive(items ?? [], by).map(({ key, items }) => <section key={key} data-group={key}>
      <h3>{by === 'date' ? key ? dayName(key) : '날짜 모름' : key || '미분류'}</h3>
      <ul>{items.map(item => <li key={item.id}>
        <div>
          <p><span className="kind">{item.kind === 'work' ? '작업' : '할 일'}</span><b>{item.text}</b></p>
          {item.kind === 'task' ? <p className="why">{item.workTitle}</p> : item.summary && <p className="why">{item.summary}</p>}
          <p className="why">{item.at && (by === 'date' ? new Date(item.at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
            : new Date(item.at).toLocaleDateString('ko-KR'))}</p>
        </div>
        {confirming === item.id ? <div className="row">
          <span>요약과 완료 기록까지 지울까요?</span>
          <button className="danger" onClick={() => void act(api.deleteWork(item.workId))}>지우기</button>
          <button autoFocus onClick={() => setConfirming(null)}>취소</button>
        </div> : <div className="row">
          <select value={item.category ?? ''} aria-label={`${item.workTitle} 카테고리`}
            onChange={event => void act(api.setCategory(item.workId, (event.target.value || null) as Category | null))}>
            <option value="">미분류</option>
            {categories.map(name => <option key={name}>{name}</option>)}
          </select>
          {item.kind === 'work' && <>
            <button onClick={() => void act(api.restoreWork(item.workId))}>되돌리기</button>
            <button onClick={() => setConfirming(item.id)}>삭제</button>
          </>}
        </div>}
      </li>)}</ul>
    </section>)}
  </div>
}
