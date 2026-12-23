import { useState } from 'react'
import type { FlowProps } from '../Handover'

export default function DeleteWork({ run, title }: Pick<FlowProps, 'run'> & { title: string }) {
  const [confirming, setConfirming] = useState<boolean | null>(null)

  return <div className="delete">
    {confirming ? <>
      <p>‘{title}’의 기록, 요약, 할 일을 지울까요? 원본 파일은 그대로 남아요.</p>
      <div className="row">
        <button className="danger" onClick={() => void run((api, id) => api.deleteWork(id))}>지우기</button>
        <button autoFocus onClick={() => setConfirming(false)}>취소</button>
      </div>
    </> : <div className="row">
      <button className="archive-work" onClick={() => void run((api, id) => api.archiveWork(id))} title="첫 화면에서 빼고 보관함에 남겨요">완료하고 보관</button>
      <button className="delete-work" autoFocus={confirming === false} onClick={() => setConfirming(true)}>작업 삭제</button>
    </div>}
  </div>
}
