import { homedir } from 'node:os'
import { extname, join, sep } from 'node:path'
import { isCategory } from '../shared/archive'
import type { AnalysisError, Briefing } from '../shared/state'
import type { Activity, Entry } from './activity'
import { mockState } from './mockState'
import { resolveDocument, type Place } from './places'
import { isUserFile } from './recentFiles'
import { redact } from './redact'
import { fileExtensions } from './sourceFile'
import type { WorkStore } from './workStore'

const minWindowMs = 5000
const minTotalMs = 60_000
// 직접 눌렀을 때는 짧은 기록도 정리한다.
const minManualMs = 20_000
const maxWindows = 60
const recentMs = 10 * 60_000
const windowKey = (bundle: string, title: string) => JSON.stringify([bundle, title])

export interface Window extends Entry {
  id: string
  /** 이 창을 쓴 시간의 합. */
  spent: number
}
export interface Group {
  workId: string | null
  title: string
  activityIds: string[]
  /** 이전 서버는 보내지 않는다. */
  category?: unknown
}

/** 같은 앱의 같은 제목을 하나로 합친다. 오래 쓴 창을 남기고, 최근에 본 순서로 끝에 둔다. */
export function mergeWindows(entries: Entry[]): Window[] {
  const merged = new Map<string, Window>()
  for (const entry of entries) {
    const key = windowKey(entry.bundle, entry.title)
    const known = merged.get(key)
    const spent = entry.to - entry.from
    if (!known) merged.set(key, { ...entry, id: '', spent })
    else merged.set(key, { ...known, ...entry, from: known.from, path: entry.path ?? known.path, place: entry.place ?? known.place, spent: known.spent + spent })
  }
  return [...merged.values()].filter(({ spent }) => spent >= minWindowMs)
    .sort((a, b) => b.spent - a.spent).slice(0, maxWindows)
    .sort((a, b) => a.to - b.to).map((item, index) => ({ ...item, id: `a${index + 1}` }))
}

export function isGroups(value: unknown, windows: Window[], workIds: string[]): value is { works: Group[] } {
  const works = (value as { works?: Group[] } | null)?.works
  if (!Array.isArray(works) || works.length > windows.length) return false
  const ids = new Set(windows.map(({ id }) => id))
  const used = works.flatMap(work => Array.isArray(work?.activityIds) ? work.activityIds : [''])
  return used.every(id => ids.has(id)) && new Set(used).size === used.length && works.every(({ workId, title, activityIds }) =>
    typeof title === 'string' && !!title.trim() && title.length <= 500 && activityIds.length > 0 &&
    (workId === null || workIds.includes(workId)))
}

/** 사용자가 쓰는 문서의 실제 경로. 문서가 아니거나 지웠으면 없다. */
function documentPath(home: string, path?: string) {
  if (!path) return undefined
  try {
    const real = resolveDocument(path)
    // iCloud Drive는 라이브러리 폴더 안에 있다.
    return isUserFile(home, real) || real.startsWith(join(home, 'Library', 'Mobile Documents') + sep) ? real : undefined
  } catch {
    return undefined
  }
}

interface Options {
  activity: Activity
  getStore: () => WorkStore
  group: (body: unknown) => Promise<{ body: unknown } | AnalysisError>
  analyze: (workId: string) => Promise<Briefing | AnalysisError>
  /** 상태가 바뀔 때마다 화면에 알린다. */
  notify: () => void
}

