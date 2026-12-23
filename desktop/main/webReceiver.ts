import { randomInt, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { redactBody } from './excerpts'
import type { Activity } from './activity'

// extension/manifest.json의 key로 정해지는 고정 ID다.
const extensionOrigin = 'chrome-extension://lhdilobahelnlnmfhnmekenhacefdjbk'
const codeMs = 60_000
const maxTries = 5
const maxBody = 16_384
const maxReceipts = 200

/** 확장(extension/rules.mjs)과 같은 규칙으로 로그인, 결제, 계정 주소를 한 번 더 거른다. */
function isSensitive(path: string) {
  try {
    for (let count = 0; count < 4 && path.includes('%'); count++) path = decodeURIComponent(path)
  } catch {
    return true
  }
  return path.includes('%') ||
    /(?:^|[^a-z0-9])(?:log[-_ ]?(?:in|on)|sign[-_ ]?(?:in|up|on)|sso|oauth2?|auth(?:enticate|orize)?|(?:my[-_ ]?)?accounts?|check[-_ ]?out|payments?|billing|passwords?|reset)(?:$|[^a-z0-9])/i.test(path)
}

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
  port?: number
  /** 연결 상태가 바뀌면 화면에 알린다. */
  notify?: () => void
}

/** Chrome 확장이 읽은 화면을 이 PC 안에서만 받는다. 본문 분석을 켠 동안에만 연다. */
export function createWebReceiver({ activity, port = 43127, notify = () => {} }: Options) {
  let server: Server | undefined
  let failed = false
  let code: { value: string; until: number; tries: number } | undefined
  let token: string | undefined
  let run: { id: string; origins: string[]; receipts: Map<string, object> } | undefined
  let revision = 0

  function handle(method: string, path: string, body: Record<string, unknown>): [number, object?] {
    if (path === '/session' && method === 'GET') {
      const recording = !!run && activity.reads()
      if (!recording) run = undefined
      return [200, { workId: 'auto', title: '자동 기록', origins: activity.origins(), sessionId: run?.id ?? null, recording }]
    }
    if (method !== 'POST') return [404]
    if (path === '/start') {
      if (body.workId !== 'auto' || !activity.reads()) return [409]
      const { origins } = body
      if (!Array.isArray(origins) || !origins.length || origins.length > 50 || !origins.every(isOrigin)) return [422]
      // 사용자가 확장에서 고르고 Chrome 권한까지 허용한 사이트다.
      activity.addOrigins(origins)
      run = { id: randomUUID(), origins, receipts: new Map() }
      notify()
      return [200, { sessionId: run.id }]
    }
    if (path !== '/activity' && path !== '/pause') return [404]
    if (!run || body.sessionId !== run.id || (path === '/activity' && !activity.reads())) return [409]
    if (path === '/pause') {
      run = undefined
      notify()
      return [200, { recording: false }]
    }
    if (body.workId !== 'auto') return [409]
    const { eventId, url: address, pageKey, exact, title, excerpt, capturedAt } = body
    let url: URL
    try {
      url = new URL(address as string)
    } catch {
      return [422]
    }
    if (url.protocol !== 'https:' || url.href !== address || url.search || url.hash || url.username || url.password || isSensitive(url.pathname)) return [422]
    if (!run.origins.includes(url.origin) || !activity.origins().includes(url.origin)) return [403]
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
    token = randomUUID()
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
      if (url !== '/pair' && (!token || headers.authorization !== `Bearer ${token}`)) return send(401)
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
    token = undefined
    run = undefined
  }

  return {
    /** 본문 분석 동의에 맞춰 열거나 닫는다. */
    sync() {
      if (activity.status().consented && activity.status().content) open()
      else close()
    },
    close,
    /** 60초 동안 한 번만 쓸 수 있는 코드를 만든다. */
    issueCode() {
      code = { value: String(randomInt(0, 1_000_000)).padStart(6, '0'), until: Date.now() + codeMs, tries: 0 }
      setTimeout(notify, codeMs + 100).unref()
      return code.value
    },
    /** 사이트 허용을 거두면 진행 중인 기록도 끝낸다. */
    endRun() { run = undefined },
    address: () => server?.address(),
    status: () => ({
      code: code && Date.now() < code.until ? code.value : null, connected: !!token, recording: !!run && activity.reads(), failed, origins: activity.origins()
    })
  }
}
