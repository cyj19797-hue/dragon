import { useEffect, useState } from 'react'
import type { ActivityStatus } from '../shared/state'
import { formatTime } from './briefing'

type Action = Parameters<NonNullable<typeof window.ieoon>['setActivity']>[0]

// 첫 화면 위의 자동 기록 안내. 동의 → 권한 → 정리 중 → 지난번에 멈춘 시각 순서로 바뀐다.
export default function Activity() {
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
  return <div className="activity">
    {!consented ? <>
      <h2>평소처럼 일하면 이어온이 알아서 정리해요</h2>
      <p>쓰는 앱의 이름, 창 제목, 열어 둔 파일을 이 PC에 7일 동안 기록해요. 다시 켜거나 잠금을 풀면 앱 이름, 창 제목과 .md·.txt·.csv 파일의 일부를 AI 서버로 보내 지난 작업을 정리해요.</p>
      <p className="why">화면을 찍거나 키 입력을 기록하지 않아요. 메신저, 메일, 비밀번호 앱과 시크릿 창은 빼요.</p>
      <div className="row"><button className="primary" onClick={() => void act('consent')}>동의하고 시작</button></div>
    </> : !allowed ? <>
      <h2>창 제목을 읽을 권한이 필요해요</h2>
      <p>시스템 설정의 손쉬운 사용에서 이 앱을 켜 주세요. 허용하기 전에는 아무것도 기록하지 않아요.</p>
      <div className="row"><button className="primary" onClick={() => void act('allow')}>권한 허용하기</button></div>
    </> : <>
      <h2 role="status">{running ? '지난 작업을 정리하고 있어요…'
        : handledUntil ? `${formatTime(handledUntil)}까지 한 일이에요`
          : paused ? '자동 기록을 멈췄어요' : '자동으로 기록하고 있어요'}</h2>
      {!handledUntil && !running && !paused && <p>다음에 켜거나 잠금을 풀면 지난 작업과 다음 할 일을 보여 드려요.</p>}
      {error && !running && <p className="error" role="alert">{error}</p>}
      <div className="activity-tools">
        {paused ? <button className="text" onClick={() => void act('resume')}>다시 기록</button> : <>
          <button className="text" disabled={running} onClick={() => void act('summarize')}>지금 정리</button>
          <button className="text" onClick={() => void act('pause')}>기록 멈추기</button>
        </>}
        {count > 0 && <button className="text" onClick={() => void act('clear')}>활동 기록 지우기</button>}
      </div>
    </>}
    {failed && <p className="error" role="alert">바꾸지 못했어요. 저장 공간을 확인하고 다시 시도해 주세요.</p>}
  </div>
}
