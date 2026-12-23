import type { ActivitySource, Progress, Status, WorkRef } from './progress'

// 브라우저 미리보기에서만 쓰는 자동 정리 장면. 실제로 기록하거나 보내지 않는다.
export const PROGRESS_SCENES = ['classifying', 'summarizing', 'done', 'partial', 'partial-auto', 'norecord']

const RETRY_MS = 1500
const AUTO_MS = 30_000

/** works는 세 개다. 마지막 작업이 요약 중이거나 실패한다. */
export function createProgressExample(scene: string, works: WorkRef[]): ActivitySource {
  const last = works[works.length - 1]
  const others = works.slice(0, -1)
  const total = works.length
  const doing: Progress = { stage: 'summarizing', done: others.length, total, failed: [], current: last, finished: others }
  const finished: Progress = { stage: 'done', done: total, total, failed: [], finished: works }
  const none = { done: 0, total: 0, failed: [] }
  const retryAt = new Date(Date.now() + AUTO_MS).toISOString()
  const scenes: Record<string, Progress> = {
    classifying: { ...none, stage: 'classifying' },
    summarizing: doing,
    done: finished,
    partial: { ...doing, stage: 'partial', current: undefined, failed: [{ ...last, retry: 'manual' }] },
    'partial-auto': { ...doing, stage: 'partial', current: undefined, failed: [{ ...last, retry: 'auto', nextRetryAt: retryAt }] },
    norecord: { ...none, stage: 'empty' }
  }
  let status: Status = {
    supported: true, consented: true, allowed: true, paused: false, count: 12, handledUntil: null, running: false, error: null,
    content: false, web: { code: null, connected: false, recording: false, failed: false, origins: [], all: false }, progress: scenes[scene]
  }
  const listeners = new Set<(status: Status) => void>()
  const set = (change: Partial<Status>) => {
    status = { ...status, ...change }
    listeners.forEach(listener => listener(status))
    return status
  }
  const wait = () => new Promise(resolve => setTimeout(resolve, RETRY_MS))
  const again = () => {
    void wait().then(() => set({ progress: finished }))
    return set({ progress: doing })
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    getActivity: async () => status,
    onActivity(listener) {
      listeners.add(listener)
      if (scene === 'partial-auto') timer ??= setTimeout(again, AUTO_MS)
      return () => { listeners.delete(listener) }
    },
    retryWork: async () => again(),
    removeSite: async () => status,
    async setActivity(action) {
      if (action === 'pause' || action === 'resume') return set({ paused: action === 'pause' })
      if (action === 'clear') return set({ count: 0 })
      if (action !== 'summarize') return status
      void wait().then(() => again())
      return set({ progress: scenes.classifying })
    }
  }
}