/** 지난번에 하던 일을 작업별로 묶어 저장하고, 작업마다 요약과 다음 할 일을 만든다. */
export function createHandover({ activity, getStore, group, analyze, notify }: Options) {
  let running: Promise<void> | undefined
  let error: string | null = null
  let emptyUntil = -1

  // 분류와 작업별 요약이 같은 요청 한도를 쓴다. 서버가 거절한 요청만 한 번 더 시도한다.
  async function request<T extends { body: unknown } | Briefing>(send: () => Promise<T | AnalysisError>, valid: () => boolean) {
    const result = await send()
    if ('error' in result) {
      const { code, retryAfter } = result.error
      if (code === 'RATE_LIMITED' && retryAfter) {
        await new Promise(resolve => setTimeout(resolve, retryAfter * 1000))
        if (valid()) return send()
      }
    }
    return result
  }

  async function work(manual: boolean) {
    const started = activity.generation()
    error = null
    activity.flush()
    const entries = activity.pending()
    const windows = mergeWindows(entries)
    if (windows.reduce((sum, { spent }) => sum + spent, 0) < (manual ? minManualMs : minTotalMs)) {
      if (manual) error = '아직 정리할 기록이 부족해요. 조금 더 작업한 뒤 다시 눌러 주세요.'
      return
    }
    const until = Math.max(...entries.map(({ to }) => to))
    if (!manual && until === emptyUntil) return
    notify()
    const store = getStore()
    const isRecording = (id: string) => {
      try {
        return !store.getWork(id).data.paused
      } catch {
        return false
      }
    }
    // 처음부터 들어 있는 예시 작업에는 실제 기록을 넣지 않는다.
    // 멈춘 작업은 함께 알려 준다. 빼면 그 작업의 활동이 새 작업으로 다시 만들어진다.
    // 보관한 작업도 같은 이유로 알려 주되, 많으면 진행 중인 작업을 먼저 남긴다.
    const known = [
      ...store.getArchivedWorks(),
      ...store.getAllStates().map(({ workId, works }) => ({ id: workId!, title: works.find(({ id }) => id === workId)!.title }))
    ].filter(({ id }) => id !== mockState.workId).slice(-50).map(({ id, title }) => ({ id, title: redact(title) }))
    const current = () => activity.generation() === started
    const answer = await request(() => group({
      activities: windows.map(({ id, app, title, spent }) => ({ id, app, title, minutes: Math.round(spent / 60_000) })), works: known
    }), current)
    if ('error' in answer) return void (error = answer.error.message)
    // 기다리는 동안 멈추거나 지웠으면 쓰지 않는다.
    if (activity.generation() !== started) return
    if (!isGroups(answer.body, windows, known.map(({ id }) => id))) return void (error = '다시 정리해 주세요.')

    // 이어 갈 일을 못 찾았으면 기록을 남겨 두고 다음 활동과 함께 다시 본다.
    if (!answer.body.works.length) {
      emptyUntil = until
      error = '이어 갈 작업을 찾지 못했어요. 기록은 남겨 두었다가 다음에 함께 정리할게요.'
      return
    }

    const home = homedir()
    const saved: string[] = []
    // 가장 최근까지 하던 일을 마지막에 저장해 첫 화면에서 선택되게 한다.
    for (const { workId, title, activityIds, category } of [...answer.body.works].reverse()) {
      // 멈춘 작업의 활동은 버린다. 기다리는 동안 멈추거나 지운 작업도 마찬가지다.
      if (workId !== null && !isRecording(workId)) continue
      // 보관하기 전의 활동은 끝낸 일이라 버리고, 보관한 뒤에 다시 한 일은 새 작업으로 만든다.
      const archivedAt = workId === null ? undefined : store.getWork(workId).archivedAt
      const used = windows.filter(({ id, to }) => activityIds.includes(id) && (!archivedAt || to > Date.parse(archivedAt)))
      if (!used.length) continue
      // PPT, PDF, 엑셀 같은 문서는 앱이 아니라 문서마다 자료로 남긴다.
      const docs = new Map<string, { path: string; bundle: string; place?: Place }>()
      const byWindow = new Map<string, { path?: string; bundle: string; title: string }>()
      const others = used.filter(({ path, bundle, place, title }) => {
        const real = documentPath(home, path)
        byWindow.set(windowKey(bundle, title), { path: real, bundle, title })
        if (!real) return true
        docs.set(real, { path: real, bundle, place: place ?? docs.get(real)?.place })
        return false
      })
      const paths = used.flatMap(({ path }) =>
        path && isUserFile(home, path) && fileExtensions.includes(extname(path).slice(1).toLowerCase()) ? [path] : [])
      // 분류 뒤 원래 순서를 복원해야 A → B → A처럼 돌아온 흐름도 남는다.
      const latest = Math.max(...used.map(({ to }) => to))
      const recent = entries.flatMap(({ bundle, title, to }) => {
        const item = byWindow.get(windowKey(bundle, title))
        return item && latest - to <= recentMs ? [item] : []
      })
      saved.unshift(store.addActivity(archivedAt ? null : workId, title, {
        windows: others.map(({ app, bundle, title }) => ({ app, bundle, title })), paths: [...new Set(paths)], docs: [...docs.values()],
        recent, lastActiveAt: new Date(latest).toISOString(), ...(isCategory(category) && { category })
      }))
    }
    activity.handled(until)
    notify()
    for (const id of saved) {
      if (activity.generation() !== started) return
      if (!isRecording(id) || store.getWork(id).archivedAt) continue
      const result = await request(() => analyze(id), () => current() && isRecording(id))
      if ('error' in result) error = result.error.message
      notify()
    }
  }

  return {
    status: () => ({ running: !!running, error }),
    /** 동시에 여러 번 불러도 한 번만 정리한다. */
    run(manual = false) {
      const { consented, paused } = activity.status()
      if (!consented || paused) return Promise.resolve()
      running ??= Promise.resolve().then(() => work(manual)).catch(problem => {
        console.warn('지난 작업을 정리하지 못했어요.', problem)
        error = '지난 작업을 정리하지 못했어요.'
      }).finally(() => {
        running = undefined
        notify()
      })
      return running
    }
  }
}
