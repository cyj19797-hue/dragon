import type { ActivityStatus, OrganizeProgress } from '../shared/state'
import type { ActivitySource } from './progress'

// 브라우저 미리보기에서만 쓰는 자동 정리 장면. 실제로 기록하거나 보내지 않는다.
export const PROGRESS_SCENES = ['classifying', 'summarizing', 'done', 'partial', 'partial-auto', 'norecord']

const RETRY_MS = 1500
const AUTO_MS = 30_000

/** workIds는 세 개다. 마지막 작업이 실패한다. */
export function createProgressExample(scene: string, workIds: string[]): ActivitySource {
  const total = workIds.length
  const workId = workIds[total - 1]
  const none: OrganizeProgress = { stage: 'idle', done: 0, total: 0, failed: [], grouping: null }
  const doing: OrganizeProgress = { ...none, stage: 'summarizing', done: total - 1, total }
  const finished: OrganizeProgress = { ...none, stage: 'done', done: total, total }
  const scenes: Record<string, OrganizeProgress> = {
    classifying: { ...none, stage: 'grouping' },
    summarizing: doing,
    done: finished,
    partial: { ...doing, stage: 'failed', failed: [{ workId, code: 'TIMEOUT', retryable: true, retryAt: null }] },
    'partial-auto': { ...doing, stage: 'waiting', failed: [{ workId, code: 'TIMEOUT', retryable: true, retryAt: new Date(Date.now() + AUTO_MS).toISOString() }] },
    norecord: none
  }
  const busy = (progress: OrganizeProgress) => ({ progress, running: progress.stage === 'grouping' || progress.stage === 'summarizing' })
  let status: ActivityStatus = {
    supported: true, consented: true, allowed: true, paused: false, pausedUntil: null, count: 12, handledUntil: null, error: null,
    excluded: { apps: [], sites: [], folders: [] }, recentApps: [], stored: { activity: 12, works: total, excerpts: 0 },
    content: false, web: { code: null, connected: false, recording: false, failed: false, origins: [], all: false }, ...busy(scenes[scene])
  }
  const listeners = new Set<(status: ActivityStatus) => void>()
  const set = (change: Partial<ActivityStatus>) => {
    status = { ...status, ...change }
    listeners.forEach(listener => listener(status))
    return status
  }
  const again = async () => {
    // Main처럼 다시 받는 동안에도 성공할 때까지 실패한 작업을 남긴다.
    set(busy({ ...doing, failed: status.progress.failed }))
    await new Promise(resolve => setTimeout(resolve, RETRY_MS))
    return set(busy(finished))
  }
  const same = async () => status
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    getActivity: same,
    onActivity(listener) {
      listeners.add(listener)
      if (scene === 'partial-auto') timer ??= setTimeout(() => void again(), AUTO_MS)
      return () => { listeners.delete(listener) }
    },
    removeSite: same, exclude: same, include: same, erase: same,
    pauseFor: async minutes => set({ paused: true, pausedUntil: new Date(Date.now() + minutes * 60_000).toISOString() }),
    async setActivity(action) {
      if (action === 'pause' || action === 'resume') return set({ paused: action === 'pause', pausedUntil: null })
      return action === 'summarize' ? again() : status
    }
  }
}
