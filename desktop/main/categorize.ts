import { isCategory } from '../shared/archive'
import type { AnalysisError } from '../shared/state'
import { redact } from './redact'
import type { WorkStore } from './workStore'

// 서버가 한 번에 받는 작업 수와 같다.
const maxWorks = 50
const clip = (text: string, limit: number) => Array.from(redact(text).trim()).slice(0, limit).join('')

interface Options {
  getStore: () => WorkStore
  ask: (body: unknown) => Promise<{ body: unknown } | AnalysisError>
  /** 자동 정리에 동의했고 멈추지 않았을 때만 보낸다. */
  allowed: () => boolean
  notify: () => void
}

/** 카테고리를 정한 적이 없는 작업에 AI가 고른 카테고리를 붙인다. 실패하면 다음 기회에 다시 한다. */
export function createCategorizer({ getStore, ask, allowed, notify }: Options) {
  let running: Promise<void> | undefined
  let again = false

  async function work() {
    if (!allowed()) return
    const works = getStore().getUncategorized().slice(-maxWorks)
      .map(({ id, title, summary }) => ({ id, title: clip(title, 200) || '제목 없음', summary: clip(summary, 200) || null }))
    if (!works.length) return
    const answer = await ask({ works })
    if ('error' in answer || !allowed()) return
    const found = (answer.body as { works?: unknown } | null)?.works
    if (!Array.isArray(found)) return
    // 기다리는 동안 지웠거나 사용자가 직접 정한 작업은 건드리지 않는다.
    const waiting = new Set(getStore().getUncategorized().map(({ id }) => id))
    let changed = false
    for (const { id, category } of found as { id: string; category: unknown }[]) {
      if (!waiting.delete(id) || !isCategory(category)) continue
      getStore().setCategory(id, category)
      changed = true
    }
    if (changed) notify()
  }

  return function run(): Promise<void> {
    // 보내는 사이에 보관한 작업도 빠뜨리지 않게 끝난 뒤 한 번 더 본다.
    if (running) {
      again = true
      return running
    }
    running = work().catch(error => console.warn('카테고리를 정하지 못했어요.', error)).then(() => {
      running = undefined
      if (!again) return
      again = false
      return run()
    })
    return running
  }
}
