import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, sep } from 'node:path'
import { isCategory } from '../shared/archive'
import type { AnalysisError, Briefing, Failure, OrganizeProgress } from '../shared/state'
import { placeKeys } from '../shared/workEdit'
import type { Activity, Entry } from './activity'
import { splitDays } from './days'
import { excerptPage, excerptPdf, type Excerpt } from './excerpts'
import { mockState } from './mockState'
import type { PdfReader } from './pdfText'
import { describePlace, resolveDocument, type Place } from './places'
import { isUserFile } from './recentFiles'
import { redact } from './redact'
import { fileExtensions } from './sourceFile'
import { pageKeyOf } from './webAddress'
import type { WorkStore } from './workStore'

const minWindowMs = 5000
const minTotalMs = 60_000
// 직접 눌렀을 때는 짧은 기록도 정리한다.
const minManualMs = 20_000
const maxWindows = 60
const recentMs = 10 * 60_000
const maxPdfs = 20
const keepExcerptMs = 7 * 24 * 60 * 60_000
const maxGroupBody = 60 * 1024
// 자동 재시도 간격. 모두 실패하면 다음에 앱으로 돌아오거나 직접 누를 때까지 기다린다.
const defaultDelays = [30_000, 2 * 60_000, 10 * 60_000]
// 잠시 뒤에는 될 수 있는 오류. 인증, 입력, 저장 오류는 반복해도 같아서 뺀다.
const transient = ['RATE_LIMITED', 'AI_UNAVAILABLE', 'TIMEOUT', 'INVALID_MODEL_OUTPUT', 'OUTDATED']

interface Attempt {
  code: string
  message: string
  tries: number
  /** 다음 자동 재시도 시각. 없으면 스스로 다시 보내지 않는다. */
  retryAt?: number
}
const failureOf = ({ code, retryAt }: Attempt): Failure =>
  ({ code, retryable: transient.includes(code), retryAt: retryAt === undefined ? null : new Date(retryAt).toISOString() })

/** 같은 앱의 같은 제목이라도 파일이나 페이지가 다르면 다른 자료다. 파일을 모르는 기록은 후보가 하나일 때만 그 파일로 본다. */
function windowKeys(entries: Entry[]) {
  const base = ({ bundle, title }: Entry) => JSON.stringify([bundle, title])
  const own = ({ path, page }: Entry) => page ? `page:${page}` : path ? `file:${path.normalize('NFC')}` : undefined
  const candidates = new Map<string, Set<string>>()
  for (const entry of entries) {
    const key = own(entry)
    if (key) candidates.set(base(entry), (candidates.get(base(entry)) ?? new Set()).add(key))
  }
  return entries.map(entry => {
    const known = candidates.get(base(entry))
    return JSON.stringify([base(entry), own(entry) ?? (known?.size === 1 ? [...known][0] : '')])
  })
}

export interface Window extends Entry {
  id: string
  key: string
  /** 이 창을 쓴 시간의 합. */
  spent: number
}
export interface Group {
  workId: string | null
  title: string
  activityIds: string[]
  /** 이전 서버는 보내지 않는다. */
  category?: unknown
  /** 작업 안의 세부 주제. 이전 서버는 보내지 않는다. */
  topics?: unknown
}

/** 활동 ID별 세부 주제. 형식이 다르면 주제 없이 저장한다. */
function topicsOf(value: unknown) {
  const found = new Map<string, string>()
  if (!Array.isArray(value)) return found
  for (const topic of value as { name?: unknown; activityIds?: unknown }[]) {
    const name = typeof topic?.name === 'string' ? Array.from(redact(topic.name).trim()).slice(0, 30).join('') : ''
    if (!name || !Array.isArray(topic.activityIds)) continue
    for (const id of topic.activityIds as unknown[]) if (typeof id === 'string') found.set(id, name)
  }
  return found
}

