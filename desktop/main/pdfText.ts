import { utilityProcess, type UtilityProcess } from 'electron'
import { statSync } from 'node:fs'
import { join } from 'node:path'

export interface PdfLine {
  text: string
  /** 글자 크기. 제목을 찾는 데 쓴다. */
  size: number
}
export interface PdfPages {
  count: number
  /** 쪽 번호별 글. 요청하지 않았거나 없는 쪽은 들어 있지 않다. */
  pages: Record<number, PdfLine[]>
}

const maxBytes = 100 * 1024 * 1024
const timeoutMs = 8000
const idleMs = 30_000
const maxCached = 100

/** 필요한 쪽의 글만 읽는다. 암호가 걸렸거나 손상됐거나 너무 크면 undefined다. 읽은 글은 메모리에만 둔다. */
export function createPdfReader() {
  let child: UtilityProcess | undefined
  let idle: NodeJS.Timeout | undefined
  let nextId = 0
  let queue: Promise<unknown> = Promise.resolve()
  const cache = new Map<string, { count: number; lines: PdfLine[] | undefined }>()
  let generation = 0

  function stop() {
    clearTimeout(idle)
    child?.kill()
    child = undefined
  }

  function ask(path: string, pages: number[]) {
    return new Promise<PdfPages | undefined>(resolve => {
      clearTimeout(idle)
      const id = ++nextId
      const worker = child ??= utilityProcess.fork(join(__dirname, 'pdfWorker.js'), [], { serviceName: 'ieoon-pdf', stdio: 'ignore' })
      const done = (result?: PdfPages, broken = false) => {
        clearTimeout(timer)
        worker.off('message', receive)
        worker.off('exit', exited)
        if (broken && child === worker) stop()
        else idle = setTimeout(stop, idleMs)
        resolve(result)
      }
      const receive = (message: { id: number; result?: PdfPages }) => { if (message.id === id) done(message.result) }
      const exited = () => done(undefined, true)
      const timer = setTimeout(() => done(undefined, true), timeoutMs)
      worker.on('message', receive)
      worker.on('exit', exited)
      worker.postMessage({ id, path, pages })
    })
  }

  async function load(path: string, pages: number[]): Promise<PdfPages | undefined> {
    const started = generation
    const stamp = () => {
      const { size, mtimeMs, ino } = statSync(path)
      return { size, version: JSON.stringify([path, ino, size, mtimeMs]) }
    }
    try {
      const { size, version } = stamp()
      if (size > maxBytes) return undefined
      const key = (page: number) => JSON.stringify([version, page])
      const missing = pages.filter(page => !cache.has(key(page)))
      if (missing.length) {
        const result = await ask(path, missing)
        // 읽는 사이에 저장된 파일은 앞뒤 내용이 섞였을 수 있다.
        if (!result || started !== generation || stamp().version !== version) return undefined
        for (const page of missing) cache.set(key(page), { count: result.count, lines: result.pages[page] })
      }
      const found: PdfPages = { count: 0, pages: {} }
      for (const page of pages) {
        const item = cache.get(key(page))!
        found.count = item.count
        if (item.lines) found.pages[page] = item.lines
      }
      while (cache.size > maxCached) cache.delete(cache.keys().next().value!)
      return found
    } catch {
      return undefined
    }
  }

  return {
    /** 같은 버전의 같은 쪽은 다시 읽지 않는다. */
    read(path: string, pages: number[]) {
      const result = queue.then(() => load(path, pages))
      queue = result
      return result
    },
    /** 동의를 거두거나 기록을 지우면 읽어 둔 글도 버린다. */
    clear() {
      generation += 1
      cache.clear()
      stop()
    }
  }
}
export type PdfReader = ReturnType<typeof createPdfReader>
