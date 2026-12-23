import { isCategory, type Category } from '../shared/archive'
import type { Briefing, TaskPatch, WorkState } from '../shared/state'
import { isScroll, type Scroll } from './place'
import { isPlace, type Place } from './places'

export interface WorkData extends Omit<WorkState, 'works' | 'workId'> {
  /** 파일 자료의 실제 경로와 줄별 지문. Main에만 두고 화면에는 보내지 않는다. 이전 버전이 저장한 파일에는 없다. */
  files?: { id: string; path: string; lines?: string[]; /** 자동으로 찾은 파일을 연 앱. */ bundle?: string; /** 다음에 읽는 내용은 변경으로 보지 않고 기준으로만 삼는다. */ skip?: boolean }[]
  /** 앱 자료를 다시 열 때 쓰는 앱 식별자와 브라우저에서 마지막으로 본 주소. 화면에는 보내지 않는다. */
  apps?: { id: string; bundle: string; url?: string; /** 창 제목마다 어느 파일과 주소에서 왔는지. */ from?: { title: string; path?: string; url?: string }[] }[]
  /** 내용을 읽지 않는 문서의 실제 경로, 쓰던 앱, 마지막 위치. */
  docs?: { id: string; path: string; bundle: string; place?: Place; excerptAt?: number }[]
  /** 확장이 읽은 웹페이지의 식별값과 주소. 화면에는 보내지 않는다. */
  web?: { id: string; page: string; origin: string; bundle: string; url?: string; scroll?: Scroll; excerptAt?: number }[]
  /** 자동 기록에서 본 순서의 자료 ID. 자리가 모자라면 앞에서부터 뺀다. */
  seen?: string[]
  /** 이 시각까지의 활동은 쓴 시간에 이미 더했다. */
  countedUntil?: number
  /** 자동 기록을 분류해 저장했지만 요약은 아직 못 받았다. 요약을 저장하면 지운다. */
  summaryPending?: boolean
  /** 완료한 할 일과 완료한 시각. 보관함에만 쓰고 화면의 상태나 서버에는 보내지 않는다. */
  done?: { key: string; evidenceHash: string; action: string; at: string }[]
}
export interface WorkIndex extends Pick<WorkState, 'workId'> {
  version: 1
  /** archivedAt이 있으면 보관한 작업이다. 첫 화면에서 빼고 보관함에만 보인다. */
  works: { id: string; title: string; category?: Category | null; archivedAt?: string }[]
  /** 사용자가 합치거나 옮겨 정한 자료의 자리. 자동 분류보다 먼저 따른다. key에 경로가 있어 화면에는 보내지 않는다. */
  placements?: { key: string; workId: string }[]
  /** 합쳐서 없어진 작업의 ID와 남은 작업의 ID. 늦게 끝난 자동 분류가 옛 ID를 써도 남은 작업을 찾는다. */
  merged?: { from: string; to: string }[]
}

type Check = (value: unknown) => boolean
const isText: Check = value => typeof value === 'string'
const isFlag: Check = value => typeof value === 'boolean'
const isCount: Check = value => Number.isSafeInteger(value) && (value as number) >= 0
const oneOf = (...allowed: unknown[]): Check => value => allowed.includes(value)
const nullable = (check: Check): Check => value => value === null || check(value)
const optional = (check: Check): Check => value => value === undefined || check(value)
const list = (check: Check): Check => value => Array.isArray(value) && value.every(check)
const shape = (fields: Record<string, Check>): Check => value =>
  typeof value === 'object' && value !== null &&
  Object.entries(fields).every(([key, check]) => check((value as Record<string, unknown>)[key]))

// 파일 이름으로 쓰므로 경로 문자와 대문자를 허용하지 않는다.
const isId: Check = value => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value)
const version = { revision: isCount, tasksRevision: isCount }

const checkIndex = shape({
  version: oneOf(1), works: list(shape({ id: isId, title: isText, category: optional(nullable(isCategory)), archivedAt: optional(isText) })), workId: nullable(isText),
  placements: optional(list(shape({ key: isText, workId: isId }))), merged: optional(list(shape({ from: isId, to: isId })))
})

const checkBriefing = shape({
  ...version, workId: isText,
  recentText: optional(nullable(isText)),
  summary: list(shape({ text: isText, sourceIds: list(isText) })),
  suggestions: list(shape({
    key: isText, action: isText, evidenceHash: isText, reason: isText, sourceIds: list(isText)
  })),
  question: nullable(shape({
    id: isText, text: isText, options: list(shape({ sourceId: isText, label: isText }))
  }))
})

const checkData = shape({
  ...version, paused: isFlag, origins: list(isText), updatedAt: nullable(isText),
  recent: optional(list(shape({ sourceId: isText, line: isCount }))),
  sources: list(shape({ id: isText, kind: oneOf('file', 'web', 'app', 'doc'), title: isText, evidence: isText, topic: optional(isText), ext: optional(isText) })),
  topics: optional(list(shape({ name: isText, minutes: isCount }))), seen: optional(list(isText)), summaryPending: optional(isFlag), countedUntil: optional(isCount),
  days: optional(list(shape({
    date: isText, ms: isCount, topics: list(shape({ name: isText, ms: isCount })), last: optional(shape({ title: isText, place: optional(isText), at: isCount }))
  }))),
  files: optional(list(shape({ id: isText, path: isText, lines: optional(list(isText)), bundle: optional(isText), skip: optional(isFlag) }))),
  apps: optional(list(shape({ id: isText, bundle: isText, url: optional(isText), from: optional(list(shape({ title: isText, path: optional(isText), url: optional(isText) }))) }))),
  docs: optional(list(shape({ id: isText, path: isText, bundle: isText, place: optional(isPlace), excerptAt: optional(isCount) }))),
  web: optional(list(shape({ id: isText, page: isText, origin: isText, bundle: isText, url: optional(isText), scroll: optional(isScroll), excerptAt: optional(isCount) }))), lastActiveAt: optional(isText),
  done: optional(list(shape({ key: isText, evidenceHash: isText, action: isText, at: isText }))),
  tasks: list(shape({
    key: isText, action: isText, evidenceHash: isText,
    status: oneOf('open', 'done', 'dismissed'), userEdited: isFlag
  })),
  answers: list(shape({ questionId: isText, sourceId: isText })),
  briefingAt: nullable(isText), mode: oneOf('mock', 'live', null),
  briefing: nullable(checkBriefing)
})

export function isBriefing(value: unknown): value is Briefing {
  return checkBriefing(value)
}

export function isTaskPatch(value: unknown): value is TaskPatch {
  if (!shape({ action: optional(isText), status: optional(oneOf('open', 'done', 'dismissed')) })(value)) return false
  const keys = Object.keys(value as object)
  return keys.length > 0 && keys.every(key => key === 'action' || key === 'status')
}

export function isWorkIndex(value: unknown): value is WorkIndex {
  if (!checkIndex(value)) return false
  const { works } = value as WorkIndex
  return new Set(works.map(({ id }) => id)).size === works.length
}

export function isWorkData(value: unknown): value is WorkData {
  return checkData(value)
}
