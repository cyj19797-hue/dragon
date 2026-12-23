import { useState, type FormEvent } from 'react'
import type { ActivityStatus, EraseScope } from '../../shared/state'
import type { ActivitySource } from '../progress'

interface Props {
  status: ActivityStatus
  update: (change: () => Promise<ActivityStatus>) => Promise<boolean>
  source: ActivitySource
}

const KINDS = { apps: '앱', sites: '사이트', folders: '폴더' } as const

/** 앞으로 기록하지 않을 앱, 사이트, 폴더. */
export function Exclusions({ status, update, source }: Props) {
  const [error, setError] = useState('')
  const { excluded, recentApps } = status
  const items = (Object.keys(KINDS) as (keyof typeof KINDS)[]).flatMap(kind => excluded[kind].map(item => ({ ...item, kind })))

  async function addSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const site = String(new FormData(form).get('site') ?? '').trim()
    setError('')
    if (!site) return setError('제외할 사이트 주소를 입력해 주세요.')
    if (await update(() => source.exclude('sites', site))) form.reset()
    else setError('사이트 주소를 확인해 주세요. 예: youtube.com')
  }

  return <section className="privacy">
    <h3>기록 제외</h3>
    <p>고른 앱, 사이트, 폴더는 앞으로 기록하거나 AI에 보내지 않아요. 메일, 은행, 메신저, 비밀번호 앱, 로그인 화면과 시크릿 창은 항상 빼요.</p>
    {items.length > 0 && <ul className="sites">{items.map(({ kind, id, name }) => <li key={kind + id}>
      <span className="why">{KINDS[kind]}</span> {name}
      <button className="text" aria-label={`${name} 제외 해제`} onClick={() => void update(() => source.include(kind, id))}>해제</button>
    </li>)}</ul>}
    <form className="row" onSubmit={event => void addSite(event)}>
      <input name="site" aria-label="제외할 사이트" placeholder="예: youtube.com" autoComplete="off" />
      <button>사이트 제외</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="row">
      {recentApps.length > 0 && <select aria-label="제외할 앱" value="" onChange={event => {
        const { value } = event.target
        if (value) void update(() => source.exclude('apps', value))
      }}>
        <option value="">최근 쓴 앱에서 제외</option>
        {recentApps.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>}
      <button onClick={() => void update(() => source.exclude('folders'))}>폴더 제외</button>
    </div>
    <p className="why">제외하면 7일 동안 두는 활동 기록과 작업의 앱 자료에서 해당 창 제목도 지워요. 이미 만든 작업과 요약은 남지만, 그 안의 제외한 자료는 다음 분석부터 보내지 않아요.
      {excluded.sites.length > 0 && ' 사이트를 제외한 동안에는 주소를 확인할 수 없는 브라우저 화면도 기록하지 않아요. 제외하기 전에 주소 없이 남은 창 제목은 사이트를 알 수 없으니, 걱정되면 아래에서 활동 기록을 지워 주세요.'}
      {excluded.folders.length > 0 && ' 앱이 파일 위치를 알려 주지 않으면 제외한 폴더의 파일도 창 제목이 남을 수 있어요.'}</p>
  </section>
}

const SCOPES: Record<EraseScope, { label: string; gone: string; kept: string }> = {
  activity: { label: '활동 기록', gone: '최근 7일의 앱 이름, 창 제목, 파일 위치와 확장에서 읽어 둔 웹 본문', kept: '활동 기록(앱 이름, 창 제목, 파일 위치)' },
  works: { label: '저장된 작업과 요약', gone: '보관함을 포함한 모든 작업의 이름, 자료 목록, 요약, 할 일, 날짜별 기록, 작업에 든 본문 발췌와 이미 정리한 활동 기록', kept: '작업 이름, 자료 목록, 요약, 할 일, 날짜별 기록과 보관함' },
  excerpts: { label: '본문 발췌', gone: 'PDF와 웹페이지에서 읽어 둔 글', kept: 'PDF와 웹페이지에서 읽어 둔 글' }
}

/** 무엇이 지워지고 남는지 보여 준 뒤 고른 것만 지운다. */
export function Erase({ status, update, source }: Props) {
  const [scopes, setScopes] = useState<EraseScope[]>([])
  const [confirming, setConfirming] = useState(false)
  const { activity, works, excerpts } = status.stored
  const amount: Record<EraseScope, string> = { activity: `${activity}건`, works: `${works}개`, excerpts: `${excerpts}개` }
  const all = Object.keys(SCOPES) as EraseScope[]
  // 작업을 지우면 그 작업에 든 발췌도 함께 없어진다.
  const covered = scopes.includes('works') && scopes.includes('activity')
  const kept = all.filter(scope => !scopes.includes(scope) && !(scope === 'excerpts' && covered))

  return <section className="privacy">
    <h3>저장된 정보 지우기</h3>
    {all.map(scope => <label key={scope} className="check">
      <input type="checkbox" checked={scopes.includes(scope)} onChange={({ target }) => {
        setConfirming(false)
        setScopes(target.checked ? [...scopes, scope] : scopes.filter(item => item !== scope))
      }} />
      <span>{SCOPES[scope].label} <span className="why">{amount[scope]}</span></span>
    </label>)}
    {scopes.length > 0 && <div className="plan" role="status">
      <p><b>지워져요</b></p>
      <ul>{all.filter(scope => scopes.includes(scope)).map(scope => <li key={scope}>{SCOPES[scope].gone}</li>)}</ul>
      <p><b>남아요</b></p>
      <ul>
        <li>내 PC의 원본 파일과 기록 설정(동의, 제외 목록)</li>
        {kept.map(scope => <li key={scope}>{scope === 'activity' && scopes.includes('works') ? '아직 정리하지 않은 활동 기록'
          : scope === 'excerpts' && scopes.includes('works') ? '아직 정리하지 않은 활동의 웹 본문'
            : scope === 'excerpts' && scopes.includes('activity') ? '작업에 든 PDF와 웹 본문 발췌' : SCOPES[scope].kept}</li>)}
        {!scopes.includes('works') && <li>이미 만든 요약 문장과 직접 등록한 파일의 발췌는 작업에 남아요.</li>}
        {scopes.includes('works') && !scopes.includes('activity') && <li>아직 정리하지 않은 활동은 다음 정리 때 새 작업이 될 수 있어요.</li>}
        <li>이미 AI 서버로 보낸 내용은 여기서 지울 수 없어요.</li>
      </ul>
    </div>}
    <div className="row">{confirming ? <>
      <button className="danger" onClick={async () => {
        if (!await update(() => source.erase(scopes))) return
        setConfirming(false)
        setScopes([])
      }}>되돌릴 수 없어요. 지우기</button>
      <button onClick={() => setConfirming(false)}>취소</button>
    </> : <button disabled={!scopes.length} onClick={() => setConfirming(true)}>고른 정보 지우기</button>}</div>
  </section>
}
