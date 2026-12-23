import { useEffect, useState } from 'react'
import type { ActivityStatus } from '../../shared/state'
import { formatTime } from '../briefing'
import { Erase, Exclusions } from './Privacy'

type Action = Parameters<NonNullable<typeof window.ieoon>['setActivity']>[0]

// 새 작업 옆의 자동 기록. 누르면 자세한 상태와 버튼이 펼쳐진다. 동의 → 권한 → 정리 중 → 지난번에 멈춘 시각 순서로 바뀐다.
export default function Activity({ hidden }: { hidden: boolean }) {
  const [status, setStatus] = useState<ActivityStatus | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const native = window.ieoon
    if (!native?.getActivity) return
    const load = () => { native.getActivity().then(setStatus, () => {}) }
    load()
    // 시스템 설정에서 권한을 켜고 돌아오면 바로 반영한다.
    window.addEventListener('focus', load)
    const stop = native.onActivity(setStatus)
    return () => {
      window.removeEventListener('focus', load)
      stop()
    }
  }, [])

  const act = (action: Action) => update(() => window.ieoon!.setActivity(action))
  async function update(change: () => Promise<ActivityStatus>) {
    setFailed(false)
    try {
      setStatus(await change())
      return true
    } catch {
      setFailed(true)
      return false
    }
  }

  if (!status?.supported) return null
  const { consented, allowed, paused, running, error, handledUntil, pausedUntil, content, web } = status
  const label = !consented ? '자동 기록 켜기' : !allowed ? '기록 권한 필요' : paused ? pausedUntil ? `${formatTime(pausedUntil)}까지 멈춤` : '기록 멈춤' : running ? '정리 중' : '기록 중'
  return <>
    <button className="quiet" popoverTarget="activity" hidden={hidden}>
      <span className={consented && allowed && !paused ? 'dot' : 'dot off'} aria-hidden="true" />{label}
    </button>
    <div id="activity" className="sheet" popover="auto">
      {!consented ? <>
        <h3>자동 기록</h3>
        <p>평소처럼 일하면 이어온이 작업을 만들고 정리해요. 쓰는 앱의 이름, 창 제목, 열어 둔 파일과 웹 주소를 이 PC에 7일 동안 기록해요. 앱을 시작하거나 닫은 창을 다시 열거나 PC 잠금을 풀면 앱 이름, 창 제목, 작업 이름, 할 일, 문서 이름과 마지막 위치, .md·.txt·.csv 파일의 일부를 AI 서버로 보내 지난 작업을 정리해요. 파일 경로와 웹 주소는 보내지 않아요. PC를 켜면 자동으로 시작해요.</p>
        <p className="why">화면을 찍거나 키 입력을 기록하지 않아요. 메신저, 메일, 비밀번호 앱과 시크릿 창은 빼요.</p>
        <div className="row"><button className="primary" onClick={() => void act('consent')}>동의하고 시작</button></div>
      </> : !allowed ? <>
        <h3>자동 기록</h3>
        <p>창 제목을 읽을 권한이 필요해요. 시스템 설정의 손쉬운 사용에서 이 앱을 켜 주세요. 허용하기 전에는 아무것도 기록하지 않아요.</p>
        <div className="row"><button className="primary" onClick={() => void act('allow')}>권한 허용하기</button></div>
      </> : <>
        <h3>자동 기록</h3>
        <p role="status">{running ? '지난 작업을 정리하고 있어요…'
          : paused ? pausedUntil ? `모든 자동 기록을 멈췄어요. ${formatTime(pausedUntil)}에 다시 시작해요.` : '모든 자동 기록을 멈췄어요. 다시 기록을 누를 때까지 시작하지 않아요.'
            : handledUntil ? `기록하고 있어요. ${formatTime(handledUntil)}까지 정리했어요.` : '기록하고 있어요. 창을 다시 열거나 PC 잠금을 풀면 지난 작업을 정리해 드려요.'}</p>
        {error && !running && <p className="error" role="alert">{error}</p>}
        <div className="row">
          {paused ? <button onClick={() => void act('resume')}>지금 다시 기록</button> : <>
            <button disabled={running} onClick={() => void act('summarize')}>지금 정리</button>
            <button onClick={() => void act('pause')}>기록 멈추기</button>
            {[[30, '30분'], [60, '1시간'], [180, '3시간']].map(([minutes, label]) =>
              <button key={minutes} onClick={() => void update(() => window.ieoon!.pauseFor(Number(minutes)))}>{label}만 멈추기</button>)}
          </>}
        </div>
        <h3>본문 분석</h3>
        {!content ? <>
          <p>켜면 보던 PDF의 첫 쪽과 마지막으로 본 쪽(글이 적으면 옆 쪽까지), 크롬 확장에서 고른 사이트나 모든 사이트의 화면에 보이는 글을 읽어요. 메일, 은행, 메신저, 로그인 화면은 빼요. 자료마다 최대 500자를 이 PC에 7일 동안 두고, 정리할 때 AI 서버로 보내요.</p>
          <p className="why">연락처와 인증정보는 가리고, 원본 파일, 경로, 웹 주소는 보내지 않아요. 끄면 읽어 둔 글을 지워요.</p>
          <div className="row"><button onClick={() => void act('read')}>본문 분석 켜기</button></div>
        </> : <>
          <p role="status">{web.failed ? 'PDF만 읽고 있어요. 다른 프로그램이 크롬 연결을 쓰고 있어요. 그 프로그램을 끄고 본문 분석을 다시 켜 주세요.'
            : web.recording ? 'PDF와 허용한 웹페이지를 읽고 있어요.'
              : web.connected ? '크롬 확장이 연결됐어요. 확장에서 사이트를 고르고 웹 기록을 시작해 주세요.' : 'PDF를 읽고 있어요. 웹페이지는 크롬 확장을 연결하면 읽어요.'}</p>
          {web.code && <p>크롬 확장에 이 코드를 입력하세요. <b>{web.code}</b> <span className="why">60초 동안 쓸 수 있어요.</span></p>}
          {(web.all || web.origins.length > 0) && <ul className="sites">{web.all && <li>모든 사이트
            <button className="text" aria-label="모든 사이트 허용 취소" onClick={() => void update(() => window.ieoon!.removeSite('*'))}>허용 취소</button></li>}{web.origins.map(origin => <li key={origin}>{origin.replace('https://', '')}
            <button className="text" aria-label={`${origin} 허용 취소`} onClick={() => void update(() => window.ieoon!.removeSite(origin))}>허용 취소</button></li>)}</ul>}
          <div className="row">
            {!web.failed && <button onClick={() => void act('pair')}>{web.connected ? '크롬 다시 연결' : '크롬 연결'}</button>}
            <button onClick={() => void act('unread')}>본문 분석 끄기</button>
          </div>
        </>}
        <Exclusions status={status} update={update} />
        <Erase status={status} update={update} />
      </>}
      {failed && <p className="error" role="alert">바꾸지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.</p>}
    </div>
  </>
}
