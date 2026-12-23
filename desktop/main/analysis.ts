import { net } from 'electron'
import { randomUUID } from 'node:crypto'
import type { AnalysisError, AnalysisPayload, Briefing, Preview } from '../shared/state'
import { needsRecentAI, withoutExcerpt } from '../shared/recent'
import { redact } from './redact'
import { isBriefing } from './workSchema'
import { evidenceHashes, type WorkStore } from './workStore'

const maxText = 500
const maxBody = 64 * 1024
const timeoutMs = 25_000
const messages = {
  UNAUTHORIZED: '인증을 갱신해 주세요.',
  INVALID_INPUT: '자료를 다시 선택해 주세요.',
  RATE_LIMITED: '잠시 기다린 뒤 다시 시도해 주세요.',
  INVALID_MODEL_OUTPUT: '다시 분석해 주세요.',
  AI_UNAVAILABLE: 'AI를 사용할 수 없어요. 잠시 후 다시 시도해 주세요.',
  TIMEOUT: '분석 시간이 초과됐어요. 나중에 다시 시도해 주세요.',
  OUTDATED: '기록이 바뀌었어요. 보낼 내용을 다시 확인해 주세요.',
  SAVE_FAILED: '분석 결과를 저장하지 못했어요. 저장 공간을 확인해 주세요.'
}
type Code = keyof typeof messages
const codeByStatus: Record<number, Code> = {
  401: 'UNAUTHORIZED', 422: 'INVALID_INPUT', 429: 'RATE_LIMITED', 502: 'INVALID_MODEL_OUTPUT', 504: 'TIMEOUT'
}
const fail = (code: Code): AnalysisError => ({ error: { code, message: messages[code] } })
const clip = (text: string) => Array.from(redact(text).trim()).slice(0, maxText).join('')

export interface ServerConfig {
  url: string
  token: string
}

/** 토큰과 자료를 보내므로 HTTPS만 쓴다. 개발용으로 이 PC의 서버만 예외로 둔다. */
function endpoint(base: string, path: string) {
  const url = new URL(path, base)
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !local) throw new Error('HTTPS 주소가 필요해요.')
  return url.href
}

/** 형식이 맞아도 보내지 않은 자료를 근거로 들거나 버전이 다르면 쓰지 않는다. */
function checkBriefing(value: unknown, payload: AnalysisPayload): Briefing | null {
  if (!isBriefing(value)) return null
  const { workId, revision, tasksRevision, summary, suggestions, question } = value
  if (workId !== payload.workId || revision !== payload.revision || tasksRevision !== payload.tasksRevision) return null
  const sent = new Set(payload.sources.map(({ id }) => id))
  const grounded = (ids: string[]) => ids.length > 0 && new Set(ids).size === ids.length && ids.every(id => sent.has(id))
  const filled = (...texts: string[]) => texts.every(text => text.trim() && Array.from(text).length <= maxText)
  if (summary.length < 1 || summary.length > 3 || suggestions.length > 3) return null
  if (!summary.every(item => grounded(item.sourceIds) && filled(item.text))) return null
  if (!suggestions.every(item => grounded(item.sourceIds) && filled(item.key, item.evidenceHash, item.action, item.reason))) return null
  if (new Set(suggestions.map(({ key }) => key)).size !== suggestions.length) return null
  if (question && (suggestions.length || !filled(question.id, question.text) ||
    !grounded(question.options.map(({ sourceId }) => sourceId)) || !question.options.every(({ label }) => filled(label)))) return null
  // 약속하지 않은 필드는 저장하지 않는다.
  return {
    workId, revision, tasksRevision,
    ...(payload.recent?.length && value.recentText?.trim() && Array.from(value.recentText).length <= 80
      ? { recentText: value.recentText.trim() } : {}),
    summary: summary.map(({ text, sourceIds }) => ({ text, sourceIds })),
    suggestions: suggestions.map(({ key, evidenceHash, action, reason, sourceIds }) => ({ key, evidenceHash, action, reason, sourceIds })),
    question: question && {
      id: question.id, text: question.text, options: question.options.map(({ sourceId, label }) => ({ sourceId, label }))
    }
  }
}

