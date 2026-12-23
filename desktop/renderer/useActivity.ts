import { useEffect, useState } from 'react'
import type { ActivitySource, Status } from './progress'

const DONE_MS = 4000

/** 자동 기록의 상태. 위쪽 버튼, 작업 섹션, 전체 목록, 연 작업이 같은 상태를 쓴다. */
export function useActivity(source?: ActivitySource) {
  const [status, setStatus] = useState<Status | null>(null)
  const [failed, setFailed] = useState(false)
  const [seenDone, setSeenDone] = useState(false)

  useEffect(() => {
    if (!source) return
    const load = () => { source.getActivity().then(setStatus, () => {}) }
    load()
    // 시스템 설정에서 권한을 켜고 돌아오면 바로 반영한다.
    window.addEventListener('focus', load)
    const stop = source.onActivity(setStatus)
    return () => {
      window.removeEventListener('focus', load)
      stop()
    }
  }, [source])

  // ‘정리 완료’는 잠시만 보이고 ‘기록 중’으로 돌아간다.
  const stage = status?.progress?.stage
  useEffect(() => {
    if (stage !== 'done') return
    const timer = setTimeout(() => setSeenDone(true), DONE_MS)
    return () => {
      clearTimeout(timer)
      setSeenDone(false)
    }
  }, [stage])

  async function update(change: () => Promise<Status>) {
    setFailed(false)
    try {
      setStatus(await change())
    } catch {
      setFailed(true)
    }
  }

  const retryWork = source?.retryWork
  return {
    source, status, failed, update, justDone: stage === 'done' && !seenDone,
    retry: retryWork && (async (workId: string) => { setStatus(await retryWork(workId)) })
  }
}
export type ActivityView = ReturnType<typeof useActivity>
