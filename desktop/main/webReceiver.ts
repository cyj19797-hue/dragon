import { createHash, randomInt, randomUUID } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { redactBody } from './excerpts'
import type { Activity } from './activity'
import { isScroll, type Scroll } from './place'
import { isSensitiveHost, isSensitivePath } from './webAddress'
import { writeJson } from './workStore'

// extension/manifest.json의 key로 정해지는 고정 ID다.
const extensionOrigin = 'chrome-extension://lhdilobahelnlnmfhnmekenhacefdjbk'
const codeMs = 60_000
const maxTries = 5
const maxBody = 16_384
const maxReceipts = 200
const maxRestores = 20

const hash = (text: string) => createHash('sha256').update(text).digest('hex')

const isOrigin = (value: unknown): value is string => {
  try {
    const url = new URL(value as string)
    return url.protocol === 'https:' && url.origin === value && !url.hostname.includes('*')
  } catch {
    return false
  }
}

interface Options {
  activity: Activity
  /** 다시 켜도 연결을 이어 가기 위한 파일. 토큰은 지문만 둔다. */
  file?: string
  port?: number
  /** 연결 상태가 바뀌면 화면에 알린다. */
  notify?: () => void
}

/** Chrome 확장이 읽은 화면을 이 PC 안에서만 받는다. 본문 분석을 켠 동안에만 연다. */
export function createWebReceiver({ activity, file, port = 43127, notify = () => {} }: Options) {
  let server: Server | undefined
  let failed = false
  let code: { value: string; until: number; tries: number } | undefined
  let tokenHash: string | undefined
  let run: { id: string; origins: string[]; all: boolean; receipts: Map<string, object> } | undefined
  if (file) {
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { tokenHash?: unknown; run?: { id?: unknown; origins?: unknown; all?: unknown } | null }
      if (typeof saved.tokenHash === 'string') tokenHash = saved.tokenHash
      const { id, origins, all } = saved.run ?? {}
      if (tokenHash && typeof id === 'string' && Array.isArray(origins) && origins.every(isOrigin)) run = { id, origins, all: all === true, receipts: new Map() }
    } catch { /* 없거나 손상됐으면 다시 연결한다. */ }
  }
  function remember() {
    if (!file) return
    try {
      if (tokenHash) writeJson(file, { tokenHash, run: run ? { id: run.id, origins: run.origins, all: run.all } : null })
      else rmSync(file, { force: true })
    } catch {
      console.warn('Chrome 연결을 저장하지 못했어요. 다시 켜면 새로 연결해야 해요.')
    }
  }
  let revision = 0
  let restores: (Scroll & { id: string; pageKey: string; until: number })[] = []

  function handle(method: string, path: string, body: Record<string, unknown>): [number, object?] {
    if (path === '/session' && method === 'GET') {
      const recording = !!run && activity.reads()
      return [200, {
        workId: 'auto', title: '자동 기록', origins: activity.origins(), all: activity.allSites(), sessionId: run?.id ?? null, recording,
        restores: restores.filter(({ until }) => until > Date.now()).map(({ id, pageKey, y, height }) => ({ id, pageKey, y, height })),
        run: run ? { origins: run.origins, all: run.all } : null
      }]
    }
    if (method !== 'POST') return [404]
    if (path === '/start') {
      if (body.workId !== 'auto' || !activity.reads()) return [409]
      const { origins } = body
      const all = body.all === true
      if (!Array.isArray(origins) || !(all || origins.length) || origins.length > 50 || !origins.every(isOrigin)) return [422]
      // 사용자가 확장에서 고르고 Chrome 권한까지 허용한 사이트다.
      activity.addOrigins(origins, all)
      run = { id: randomUUID(), origins, all, receipts: new Map() }
      remember()
      notify()
      return [200, { sessionId: run.id }]
    }
    if (path !== '/activity' && path !== '/place' && path !== '/pause') return [404]
    if (!run || body.sessionId !== run.id || (path !== '/pause' && !activity.reads())) return [409]
    if (path === '/pause') {
      run = undefined
      remember()
      notify()
      return [200, { recording: false }]
    }
    if (body.workId !== 'auto') return [409]
    if (path === '/place') {
      const { origin, pageKey, y, height } = body
      if (!isOrigin(origin) || typeof pageKey !== 'string' || !/^[a-f0-9]{32}$/.test(pageKey) || !isScroll({ y, height })) return [422]
      const chosen = run.origins.includes(origin) && activity.origins().includes(origin)
      if (!chosen && !(run.all && activity.allSites())) return [403]
      if (!chosen && isSensitiveHost(new URL(origin).hostname)) return [422]
      activity.addPlace({ id: pageKey, origin, y: y as number, height: height as number })
      return [200, {}]
    }
    const { eventId, url: address, pageKey, exact, title, excerpt, capturedAt } = body
    let url: URL
    try {
      url = new URL(address as string)
    } catch {
      return [422]
    }
    if (url.protocol !== 'https:' || url.href !== address || url.search || url.hash || url.username || url.password || isSensitivePath(url.pathname)) return [422]
    const chosen = run.origins.includes(url.origin) && activity.origins().includes(url.origin)
    if (!chosen && !(run.all && activity.allSites())) return [403]
    if (!chosen && isSensitiveHost(url.hostname)) return [422]
    if (typeof eventId !== 'string' || !eventId || eventId.length > 100 || typeof pageKey !== 'string' || !/^[a-f0-9]{32}$/.test(pageKey) ||
      typeof title !== 'string' || title.length > 300 || typeof excerpt !== 'string' || !excerpt.trim() || excerpt.length > 500 ||
      typeof capturedAt !== 'string' || !(Math.abs(Date.parse(capturedAt) - Date.now()) < 60_000)) return [422]
    const known = run.receipts.get(eventId)
    if (known) return [200, known]
    // 가린 글만 저장한다.
    if (!activity.addPage({ id: pageKey, origin: url.origin, title, excerpt: redactBody(excerpt), ...(exact === true && { url: url.href }) })) return [422]
    const receipt = { sourceId: pageKey, revision: ++revision }
    run.receipts.set(eventId, receipt)
    if (run.receipts.size > maxReceipts) run.receipts.delete(run.receipts.keys().next().value!)
    return [200, receipt]
  }

  function pair(value: unknown): [number, object?] {
    if (!code || Date.now() >= code.until || code.tries++ >= maxTries || value !== code.value) return [401]
    code = undefined
    run = undefined
    const token = randomUUID()
    tokenHash = hash(token)
    remember()
    notify()
    return [200, { token }]
  }

  function open() {
    if (server) return
    const next = createServer((request, response) => {
      const { method = '', url = '', headers } = request
      const send = (status: number, body: object = {}) => {
        response.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': extensionOrigin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type'
        })
        response.end(JSON.stringify(body))
      }
      // 웹페이지나 다른 확장이 보낸 요청은 받지 않는다. GET에는 Origin이 없어 토큰으로 확인한다.
      if (headers.host !== `127.0.0.1:${(next.address() as { port: number } | null)?.port}`) return send(403)
      if (headers.origin !== extensionOrigin && (headers.origin || method !== 'GET')) return send(403)
      if (method === 'OPTIONS') return send(204)
      if (url !== '/pair' && (!tokenHash || hash(headers.authorization?.replace(/^Bearer /, '') ?? '') !== tokenHash)) return send(401)
      const chunks: Buffer[] = []
      let size = 0
      request.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size <= maxBody) chunks.push(chunk)
      })
      request.on('error', () => {})
      request.on('end', () => {
        try {
          const body: unknown = method === 'POST' ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
          if (size > maxBody || typeof body !== 'object' || body === null || Array.isArray(body)) return send(422)
          const fields = body as Record<string, unknown>
          const [status, result] = url === '/pair' && method === 'POST' ? pair(fields.code) : handle(method, url, fields)
          send(status, result)
        } catch (error) {
          send(error instanceof SyntaxError ? 422 : 500)
        }
      })
    })
    next.requestTimeout = 5000
    next.on('error', () => {
      if (server !== next) return
      server = undefined
      failed = true
      notify()
    })
    failed = false
    server = next
    next.listen(port, '127.0.0.1', notify)
  }

  function close() {
    server?.close()
    server?.closeAllConnections()
    server = undefined
    failed = false
    code = undefined
  }

  /** 연결을 끊는다. 다시 쓰려면 새 코드가 필요하다. */
  function forget() {
    close()
    tokenHash = undefined
    run = undefined
    remember()
  }

  return {
    /** 본문 분석 동의에 맞춰 열거나 닫는다. */
    sync() {
      if (activity.status().consented && activity.status().content) open()
      else forget()
    },
    close,
    /** 60초 동안 한 번만 쓸 수 있는 코드를 만든다. */
    issueCode() {
      code = { value: String(randomInt(0, 1_000_000)).padStart(6, '0'), until: Date.now() + codeMs, tries: 0 }
      setTimeout(notify, codeMs + 100).unref()
      return code.value
    },
    /** 곧 열 페이지를 마지막으로 보던 위치로 내려 달라고 확장에 부탁한다. */
    restore(pageKey: string, { y, height }: Scroll) {
      restores = [...restores.filter(item => item.pageKey !== pageKey), { id: randomUUID(), pageKey, y, height, until: Date.now() + 30_000 }].slice(-maxRestores)
    },
    /** 사이트 허용을 거두면 진행 중인 기록도 끝낸다. */
    endRun() {
      run = undefined
      remember()
    },
    address: () => server?.address(),
    status: () => ({
      code: code && Date.now() < code.until ? code.value : null, connected: !!tokenHash, recording: !!run && activity.reads(), failed, origins: activity.origins(), all: activity.allSites()
    })
  }
}
