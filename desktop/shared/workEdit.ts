import type { WorkData } from '../main/workSchema'
import { mergeDays } from '../main/days.ts'
import type { Briefing, DayRecord, Task } from './state'

// 작업 합치기와 자료 이동의 규칙. 앱(Main)과 브라우저 예시가 함께 쓴다. 저장은 부르는 쪽이 한다.

export const maxSources = 20
export const maxTopics = 12
const maxEvidence = 500
const details = ['files', 'apps', 'docs', 'web'] as const

type Source = WorkData['sources'][number]
type Suggestion = Briefing['suggestions'][number]
interface Work { id: string; data: WorkData }

export interface EditResult {
  /** 양쪽에 모두 있어 하나로 정리한 자료의 이름. */
  duplicates: string[]
  /** 저장 한도 때문에 빠지는 자료의 이름. */
  dropped: string[]
  /** 저장 한도 때문에 사용 시간이 빠지는 세부 주제의 이름. */
  droppedTopics: string[]
}

export interface EditOptions {
  now: string
  /** 서버가 근거마다 만드는 지문. 합치면서 자료 ID가 바뀌어도 끝낸 할 일이 새 일처럼 돌아오지 않게 한다. */
  hashes?: (sourceId: string, evidence: string) => string[]
}

/** 같은 자료인지 비교하는 값. 이름이 같아도 다른 파일이나 다른 페이지면 다른 자료다. */
function identity(data: WorkData, { id, kind, topic }: Source) {
  const path = [...(data.files ?? []), ...(data.docs ?? [])].find(item => item.id === id)?.path
  const page = data.web?.find(item => item.id === id)?.page
  const bundle = data.apps?.find(item => item.id === id)?.bundle
  return JSON.stringify(path ? [kind, path.normalize('NFC')] : page ? [kind, page] : bundle ? [kind, bundle, topic ?? ''] : ['id', id])
}

/** 최근 흐름을 줄 번호 대신 줄의 내용으로 바꾼다. 자료를 합치면 줄 번호가 달라진다. */
const trailOf = (data: WorkData) => (data.recent ?? []).map(({ sourceId, line }) =>
  ({ sourceId, text: data.sources.find(({ id }) => id === sourceId)?.evidence.split('\n')[line - 1] }))

/** 자료의 줄이 바뀐 뒤 최근 흐름이 같은 줄을 가리키게 한다. */
export const relocate = (next: WorkData, before: WorkData) => locate(next, trailOf(before))

function locate(data: WorkData, trail: ReturnType<typeof trailOf>) {
  const recent: NonNullable<WorkData['recent']> = []
  for (const { sourceId, text } of trail) {
    const source = data.sources.find(({ id }) => id === sourceId)
    // 앱 자료만 여러 줄이다. 나머지는 늘 첫 줄(이름)을 가리킨다.
    const line = !source || text === undefined ? 0 : source.kind === 'app' ? source.evidence.split('\n').indexOf(text) + 1 : 1
    const last = recent.at(-1)
    // 빠진 자료를 건너뛰어 서로 다른 구간을 연결하지 않는다.
    if (!line) recent.length = 0
    else if (last?.sourceId !== sourceId || last.line !== line) recent.push({ sourceId, line })
  }
  return recent.slice(-3)
}

const isEmpty = (briefing: Briefing) => !briefing.summary.length && !briefing.suggestions.length && !briefing.question

