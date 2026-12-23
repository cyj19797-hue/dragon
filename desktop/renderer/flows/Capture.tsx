import { useState } from 'react'
import type { FlowProps } from '../Handover'

export default function Capture({ state, run, title }: FlowProps & { title: string }) {
  const [confirming, setConfirming] = useState<boolean | null>(null)

  return <>
    <div className="setting">
      <div><h3>이 작업의 기록</h3><p>{state.paused ? '멈춰 있어요. 다시 켤 때까지 아무것도 기록하지 않아요.' : '이 작업에서 이어지는 활동과 자료를 기록해요.'}</p></div>
      <button onClick={() => void run((api, id) => api.setPaused(id, !state.paused))}>{state.paused ? '기록 재개' : '일시정지'}</button>
    </div>
    <div className="setting">
      {confirming ? <div>
        <p>‘{title}’의 기록, 요약, 할 일을 지울까요? 원본 파일은 그대로 남아요.</p>
        <div className="row">
          <button className="danger" onClick={() => void run((api, id) => api.deleteWork(id))}>지우기</button>
          <button autoFocus onClick={() => setConfirming(false)}>취소</button>
        </div>
      </div> : <>
        <div><h3>작업 삭제</h3><p>이 작업의 기록과 요약을 지워요.</p></div>
        <button autoFocus={confirming === false} onClick={() => setConfirming(true)}>작업 삭제</button>
      </>}
    </div>
  </>
}
