import { useEffect, useRef, useState } from 'react'
import { categories, groupArchive, type ArchiveItem, type Category } from '../shared/archive'
import type { WorkState } from '../shared/state'
import type { IeoonApi } from './bridge'
import ArchiveBox, { folderName } from './ArchiveBox'

interface Props {
  api: IeoonApi
  state: WorkState
  onState: (next: WorkState) => void
  onHome: () => void
}

const VIEWS = { category: '카테고리별', date: '월별' } as const
const MONTHS_PER_BOX = 6

export default function Archive({ api, state, onState, onHome }: Props) {
  const [items, setItems] = useState<ArchiveItem[] | null>(null)
  const [by, setBy] = useState<keyof typeof VIEWS>('category')
  const [page, setPage] = useState(0)
  const [opened, setOpened] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [error, setError] = useState('')
  const back = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    let current = true
    api.getArchive().then(result => {
      if (current) setItems(result)
    }, () => {
      if (current) setError('보관함을 불러오지 못했어요. 다시 열어 주세요.')
    })
    return () => { current = false }
  }, [api, state])

  const monthly = by === 'date'
  const groups = groupArchive(items ?? [], by)
  const lastPage = monthly ? Math.max(0, Math.ceil(groups.length / MONTHS_PER_BOX) - 1) : 0
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * MONTHS_PER_BOX
  // 카테고리 탭의 위치와 색은 아직 기록이 없어도 그대로 둔다.
  const folders = monthly ? groups.slice(start, start + MONTHS_PER_BOX)
    : [...categories, ...(groups.some(group => !group.key) ? [''] : [])].map(key =>
      groups.find(group => group.key === key) ?? { key, items: [] })
  const selected = opened === null ? null : groups.find(group => group.key === opened) ?? { key: opened, items: [] }

  function goBack() {
    if (!selected) return onHome()
    setConfirming(null)
    setOpened(null)
    back.current?.focus()
  }

  async function act(job: Promise<WorkState>) {
    setError('')
    setConfirming(null)
    try {
      onState(await job)
    } catch {
      setError('바꾸지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.')
    }
  }

  return <div className="archive" onKeyDown={event => {
    if (event.key === 'Escape') {
      if (confirming) setConfirming(null)
      else goBack()
    }
  }}>
    <div className="archive-head">
      <button className="back" autoFocus ref={back} onClick={goBack}>{selected ? '← 보관함' : '← 전체 작업'}</button>
      <h1>{selected ? folderName(selected.key, monthly) : '보관함'}</h1>
      <nav className="tabs" aria-label="보관함 보기">
        {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map(id =>
          <button key={id} aria-current={by === id || undefined} onClick={() => {
            setBy(id)
            setOpened(null)
            setPage(0)
            setConfirming(null)
          }}>{VIEWS[id]}</button>)}
      </nav>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {items && !selected && <div className="archive-shelf">
      <ArchiveBox groups={folders} monthly={monthly} total={items.length} onOpen={key => {
        setOpened(key)
        back.current?.focus()
      }} />
      <div className="archive-caption">
        {lastPage > 0 && <button aria-label="최근 월 보기" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>←</button>}
        <p>{!items.length ? '완료한 할 일과 보관한 작업이 여기에 모여요.'
          : lastPage ? `${currentPage + 1} / ${lastPage + 1} 상자` : '파일철에 마우스를 올리면 이름이 보여요.'}</p>
        {lastPage > 0 && <button aria-label="이전 월 보기" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>→</button>}
      </div>
    </div>}
    {selected && <section data-group={selected.key}>
      {!selected.items.length && <p className="why">이 파일철에는 아직 보관한 내용이 없어요.</p>}
      <ul>{selected.items.map(item => <li key={item.id}>
        <div>
          <p><span className="kind">{item.kind === 'work' ? '작업' : '할 일'}</span><b>{item.text}</b></p>
          {item.kind === 'task' ? <p className="why">{item.workTitle}</p> : item.summary && <p className="why">{item.summary}</p>}
          {item.at && <p className="why">{new Date(item.at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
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
    </section>}
  </div>
}