/** 자료와 그 자료를 가리키는 연결을 뺀다. 할 일은 연결된 자료가 없어져도 남긴다. */
function without(data: WorkData, gone: Set<string>): WorkData {
  if (!gone.size) return data
  const keep = (id: string) => !gone.has(id)
  const next: WorkData = { ...data, sources: data.sources.filter(({ id }) => keep(id)) }
  for (const name of details) if (data[name]) next[name] = data[name].filter(({ id }) => keep(id)) as never
  if (data.seen) next.seen = data.seen.filter(keep)
  if (data.recent) next.recent = locate(next, trailOf(data))
  next.answers = data.answers.filter(({ sourceId }) => keep(sourceId))
  if (data.briefing) {
    const { summary, suggestions, question } = data.briefing
    const briefing: Briefing = {
      ...data.briefing,
      summary: summary.map(item => ({ ...item, sourceIds: item.sourceIds.filter(keep) })).filter(({ sourceIds }) => sourceIds.length),
      suggestions: suggestions.map(item => ({ ...item, sourceIds: item.sourceIds.filter(keep) })),
      question: question?.options.every(({ sourceId }) => keep(sourceId)) ? question : null
    }
    next.briefing = isEmpty(briefing) ? null : briefing
    if (!next.briefing) Object.assign(next, { briefingAt: null, mode: null })
  }
  return next
}

/** 옛 창 제목 뒤에 새 창 제목을 붙인다. 길면 오래된 제목부터 뺀다. */
function joinLines(older: string, newer: string) {
  const lines = [...new Set([...older.split('\n'), ...newer.split('\n')].reverse())]
  while (lines.length > 1 && Array.from(lines.join('\n')).length > maxEvidence) lines.pop()
  return lines.reverse().join('\n')
}