/** 같은 앱의 같은 자료를 하나로 합친다. 오래 쓴 창을 남기고, 최근에 본 순서로 끝에 둔다. */
export function mergeWindows(entries: Entry[]): Window[] {
  const merged = new Map<string, Window>()
  const keys = windowKeys(entries)
  for (const [index, entry] of entries.entries()) {
    const key = keys[index]
    const known = merged.get(key)
    const spent = entry.to - entry.from
    if (!known) merged.set(key, { ...entry, id: '', key, spent })
    else merged.set(key, { ...known, ...entry, from: known.from, path: entry.path ?? known.path, page: entry.page ?? known.page, url: entry.url ?? known.url, place: entry.place ?? known.place, spent: known.spent + spent })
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

/** AI가 나눈 결과보다 사용자가 정한 자리를 먼저 따른다. 기다리는 동안 합친 작업은 남은 작업으로 바꾼다. */
export function arrange(groups: Group[], windows: Window[], store: Pick<WorkStore, 'placeOfWork' | 'resolveWork'>, realPath: (path?: string) => string | undefined): Group[] {
  const result: Group[] = []
  const byWork = new Map<string, Group>()
  const add = (workId: string | null, group: Group, activityIds: string[]) => {
    const own = new Set(activityIds)
    const topics = Array.isArray(group.topics) ? (group.topics as { name?: unknown; activityIds?: unknown }[]).flatMap(topic =>
      Array.isArray(topic?.activityIds) ? [{ name: topic.name, activityIds: topic.activityIds.filter(id => own.has(id as string)) }] : []) : []
    const known = workId === null ? undefined : byWork.get(workId)
    if (known) {
      known.activityIds.push(...activityIds)
      ;(known.topics as unknown[]).push(...topics)
      return
    }
    const next: Group = { ...group, workId, activityIds: [...activityIds], topics }
    result.push(next)
    if (workId !== null) byWork.set(workId, next)
  }
  for (const group of groups) {
    const target = group.workId === null ? null : store.resolveWork(group.workId)
    const split = new Map<string | null, string[]>()
    for (const id of group.activityIds) {
      const { path, page, bundle, title } = windows.find(item => item.id === id)!
      const real = realPath(path) ?? path
      const keys = [...(real ? [placeKeys.file(real)] : []), ...(page ? [placeKeys.page(page)] : []), // md처럼 앱 자료로 남는 파일은 창 제목으로 정한 자리도 따른다.
        ...(realPath(path) ? [] : [placeKeys.title(bundle, title)])]
      const place = store.placeOfWork(keys) ?? target
      split.set(place, [...(split.get(place) ?? []), id])
    }
    for (const [workId, activityIds] of split) add(workId, group, activityIds)
  }
  return result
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
  /** 본문 분석에 동의했을 때만 쓴다. */
  pdf?: PdfReader
  home?: string
  retryDelays?: number[]
  /** 상태가 바뀔 때마다 화면에 알린다. */
  notify: () => void
}

/** 지난번에 하던 일을 작업별로 묶어 저장하고, 작업마다 요약과 다음 할 일을 만든다. */
export function createHandover({ activity, getStore, group, analyze, notify, pdf, home = homedir(), retryDelays = defaultDelays }: Options) {
  let running: Promise<void> | undefined
  let retrying = false
  let stage: 'grouping' | 'summarizing' | undefined
  let error: string | null = null
  let groupFailure: Attempt | undefined
  // 실패한 작업만 담는다. 요약이 남았다는 사실은 작업 파일에 있어 앱을 다시 켜면 처음부터 다시 시도한다.
  const failures = new Map<string, Attempt>()
  let batch: string[] = []
  let timer: NodeJS.Timeout | undefined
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

  function attempt({ code, message, retryAfter = 0 }: AnalysisError['error'], tries = 0): Attempt {
    const delay = transient.includes(code) ? retryDelays[tries] : undefined
    return { code, message, tries: tries + 1, ...(delay !== undefined && { retryAt: Date.now() + Math.max(delay, retryAfter * 1000) }) }
  }

  /** 분류 실패를 남긴다. 기록은 정리하지 않은 채로 두어 다음에 처음부터 다시 묶는다. */
  function failGroup(problem: AnalysisError['error'], tries?: number) {
    error = problem.message
    groupFailure = attempt(problem, tries)
  }

  function changedInPause(path: string, entries: Entry[]) {
    const pausedAt = activity.pausedAt()
    if (pausedAt === undefined || !entries.some(entry => entry.path === path && entry.from < pausedAt)) return false
    try {
      return statSync(path).mtimeMs >= pausedAt
    } catch {
      return true
    }
  }

  /** 분류하기 전에 이 PC에서 자료마다 짧은 근거를 뽑는다. */
  async function readExcerpts(windows: Window[], entries: Entry[], store: WorkStore) {
    const found = new Map<string, Excerpt>()
    if (!activity.reads()) return found
    const pages = new Map(activity.pages().map(page => [page.id, page]))
    let count = 0
    for (const window of [...windows].reverse()) {
      const page = window.page && pages.get(window.page)
      if (page) {
        const excerpt = excerptPage(page.excerpt)
        if (excerpt) found.set(window.key, excerpt)
        continue
      }
      const path = documentPath(home, window.path)
      if (!pdf || !path || extname(path).toLowerCase() !== '.pdf' || changedInPause(window.path!, entries) || ++count > maxPdfs) continue
      const place = window.place ?? store.placeOf(path)
      const excerpt = await excerptPdf(pdf.read, path, place?.unit === 'page' ? place.at : undefined)
      if (!activity.reads()) return new Map<string, Excerpt>()
      if (excerpt) found.set(window.key, excerpt)
    }
    return found
  }

  async function organize(manual: boolean, tries?: number): Promise<string[]> {
    const started = activity.generation()
    error = null
    groupFailure = undefined
    getStore().dropExcerpts(({ excerptAt }) => excerptAt < Date.now() - keepExcerptMs)
    activity.flush()
    const entries = activity.pending()
    const windows = mergeWindows(entries)
    if (windows.reduce((sum, { spent }) => sum + spent, 0) < (manual ? minManualMs : minTotalMs)) {
      if (manual && !getStore().getPendingSummaries().length) error = '아직 정리할 기록이 부족해요. 조금 더 작업한 뒤 다시 눌러 주세요.'
      return []
    }
    const until = Math.max(...entries.map(({ to }) => to))
    if (!manual && until === emptyUntil) return []
    stage = 'grouping'
    batch = []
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
      ...store.getArchivedWorks().map(work => ({ ...work, archived: true })),
      ...store.getAllStates().map(({ workId, works, topics }) => ({ id: workId!, title: works.find(({ id }) => id === workId)!.title, topics, archived: false }))
    ].filter(({ id }) => id !== mockState.workId || store.isArranged(id))
      // 기록에서 제외한 자료뿐인 작업과 그 자료의 주제는 알리지 않는다.
      .flatMap(work => store.isShared(work.id) ? [{ ...work, topics: work.topics?.filter(({ name }) => store.isShared(work.id, name)) }] : []).slice(-50).map(({ id, title, topics, archived }) =>
      ({ id, title: redact(title), ...(topics?.length && { topics: topics.map(({ name }) => name) }), ...(archived && { archived }) }))
    const current = () => activity.generation() === started
    const excerpts = await readExcerpts(windows, entries, store)
    if (!current()) return []
    const activities = windows.map(({ id, key, app, title, spent }) => {
      const topicExcerpt = excerpts.get(key)?.topic
      return { id, app, title, minutes: Math.round(spent / 60_000), ...(topicExcerpt && { topicExcerpt }) }
    })
    // 한도에 가까우면 오래된 자료의 근거부터 줄인다.
    for (const item of activities) {
      if (Buffer.byteLength(JSON.stringify({ activities, works: known })) <= maxGroupBody) break
      delete item.topicExcerpt
    }
    const answer = await request(() => group({ activities, works: known }), current)
    // 기다리는 동안 멈추거나 지웠으면 쓰지 않는다.
    if (!current()) return []
    if ('error' in answer) {
      failGroup(answer.error, tries)
      return []
    }
    if (!isGroups(answer.body, windows, known.map(({ id }) => id))) {
      failGroup({ code: 'INVALID_MODEL_OUTPUT', message: '다시 정리해 주세요.' }, tries)
      return []
    }

    // 이어 갈 일을 못 찾았으면 기록을 남겨 두고 다음 활동과 함께 다시 본다.
    if (!answer.body.works.length) {
      emptyUntil = until
      error = '이어 갈 작업을 찾지 못했어요. 기록은 남겨 두었다가 다음에 함께 정리할게요.'
      return []
    }

    const pages = new Map(activity.pages().map(page => [page.id, page]))
    const keys = windowKeys(entries)
    const saved: string[] = []
    // 가장 최근까지 하던 일을 마지막에 저장해 첫 화면에서 선택되게 한다.
    for (const { workId, title, activityIds, category, topics } of arrange(answer.body.works, windows, store, path => documentPath(home, path)).reverse()) {
      // 멈춘 작업의 활동은 버린다. 기다리는 동안 멈추거나 지운 작업도 마찬가지다.
      if (workId !== null && !isRecording(workId)) continue
      // 보관하기 전의 활동은 끝낸 일이라 버리고, 보관한 뒤에 다시 한 일은 새 작업으로 만든다.
      const archivedAt = workId === null ? undefined : store.getWork(workId).archivedAt
      const used = windows.filter(({ id, to }) => activityIds.includes(id) && (!archivedAt || to > Date.parse(archivedAt)))
      if (!used.length) continue
      const topicById = topicsOf(topics)
      // 저장한 뒤 정리 표시를 남기기 전에 꺼졌으면 같은 활동이 다시 온다. 이미 센 시간은 뺀다.
      const counted = Math.max(archivedAt ? Date.parse(archivedAt) : 0, (workId !== null && !archivedAt && store.getWork(workId).data.countedUntil) || 0)
      const usedKeys = new Set(used.map(({ key }) => key))
      const parts = entries.flatMap((entry, index) => usedKeys.has(keys[index]) && entry.to > counted
        ? [{ ...entry, key: keys[index], from: Math.max(entry.from, counted) }] : [])
      const spentBy = new Map<string, number>()
      for (const { id, key } of used) {
        const name = topicById.get(id)
        const spent = parts.reduce((sum, part) => part.key === key ? sum + part.to - part.from : sum, 0)
        if (!name || !spent) continue
        const before = spentBy.get(name) ?? 0
        // 최근에 한 주제가 뒤로 가게 다시 넣는다.
        spentBy.delete(name)
        spentBy.set(name, before + spent)
      }
      // PPT, PDF, 엑셀 같은 문서는 앱이 아니라 문서마다 자료로 남긴다.
      const docs = new Map<string, { path: string; bundle: string; place?: Place; excerpt?: string[]; topic?: string }>()
      const web: NonNullable<Parameters<WorkStore['addActivity']>[2]['web']> = []
      const byWindow = new Map<string, { path?: string; page?: string; bundle: string; title: string; topic?: string }>()
      const others = used.filter(({ id, key, path, page, url, bundle, place, title }) => {
        const excerpt = excerpts.get(key)?.lines
        const topic = topicById.get(id)
        const shown = page ? pages.get(page) : undefined
        if (shown && excerpt) {
          byWindow.set(key, { page, bundle, title, topic })
          web.push({ page: shown.id, title, origin: shown.origin, bundle, url: url ?? shown.url, scroll: shown.scroll, excerpt, topic })
          return false
        }
        const real = documentPath(home, path)
        byWindow.set(key, { path: real, bundle, title, topic })
        if (!real) return true
        // 같은 파일을 두 앱에서 봤으면 위치를 아는 쪽의 글을 쓴다.
        const before = docs.get(real)
        docs.set(real, { path: real, bundle, place: place ?? before?.place ?? store.placeOf(real), excerpt: place || !before?.excerpt ? excerpt : before.excerpt, topic })
        return false
      })
      const paths = used.flatMap(({ path }) =>
        path && isUserFile(home, path) && fileExtensions.includes(extname(path).slice(1).toLowerCase()) ? [path] : [])
      // 분류 뒤 원래 순서를 복원해야 A → B → A처럼 돌아온 흐름도 남는다.
      const latest = Math.max(...used.map(({ to }) => to))
      const recent = entries.flatMap(({ to }, index) => {
        const item = byWindow.get(keys[index])
        return item && latest - to <= recentMs ? [item] : []
      })
      const lastPart = new Map(parts.map(part => [part.key, part]))
      const days = splitDays(parts.map(part => {
        const { key, title, place, page, url, from, to } = part
        const { path, topic } = byWindow.get(key)!
        // 웹의 위치는 마지막 것만 알고 있어 그 페이지를 마지막으로 본 구간에만 쓴다.
        const id = page ?? (url && pageKeyOf(url))
        const scroll = id && lastPart.get(key) === part ? activity.placeOf(id) : undefined
        const where = place ? describePlace(place) : scroll?.y ? `페이지의 약 ${Math.min(100, Math.round(scroll.y / scroll.height * 100))}% 지점` : undefined
        return { key, from, to, topic, title: path ? basename(path).normalize('NFC') : title, place: where }
      }))
      saved.unshift(store.addActivity(archivedAt ? null : workId, title, {
        windows: others.map(({ id, app, bundle, title, url, path }) => ({ app, bundle, title, url, path, topic: topicById.get(id) })), paths: [...new Set(paths)], docs: [...docs.values()], web,
        recent, lastActiveAt: new Date(latest).toISOString(), ...(isCategory(category) && { category }),
        pathBundles: new Map(used.flatMap(({ path, bundle }) => path ? [[path, bundle]] : [])),
        // 멈추기 전에 본 파일을 멈춘 동안 고쳤으면 그 내용은 가져오지 않고 이름만 남긴다.
        nameOnly: new Set(paths.filter(path => changedInPause(path, entries))),
        pathTopics: new Map(used.flatMap(({ id, path }) => path && topicById.has(id) ? [[path, topicById.get(id)!]] : [])),
        topics: [...spentBy].map(([name, spent]) => ({ name, minutes: Math.round(spent / 60_000) })),
        days, countedUntil: until
      }))
    }
    activity.handled(until)
    return saved
  }

  /** 요약이 남은 작업만 요청한다. 보낼 때마다 최신 자료로 새로 만들고, 이전 요약은 새 결과를 저장할 때까지 둔다. */
  async function summarize(saved: string[], retry: boolean) {
    const store = getStore()
    const started = activity.generation()
    for (const id of saved) failures.delete(id)
    const pending = store.getPendingSummaries()
    const ids = [...saved.filter(id => pending.includes(id)), ...pending.filter(id => !saved.includes(id))]
    const now = Date.now()
    const due = ids.filter(id => {
      const failure = failures.get(id)
      if (!failure) return true
      if (failure.retryAt !== undefined) return failure.retryAt <= now
      // 횟수를 다 썼으면 사용자가 앱으로 돌아왔을 때 처음부터 다시 센다.
      if (retry || !transient.includes(failure.code)) return false
      return failures.delete(id)
    })
    if (saved.length || ids.some(id => !batch.includes(id))) batch = [...new Set([...batch, ...ids])]
    if (!due.length) return
    stage = 'summarizing'
    notify()
    for (const id of due) {
      // 앞 작업을 기다리는 동안 지우거나 멈추거나 이미 요약했을 수 있다.
      const valid = () => activity.generation() === started && getStore().getPendingSummaries().includes(id)
      if (activity.generation() !== started) return
      if (!valid()) continue
      const result = await request(() => analyze(id), valid)
      if ('error' in result) failures.set(id, attempt(result.error, failures.get(id)?.tries))
      else failures.delete(id)
      notify()
    }
  }

  /** 가장 이른 재시도 하나만 예약한다. 동의를 거뒀거나 멈췄으면 예약하지 않는다. */
  function plan() {
    clearTimeout(timer)
    const { consented, paused } = activity.status()
    if (!consented || paused) return
    const now = Date.now()
    const times = getStore().getPendingSummaries().map(id => failures.has(id) ? failures.get(id)!.retryAt
      // 설정이 바뀌어 중간에 그만둔 작업이다.
      : retryDelays.length ? now + retryDelays[0] : undefined)
    const next = Math.min(...[...times, groupFailure?.retryAt].filter(time => time !== undefined))
    if (Number.isFinite(next)) timer = setTimeout(() => void run('retry'), Math.max(0, next - now))
  }

  async function work(mode: 'auto' | 'manual' | 'retry') {
    const retry = mode === 'retry'
    if (mode === 'manual') failures.clear()
    let saved: string[] = []
    // 요약만 다시 받을 때는 지금 하고 있는 새 활동을 끊어서 분류하지 않는다.
    if (!retry || (groupFailure?.retryAt !== undefined && groupFailure.retryAt <= Date.now())) {
      saved = await organize(mode === 'manual', retry ? groupFailure?.tries : undefined)
    }
    await summarize(saved, retry)
  }

  function run(mode: 'auto' | 'manual' | 'retry'): Promise<void> {
    const { consented, paused } = activity.status()
    if (!consented || paused) return Promise.resolve()
    // 재시도 중에 새 정리를 부탁받으면 끝난 뒤 이어서 한다. 그 밖에는 진행 중인 정리를 함께 기다린다.
    if (running) return retrying && mode !== 'retry' ? running.then(() => run(mode)) : running
    clearTimeout(timer)
    retrying = mode === 'retry'
    running = Promise.resolve().then(() => work(mode)).catch(problem => {
      console.warn('지난 작업을 정리하지 못했어요.', problem)
      error = '지난 작업을 정리하지 못했어요.'
    }).finally(() => {
      running = undefined
      stage = undefined
      plan()
      notify()
    })
    return running
  }

  function progress(): OrganizeProgress & { message?: string } {
    // 정리한 적이 없으면 저장소를 열지 않는다.
    const pending = batch.length || failures.size ? getStore().getPendingSummaries() : []
    const failed = pending.flatMap(id => failures.has(id) ? [{ workId: id, ...failureOf(failures.get(id)!) }] : [])
    const open = batch.length ? getStore().getAllStates().filter(({ paused }) => !paused).map(({ workId }) => workId!) : []
    const total = batch.filter(id => open.includes(id))
    const grouping = groupFailure ? failureOf(groupFailure) : null
    const problems = [...failed, ...(grouping ? [grouping] : [])]
    return {
      stage: stage ?? (problems.length ? problems.some(({ retryAt }) => retryAt) ? 'waiting' : 'failed'
        : total.some(id => pending.includes(id)) ? 'waiting' : total.length ? 'done' : 'idle'),
      done: total.filter(id => !pending.includes(id)).length, total: total.length, failed, grouping,
      message: failed.length ? failures.get(failed[0].workId)!.message : undefined
    }
  }

  return {
    status() {
      const { message, ...rest } = progress()
      return { running: !!running, error: error ?? message ?? null, progress: rest }
    },
    /** 동시에 여러 번 불러도 한 번만 정리한다. */
    run: (manual = false) => run(manual ? 'manual' : 'auto'),
    /** 때가 된 재시도만 한다. */
    retry: () => run('retry')
  }
}