export function createAnalysis(getStore: () => WorkStore, getConfig: () => ServerConfig, readsContent: () => boolean = () => true, getRules: () => unknown = () => null) {
  // 만든 뒤 기록 제외 목록이 바뀐 요청은 작업의 버전이 같아도 보내거나 저장하지 않는다.
  const rulesOf = new WeakMap<AnalysisPayload, string>()
  const rules = () => JSON.stringify(getRules())
  // 마지막 미리보기만 보낼 수 있다. 보여 준 내용과 보내는 내용이 같도록 payload를 Main에 둔다.
  let pending: Preview | undefined
  // 먼저 보낸 분석이 나중에 끝나도 그사이 저장된 새 결과를 덮지 않게 보낸 순서를 센다.
  let sent = 0
  const savedOrder = new Map<string, number>()

  function build(target: unknown, sourceIds: unknown): AnalysisPayload {
    const { id, title, data } = getStore().getWork(target)
    if (!Array.isArray(sourceIds) || !sourceIds.length) throw new Error('보낼 자료를 골라 주세요.')
    // 기록에서 제외한 앱, 사이트, 폴더의 자료는 고르더라도 보내지 않는다.
    const hidden = getStore().hiddenSources(id)
    const sources = data.sources.filter(source => sourceIds.includes(source.id) && !hidden.has(source.id))
    if (sources.length !== new Set(sourceIds).size) throw new Error('등록된 자료가 아니에요.')
    const picked = new Set(sources.map(source => source.id))
    // 본문 분석 동의를 거뒀으면 전에 저장한 발췌도 보내지 않는다.
    const unread = new Set(readsContent() ? [] : [...(data.docs ?? []), ...(data.web ?? [])].map(item => item.id))
    // 할 일은 어느 자료에서 나왔는지 저장하지 않는다. 제외한 자료가 있으면 보내도 되는 자료에서 나온 것이 확실한 할 일만 보낸다.
    const suggested = new Map(data.briefing?.suggestions.map(({ key, sourceIds }) => [key, sourceIds]))
    const visible = new Set(hidden.size ? data.sources.filter(source => !hidden.has(source.id)).flatMap(source => evidenceHashes(source.id, source.evidence)) : [])
    const canSend = ({ key, evidenceHash }: { key: string; evidenceHash: string }) => !hidden.size ||
      (suggested.has(key) ? !suggested.get(key)!.some(source => hidden.has(source)) : visible.has(evidenceHash))
    const payload: AnalysisPayload = {
      workId: id, revision: data.revision, tasksRevision: data.tasksRevision, title: clip(title) || '제목 없음',
      sources: sources.map(source => ({
        id: source.id, kind: source.kind, title: clip(source.title) || '제목 없음', evidence: clip(unread.has(source.id) ? withoutExcerpt(source.evidence) : source.evidence)
      })),
      tasks: data.tasks.filter(canSend).map(({ key, action, evidenceHash, status, userEdited }) =>
        ({ key, action: clip(action), evidenceHash, status, userEdited })),
      answers: data.answers.filter(({ sourceId }) => picked.has(sourceId))
        .map(({ questionId, sourceId }) => ({ questionId, sourceId }))
    }
    // 일부 자료만 보낼 때 중간 단계를 생략해 잘못된 순서를 만들지 않는다.
    if (needsRecentAI({ sources: payload.sources, recent: data.recent })) payload.recent = data.recent
    if (Buffer.byteLength(JSON.stringify(payload)) > maxBody) throw new Error('보낼 내용이 너무 많아요. 자료를 줄여 주세요.')
    rulesOf.set(payload, rules())
    return payload
  }

  function preview(target: unknown, sourceIds: unknown): Preview {
    pending = undefined
    pending = { previewId: randomUUID(), payload: build(target, sourceIds) }
    return pending
  }

  /** 서버에 보내고 응답 본문을 읽는다. 오류 객체에는 서버 주소가 들어 있을 수 있어 종류만 구분한다. */
  async function post(path: string, value: unknown): Promise<{ body: unknown; mode: 'mock' | 'live' } | AnalysisError> {
    const { url, token } = getConfig()
    if (!token) return fail('UNAUTHORIZED')
    try {
      const response = await net.fetch(endpoint(url, path), {
        method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(value), signal: AbortSignal.timeout(timeoutMs)
      })
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('Retry-After'))
        if (Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 60) {
          return { error: { ...fail('RATE_LIMITED').error, retryAfter } }
        }
      }
      if (response.status !== 200) return fail(codeByStatus[response.status] ?? 'AI_UNAVAILABLE')
      const mode = response.headers.get('X-Briefing-Mode')
      const text = await response.text()
      // 고정 응답인지 실제 AI인지 모르면 구분해 표시할 수 없으므로 쓰지 않는다.
      if (mode !== 'mock' && mode !== 'live') return fail('INVALID_MODEL_OUTPUT')
      try {
        return { body: JSON.parse(text) as unknown, mode }
      } catch {
        return fail('INVALID_MODEL_OUTPUT')
      }
    } catch (error) {
      return fail(error instanceof Error && error.name === 'TimeoutError' ? 'TIMEOUT' : 'AI_UNAVAILABLE')
    }
  }

  const isCurrent = (payload: AnalysisPayload) => {
    const { workId, revision, tasksRevision } = payload
    if (rulesOf.get(payload) !== rules()) return false
    try {
      const { data } = getStore().getWork(workId)
      return data.revision === revision && data.tasksRevision === tasksRevision
    } catch {
      return false
    }
  }

  /** 사용자가 승인한 미리보기를 한 번만 보낸다. 실패하면 이전 요약을 그대로 둔다. */
  async function analyze(previewId: unknown): Promise<Briefing | AnalysisError> {
    if (!pending || pending.previewId !== previewId) return fail('OUTDATED')
    const { payload } = pending
    pending = undefined
    return send(payload)
  }

  async function send(payload: AnalysisPayload): Promise<Briefing | AnalysisError> {
    if (!isCurrent(payload)) return fail('OUTDATED')
    const order = ++sent
    const response = await post('/api/briefing', payload)
    if ('error' in response) return response
    const { mode } = response
    const briefing = checkBriefing(response.body, payload)
    if (!briefing) return fail('INVALID_MODEL_OUTPUT')
    // 기다리는 동안 자료나 할 일이 바뀌었거나 작업이 지워졌으면 늦은 응답이다.
    if (!isCurrent(payload) || (savedOrder.get(payload.workId) ?? 0) > order) return fail('OUTDATED')
    try {
      getStore().saveBriefing(briefing, mode)
      savedOrder.set(payload.workId, order)
    } catch {
      return fail('SAVE_FAILED')
    }
    return briefing
  }

  /** 자동 기록에 동의한 작업을 확인 화면 없이 분석한다. 자료를 가리는 규칙은 같다. */
  async function analyzeWork(workId: string) {
    let payload: AnalysisPayload
    try {
      const hidden = getStore().hiddenSources(workId)
      payload = build(workId, getStore().getWork(workId).data.sources.map(({ id }) => id).filter(id => !hidden.has(id)))
    } catch {
      return fail('INVALID_INPUT')
    }
    return send(payload)
  }

  return { preview, analyze, analyzeWork, group: (body: unknown) => post('/api/activity-groups', body), categorize: (body: unknown) => post('/api/categories', body) }
}