/** incoming의 자료, 할 일, 요약을 target에 더한다. 어느 쪽도 바꾸지 않고 새 값을 돌려준다. */
function combine(target: Work, incoming: Work, hashes: EditOptions['hashes']) {
  const [to, from] = [target.data, incoming.data]
  const newer = (from.lastActiveAt ?? from.updatedAt ?? '') > (to.lastActiveAt ?? to.updatedAt ?? '')
  const next: WorkData = { ...to, sources: [...to.sources] }
  const known = new Map(to.sources.map(source => [identity(to, source), source.id]))
  const taken = new Set(to.sources.map(({ id }) => id))
  const ids = new Map<string, string>()
  const newHashes = new Map<string, string>()
  const duplicates: string[] = []

  for (const source of from.sources) {
    const same = known.get(identity(from, source))
    const id = same ?? (taken.has(source.id) ? crypto.randomUUID() : source.id)
    ids.set(source.id, id)
    taken.add(id)
    if (hashes && id !== source.id) {
      const after = hashes(id, source.evidence)
      hashes(source.id, source.evidence).forEach((value, index) => newHashes.set(value, after[index]))
    }
    if (same) {
      duplicates.push(source.title)
      const at = next.sources.findIndex(item => item.id === same)
      const before = next.sources[at]
      if (source.kind === 'app') {
        next.sources[at] = { ...before, evidence: newer ? joinLines(before.evidence, source.evidence) : joinLines(source.evidence, before.evidence) }
      } else if (newer) next.sources[at] = { ...before, ...source, id }
    } else next.sources.push({ ...source, id })
    for (const name of details) {
      const item = from[name]?.find(detail => detail.id === source.id)
      if (!item) continue
      const before = next[name]?.find(detail => detail.id === id)
      const latest = before && !newer ? before : { ...item, id }
      // 창 제목마다 어느 파일과 주소에서 왔는지는 양쪽 것을 모두 남긴다.
      const origins = [before, item].flatMap(detail => detail && 'from' in detail ? detail.from ?? [] : [])
      next[name] = [...(next[name] ?? []).filter(detail => detail.id !== id), { ...latest, ...(origins.length && { from: origins }) }] as never
    }
  }
  const mapped = (id: string) => ids.get(id) ?? id
  const rehash = (value: string) => newHashes.get(value) ?? value

  const [older, latest] = newer ? [to.seen ?? [], (from.seen ?? []).map(mapped)] : [(from.seen ?? []).map(mapped), to.seen ?? []]
  const order = [...older, ...latest]
  if (order.length) next.seen = order.filter((id, index) => order.lastIndexOf(id) === index)

  // 두 작업에서 우연히 같은 key를 썼으면 새 key를 줘 서로 덮지 않게 한다.
  const toBriefing = to.briefing?.workId === target.id ? to.briefing : null
  const fromBriefing = from.briefing?.workId === incoming.id ? from.briefing : null
  const own = new Map([...to.tasks, ...(toBriefing?.suggestions ?? [])].map(({ key, evidenceHash }) => [key, evidenceHash]))
  // 같은 자료의 같은 줄에서 나온 할 일은 key가 달라도 같은 일이다. 한쪽에서 끝냈으면 끝낸 일로 합친다.
  const byHash = new Map([...own].map(([key, evidenceHash]) => [evidenceHash, key]))
  const keys = new Map<string, string>()
  for (const { key, evidenceHash } of [...from.tasks, ...(fromBriefing?.suggestions ?? [])]) {
    const twin = byHash.get(rehash(evidenceHash))
    if (twin !== undefined) keys.set(key, twin)
    else if (own.has(key) && !keys.has(key)) keys.set(key, crypto.randomUUID())
  }
  const renamed = <T extends { key: string; evidenceHash: string }>(item: T): T =>
    ({ ...item, key: keys.get(item.key) ?? item.key, evidenceHash: rehash(item.evidenceHash) })

  const tasks = new Map<string, Task>(to.tasks.map(task => [task.key, task]))
  for (const task of from.tasks.map(renamed)) {
    const before = tasks.get(task.key)
    if (!before || (before.status === 'open' && task.status !== 'open')) tasks.set(task.key, task)
  }
  next.tasks = [...tasks.values()]
  const done = [...(to.done ?? []), ...(from.done ?? []).map(renamed)]
  if (done.length) next.done = done.filter((item, index) => done.findIndex(other => other.key === item.key && other.evidenceHash === item.evidenceHash) === index)
  next.answers = [...to.answers, ...from.answers.filter(answer => !to.answers.some(({ questionId }) => questionId === answer.questionId))
    .map(answer => ({ ...answer, sourceId: mapped(answer.sourceId) }))]

  next.briefing = null
  if (toBriefing || fromBriefing) {
    const link = (sourceIds: string[]) => [...new Set(sourceIds.map(mapped))]
    const suggestions: Suggestion[] = [...(toBriefing?.suggestions ?? [])]
    for (const item of (fromBriefing?.suggestions ?? []).map(renamed)) {
      if (!suggestions.some(({ key }) => key === item.key)) suggestions.push({ ...item, sourceIds: link(item.sourceIds) })
    }
    const briefing: Briefing = {
      // 새 자료의 버전과 달라 갱신이 필요한 요약으로 표시된다.
      workId: target.id, revision: to.revision, tasksRevision: to.tasksRevision,
      summary: [...(toBriefing?.summary ?? []), ...(fromBriefing?.summary ?? []).map(item => ({ ...item, sourceIds: link(item.sourceIds) }))],
      suggestions, question: suggestions.length ? null : toBriefing?.question ?? null
    }
    if (!isEmpty(briefing)) next.briefing = briefing
  }
  const written = toBriefing ? to : from
  next.briefingAt = next.briefing ? written.briefingAt : null
  next.mode = next.briefing ? written.mode : null

  // 같은 주제의 시간은 한 번씩만 더한다.
  const spent = new Map<string, number>()
  const [first, second] = newer ? [from.topics, to.topics] : [to.topics, from.topics]
  for (const { name, minutes } of [...(first ?? []), ...(second ?? [])]) spent.set(name, (spent.get(name) ?? 0) + minutes)
  const topics = [...spent].map(([name, minutes]) => ({ name, minutes }))
  if (topics.length) next.topics = topics.slice(0, maxTopics)
  const days = mergeDays(to.days, from.days)
  if (days.length) next.days = days
  return { data: next, newer, mapped, duplicates, droppedTopics: topics.slice(maxTopics).map(({ name }) => name) }
}

