import { useEffect, useState } from 'react'
import type { ActivityStatus } from '../../shared/state'
import { formatTime } from '../briefing'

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

  async function act(action: Action) {
    setFailed(false)
    try {
      setStatus(await window.ieoon!.setActivity(action))
    } catch {
      setFailed(true)
    }
  }

  if (!status?.supported) return null
  const { consented, allowed, paused, running, error, count, handledUntil } = status
  const label = !consented ? '자동 기록 켜기' : !allowed ? '기록 권한 필요' : paused ? '기록 멈춤' : running ? '정리 중' : '기록 중'
  return <>
    <button className="quiet" popoverTarget="activity" hidden={hidden}>
      <span className={consented && allowed && !paused ? 'dot' : 'dot off'} aria-hidden="true" />{label}
    </button>
    <div id="activity" className="sheet" popover="auto">
      {!consented ? <>
        <h3>자동 기록</h3>
        <p>평소처럼 일하면 이어온이 작업을 만들고 정리해요. 쓰는 앱의 이름, 창 제목, 열어 둔 파일을 이 PC에 7일 동안 기록해요. 앱을 시작하거나 닫은 창을 다시 열거나 PC 잠금을 풀면 앱 이름, 창 제목과 .md·.txt·.csv 파일의 일부를 AI 서버로 보내 지난 작업을 정리해요. PC를 켜면 자동으로 시작해요.</p>
        <p className="why">화면을 찍거나 키 입력을 기록하지 않아요. 메신저, 메일, 비밀번호 앱과 시크릿 창은 빼요.</p>
        <div className="row"><button className="primary" onClick={() => void act('consent')}>동의하고 시작</button></div>
      </> : !allowed ? <>
        <h3>자동 기록</h3>
        <p>창 제목을 읽을 권한이 필요해요. 시스템 설정의 손쉬운 사용에서 이 앱을 켜 주세요. 허용하기 전에는 아무것도 기록하지 않아요.</p>
        <div className="row"><button className="primary" onClick={() => void act('allow')}>권한 허용하기</button></div>
      </> : <>
        <h3>자동 기록</h3>
        <p role="status">{running ? '지난 작업을 정리하고 있어요…'
          : paused ? '모든 자동 기록을 멈췄어요.'
            : handledUntil ? `기록하고 있어요. ${formatTime(handledUntil)}까지 정리했어요.` : '기록하고 있어요. 창을 다시 열거나 PC 잠금을 풀면 지난 작업을 정리해 드려요.'}</p>
        {error && !running && <p className="error" role="alert">{error}</p>}
        <div className="row">
          {paused ? <button onClick={() => void act('resume')}>다시 기록</button> : <>
            <button disabled={running} onClick={() => void act('summarize')}>지금 정리</button>
            <button onClick={() => void act('pause')}>기록 멈추기</button>
          </>}
          {count > 0 && <button onClick={() => void act('clear')}>활동 기록 지우기</button>}
        </div>
      </>}
      {failed && <p className="error" role="alert">바꾸지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.</p>}
    </div>
  </>
}
