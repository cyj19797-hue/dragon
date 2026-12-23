import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type { FileSuggestion } from '../../shared/state'
import type { IeoonApi } from '../bridge'

function daysAgo(iso: string) {
  const start = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((start(new Date()) - start(new Date(iso))) / 86400000)
  return days <= 0 ? '오늘' : days === 1 ? '어제' : `${days}일 전`
}

function reason({ useCount, lastUsedAt, modifiedAt }: FileSuggestion) {
  const opened = lastUsedAt !== null && lastUsedAt >= modifiedAt
  const last = `${daysAgo(opened ? lastUsedAt : modifiedAt)} ${opened ? '마지막으로 열었어요' : '수정했어요'}`
  return useCount > 0 ? `${useCount}번 열었고 ${last}` : last
}

interface Props {
  api: IeoonApi
  workId: string
  /** 아직 자료가 없는 작업이면 바로 추천한다. */
  auto: boolean
  disabled: boolean
  onAdd: (ids: string[]) => void
}

export default function Suggestions({ api, workId, auto, disabled, onAdd }: Props) {
  const [files, setFiles] = useState<FileSuggestion[] | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'failed'>(auto ? 'loading' : 'idle')

  const load = useCallback(() => api.suggestFiles(workId).then(
    result => () => { setFiles(result); setStatus('idle') },
    () => () => setStatus('failed')
  ), [api, workId])

  useEffect(() => {
    if (!auto) return
    let active = true
    void load().then(apply => { if (active) apply() })
    return () => { active = false }
  }, [auto, load])

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const ids = new FormData(event.currentTarget).getAll('file').map(String)
    if (ids.length) onAdd(ids)
  }

  if (status === 'loading') return <p>자주 쓴 파일을 찾는 중이에요.</p>
  if (files?.length) {
    return <form className="suggestions" onSubmit={handleSubmit}>
      <fieldset disabled={disabled}>
        <legend>최근에 자주 쓴 파일이에요. 이 작업의 자료만 골라 주세요.</legend>
        {files.map(file => <label key={file.id}>
          <input type="checkbox" name="file" value={file.id}/>
          <span>{file.name}<small>{file.folder} 폴더 · {reason(file)}</small></span>
        </label>)}
        <button className="primary" type="submit">고른 파일 등록</button>
      </fieldset>
    </form>
  }
  return <>
    {files && <p>추천할 파일이 없어요. ‘파일 추가’으로 직접 골라 주세요.</p>}
    {status === 'failed' && <p className="error">자주 쓴 파일을 찾지 못했어요. ‘파일 추가’으로 직접 골라 주세요.</p>}
    <button type="button" className="quiet" disabled={disabled} onClick={() => {
      setStatus('loading')
      void load().then(apply => apply())
    }}>자주 쓴 파일 추천</button>
  </>
}