/** 날짜별 기록에서 옮기는 주제의 시간만 나눈다. 주제를 모르는 시간은 원래 작업에 남는다. */
function divideDays(days: DayRecord[], leaving: Set<string | undefined>, isMoved: (title: string) => boolean) {
  const moved: DayRecord[] = []
  const left: DayRecord[] = []
  for (const day of days) {
    const topics = day.topics.filter(({ name }) => leaving.has(name))
    const ms = topics.reduce((sum, topic) => sum + topic.ms, 0)
    if (!ms) left.push(day)
    else if (ms >= day.ms) moved.push(day)
    else {
      const { last, ...rest } = day
      const goes = !!last && isMoved(last.title)
      moved.push({ date: day.date, ms, topics, ...(goes && { last }) })
      left.push({ ...rest, ms: day.ms - ms, topics: day.topics.filter(({ name }) => !leaving.has(name)), ...(last && !goes && { last }) })
    }
  }
  return { moved, left }
}

function touch(data: WorkData, before: WorkData[], now: string): WorkData {
  return {
    ...data, updatedAt: now,
    revision: Math.max(...before.map(({ revision }) => revision)) + 1,
    tasksRevision: Math.max(...before.map(({ tasksRevision }) => tasksRevision)) + 1
  }
}

/** remove를 keep에 합친다. 한도를 넘으면 본 지 오래된 자동 기록부터 빼고, 직접 고른 파일은 마지막까지 남긴다. */
export function mergeWorks(keep: Work, remove: Work, { now, hashes }: EditOptions): EditResult & { data: WorkData } {
  const { data, newer, mapped, duplicates, droppedTopics } = combine(keep, remove, hashes)
  const lastActiveAt = [keep.data.lastActiveAt, remove.data.lastActiveAt].filter(value => value !== undefined).sort().at(-1)
  const trail = newer && remove.data.recent?.length
    ? trailOf(remove.data).map(step => ({ ...step, sourceId: mapped(step.sourceId) })) : trailOf(keep.data)
  const joined: WorkData = {
    ...data, origins: [...new Set([...keep.data.origins, ...remove.data.origins])],
    // 한쪽이라도 기록을 멈췄으면 합친 뒤에도 멈춰 둔다.
    paused: keep.data.paused || remove.data.paused, ...(lastActiveAt && { lastActiveAt }),
    // 못 받은 요약은 합친 작업에서 다시 받고, 이미 센 시간은 다시 더하지 않는다.
    ...((keep.data.summaryPending || remove.data.summaryPending) && { summaryPending: true }),
    ...((keep.data.countedUntil || remove.data.countedUntil) && { countedUntil: Math.max(keep.data.countedUntil ?? 0, remove.data.countedUntil ?? 0) })
  }
  if (trail.length) joined.recent = locate(joined, trail)
  const chosen = new Set(joined.files?.map(({ id }) => id))
  const rank = (id: string) => (chosen.has(id) ? 1000 : 0) + (joined.seen?.indexOf(id) ?? -1)
  const gone = [...joined.sources].sort((a, b) => rank(a.id) - rank(b.id)).slice(0, Math.max(0, joined.sources.length - maxSources))
  return {
    data: touch(without(joined, new Set(gone.map(({ id }) => id))), [keep.data, remove.data], now),
    duplicates, dropped: gone.map(({ title }) => title), droppedTopics
  }
}

