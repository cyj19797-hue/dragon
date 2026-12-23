import { useEffect, useState, type FormEvent } from 'react'
import type { IeoonApi } from '../bridge'
import type { FlowProps } from '../Handover'
import Activity from './Activity'
import { toOrigin } from '../briefing'

export default function Capture({ state, run, go, api, title, missing }: FlowProps & { api: IeoonApi; title: string; missing: string[] }) {
  // 앱에서 예시로 대신하면 기록은 계속되는데 멈추거나 지운 것처럼 보인다. Main에 생길 때까지 막는다.
  const blocked = (name: keyof IeoonApi) => !!window.ieoon && missing.includes(name)
  const [siteError, setSiteError] = useState('')
  const [pair, setPair] = useState<{ code: string; expiresAt: string } | 'failed' | null>(null)
  const [expired, setExpired] = useState(false)
  const [confirming, setConfirming] = useState<boolean | null>(null)

  useEffect(() => {
    if (!pair || pair === 'failed') return
    const timer = setTimeout(() => setExpired(true), Math.max(0, Date.parse(pair.expiresAt) - Date.now()))
    return () => clearTimeout(timer)
  }, [pair])

  async function addSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const origin = toOrigin(String(new FormData(form).get('site') ?? ''))
    if (!origin) return setSiteError('https로 시작하는 사이트 주소를 입력해 주세요.')
    setSiteError('')
    if (state.origins.includes(origin) || await run((api, id, now) => api.setOrigins(id, [...now.origins, origin]))) form.reset()
  }

  async function requestCode() {
    try {
      const next = await api.getPairCode()
      setExpired(false)
      setPair(next)
    } catch {
      setPair('failed')
    }
  }

  return <>
    <Activity />
    <div className="setting">
      <div><h3>이 작업의 기록</h3><p>{state.paused ? '멈춰 있어요. 다시 켤 때까지 아무것도 기록하지 않아요.' : '이 작업에 넣은 파일과 허용한 사이트를 기록해요.'}{blocked('setPaused') && ' 일시정지는 아직 준비 중이에요.'}</p></div>
      <button disabled={blocked('setPaused')} onClick={() => void run((api, id) => api.setPaused(id, !state.paused))}>{state.paused ? '기록 재개' : '일시정지'}</button>
    </div>
    <div className="setting">
      <div><h3>파일</h3><p>{state.sources.filter(({ kind }) => kind === 'file').map(source => source.title).join(', ') || '고른 파일이 없어요.'}</p></div>
      <button onClick={() => go('assets')}>자료 관리</button>
    </div>
    <div className="setting stack">
      <h3>허용 사이트</h3>
      {state.origins.length > 0 ? <ul className="sites">{state.origins.map(origin => <li key={origin}>
        {origin.replace('https://', '')}
        <button className="text" aria-label={`${origin} 허용 취소`}
          onClick={() => void run((api, id, now) => api.setOrigins(id, now.origins.filter(item => item !== origin)))}>허용 취소</button>
      </li>)}</ul> : <p>아직 허용한 사이트가 없어요.</p>}
      <form className="edit" onSubmit={event => void addSite(event)} noValidate>
        <input name="site" autoComplete="off" placeholder="예: example.org" aria-label="허용할 사이트 주소"
          aria-invalid={!!siteError} aria-describedby={siteError ? 'site-error' : undefined} />
        <button>추가</button>
      </form>
      {siteError && <p id="site-error" className="error" role="alert">{siteError}</p>}
    </div>
    <div className="setting">
      <div>
        <h3>Chrome 확장 연결</h3>
        <div role="status">
          {pair === 'failed' ? <p className="error">코드를 만들지 못했어요. 다시 시도해 주세요.</p>
            : !pair ? <p>확장 팝업에 입력할 코드를 만들어요.</p>
            : expired ? <p>코드가 만료됐어요. 새 코드를 받아 주세요.</p>
            : <><p className="code">{pair.code}</p>
              <p>{new Date(pair.expiresAt).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}까지 한 번만 쓸 수 있어요.</p></>}
        </div>
      </div>
      <button onClick={() => void requestCode()}>{pair ? '새 코드 받기' : '연결 코드 받기'}</button>
    </div>
    <div className="setting">
      {confirming ? <div>
        <p>‘{title}’의 기록, 요약, 할 일을 지울까요? 원본 파일은 그대로 남아요.</p>
        <div className="row">
          <button className="danger" onClick={() => void run((api, id) => api.deleteWork(id))}>지우기</button>
          <button autoFocus onClick={() => setConfirming(false)}>취소</button>
        </div>
      </div> : <>
        <div><h3>작업 삭제</h3><p>{blocked('deleteWork') ? '작업 삭제는 아직 준비 중이에요.' : '이 작업의 기록과 요약을 지워요.'}</p></div>
        <button disabled={blocked('deleteWork')} autoFocus={confirming === false} onClick={() => setConfirming(true)}>작업 삭제</button>
      </>}
    </div>
  </>
}