/** 고른 자료를 옮긴다. 그 자료만 근거로 하는 할 일과 요약 문장은 함께 가고, 여러 자료에 걸친 것은 원래 작업에 남는다. */
export function moveSources(from: Work, sourceIds: string[], to: Work, { now, hashes }: EditOptions): EditResult & { from: WorkData; to: WorkData } {
  const moving = new Set(sourceIds)
  const { data } = from
  const briefing = data.briefing?.workId === from.id ? data.briefing : null
  const goes = (item: { sourceIds: string[] }) => item.sourceIds.length > 0 && item.sourceIds.every(id => moving.has(id))
  const suggestions = briefing?.suggestions.filter(goes) ?? []
  // 다시 요약하면 끝낸 할 일은 제안에서 빠진다. 그때는 근거 지문으로 옮기는 자료의 할 일인지 찾는다.
  const linked = new Set(briefing?.suggestions.map(({ key }) => key))
  const evidence = new Set(hashes ? data.sources.filter(({ id }) => moving.has(id)).flatMap(source => hashes(source.id, source.evidence)) : [])
  const keys = new Set([...suggestions, ...[...data.tasks, ...(data.done ?? [])].filter(item => !linked.has(item.key) && evidence.has(item.evidenceHash))].map(({ key }) => key))
  // 사용 시간은 자료가 아니라 주제마다 있어, 그 주제의 자료가 모두 갈 때만 옮긴다.
  const stay = data.sources.filter(({ id }) => !moving.has(id))
  const leaving = new Set(data.sources.filter(({ id, topic }) => moving.has(id) && !stay.some(source => source.topic === topic)).map(({ topic }) => topic))
  const showed = (source: Source, title: string) => source.title === title || (source.kind === 'app' && source.evidence.split('\n').includes(title))
  const days = divideDays(data.days ?? [], leaving, title =>
    data.sources.some(source => moving.has(source.id) && showed(source, title)) && !stay.some(source => showed(source, title)))

  const part: WorkData = {
    ...without({ ...data, briefing: null }, new Set(stay.map(({ id }) => id))), answers: [], recent: [],
    tasks: data.tasks.filter(({ key }) => keys.has(key)), done: data.done?.filter(({ key }) => keys.has(key)),
    topics: data.topics?.filter(({ name }) => leaving.has(name)), days: days.moved,
    briefing: briefing && { ...briefing, summary: briefing.summary.filter(goes), suggestions, question: null },
    briefingAt: data.briefingAt, mode: data.mode
  }
  const rest = without({
    ...data, tasks: data.tasks.filter(({ key }) => !keys.has(key)),
    ...(data.done && { done: data.done.filter(({ key }) => !keys.has(key)) }),
    ...(data.topics && { topics: data.topics.filter(({ name }) => !leaving.has(name)) }),
    ...(data.days && { days: days.left }),
    briefing: briefing && { ...briefing, suggestions: briefing.suggestions.filter(({ key }) => !keys.has(key)) }
  }, moving)
  const joined = combine(to, { id: from.id, data: part }, hashes)
  if (joined.data.sources.length > maxSources) throw new Error(`옮기면 자료가 ${maxSources}개를 넘어요. 옮길 자료를 줄여 주세요.`)
  if (to.data.recent) joined.data.recent = locate(joined.data, trailOf(to.data))
  return {
    from: touch(rest, [data], now), to: touch(joined.data, [to.data], now),
    duplicates: joined.duplicates, dropped: [], droppedTopics: joined.droppedTopics
  }
}

/** 자동 분류보다 먼저 따를 자료의 이름표. 경로가 들어 있어 Main 밖으로 보내지 않는다. */
export const placeKeys = {
  file: (path: string) => `file:${path.normalize('NFC')}`,
  page: (page: string) => `page:${page}`,
  title: (bundle: string, title: string) => `title:${JSON.stringify([bundle, title])}`
}
// 어느 작업에서나 볼 수 있는 화면은 한 작업에 묶지 않는다.
const common = /^(?:새 탭|새 창|시작 페이지|new tab|new window|start page|untitled|제목 없음|google)$/i

export function placeKeysOf(data: WorkData, sourceIds = data.sources.map(({ id }) => id)) {
  const picked = <T extends { id: string }>(items: T[] = []) => items.filter(({ id }) => sourceIds.includes(id))
  return [
    ...[...picked(data.files), ...picked(data.docs)].map(({ path }) => placeKeys.file(path)),
    ...picked(data.web).map(({ page }) => placeKeys.page(page)),
    ...picked(data.apps).flatMap(({ id, bundle }) => (data.sources.find(source => source.id === id)?.evidence.split('\n') ?? [])
      .filter(title => title.trim() && !common.test(title.trim())).map(title => placeKeys.title(bundle, title)))
  ]
}
