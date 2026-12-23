import { redact } from './redact'
import type { PdfLine, PdfReader } from './pdfText'

const maxTopic = 120
const maxRecent = 300
const minPage = 40
export const maxTopicExcerpt = 150

const clip = (text: string, count: number) => {
  const chars = Array.from(text)
  return chars.length > count ? chars.slice(0, count - 1).join('').trimEnd() + '…' : text
}
// 어떤 PDF 글꼴은 공백을 제어 문자로 내보낸다.
const flat = (text: string) => text.normalize('NFC').replace(/[\s\p{Cc}\p{Cf}\ufffd]+/gu, ' ').trim()

// 본문에는 제목보다 개인정보가 많다. 주소와 인증정보에 더해 연락처와 번호도 가린다.
const personal = [
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu,
  /(?<!\d)\d{6}\s?-\s?[1-8]\d{6}(?!\d)/g,
  /(?<!\d)(?:\d{4}[ -]){3}\d{4}(?!\d)/g,
  /(?<!\d)(?:\+82[ -]?)?0?1[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g,
  /(?<!\d)0\d{1,2}[ .)-]{1,2}\d{3,4}[ .-]\d{4}(?!\d)/g,
  /(?:학번|주민(?:등록)?번호|계좌(?:번호)?|카드번호|student id)\s*[:：]?\s*[\d-]{6,}/giu
]
/** 본문을 저장하거나 보내기 전에 가린다. */
export const redactBody = (text: string) => redact(personal.reduce((result, pattern) => result.replace(pattern, '[가림]'), flat(text)))

export interface Excerpt {
  /** 근거에 넣을 줄. 앞에 '첫 쪽:', '23쪽:', '본문:'이 붙는다. */
  lines: string[]
  /** 분류 요청에 넣을 짧은 글. */
  topic: string
}

/** 가장 큰 글자를 제목으로 보고 나머지를 이어 붙인다. */
function outline(lines: PdfLine[]) {
  const useful = lines.map(line => ({ ...line, text: redactBody(line.text) })).filter(({ text }) => /\p{L}/u.test(text.replaceAll('[가림]', '')))
  const largest = Math.max(0, ...useful.map(({ size }) => size))
  const from = useful.findIndex(({ size }) => size >= largest * 0.95)
  let to = from
  while (to + 1 < useful.length && to - from < 2 && useful[to + 1].size >= largest * 0.95 && largest > useful[useful.length - 1].size) to += 1
  const heading = clip(useful.slice(from, to + 1).map(({ text }) => text).join(' '), 80)
  return { heading, body: useful.filter((_, index) => index < from || index > to).map(({ text }) => text).join(' ') }
}
const length = (lines?: PdfLine[]) => lines?.reduce((sum, { text }) => sum + text.length, 0) ?? 0

/** 첫 쪽에서 주제를, 마지막으로 본 쪽에서 최근 내용을 뽑는다. 쪽을 모르면 첫 쪽만 쓰고 마지막 위치라고 하지 않는다. */
export async function excerptPdf(read: PdfReader['read'], path: string, page?: number): Promise<Excerpt | undefined> {
  const found = await read(path, page && page !== 1 ? [1, page] : [1])
  if (!found) return undefined
  // 표지가 그림이면 다음 쪽에서 주제를 찾는다.
  const cover = length(found.pages[1]) >= 4 ? 1 : 2
  const at = page && page <= found.count ? page : undefined
  const near = at && length(found.pages[at]) < minPage ? [at - 1, at + 1].filter(number => number > 1 && number <= found.count) : []
  const wanted = [...new Set([...(cover === 2 && found.count > 1 ? [2] : []), ...near])]
  const extra = wanted.length ? await read(path, wanted) : undefined
  const pages = { ...found.pages, ...extra?.pages }

  const lines: string[] = []
  const topics: string[] = []
  const join = (...parts: string[]) => parts.filter(Boolean).join(' · ')
  const first = outline(pages[cover] ?? [])
  if (first.heading && cover !== at) {
    lines.push(`${cover === 1 ? '첫 쪽' : '2쪽'}: ${clip(join(first.heading, first.body), maxTopic)}`)
    topics.push(clip(join(first.heading, first.body), at ? 80 : maxTopicExcerpt))
  }
  if (at) {
    const last = outline(pages[at] ?? [])
    if (last.heading) {
      lines.push(`${at}쪽: ${last.heading}`)
      topics.push(join(last.heading, last.body))
      let body = last.body
      for (const number of near) if (number !== cover) body = join(body, outline(pages[number] ?? []).heading && `${number}쪽 ${outline(pages[number]).heading}`)
      if (body) lines.push(clip(body, maxRecent - last.heading.length))
    }
  }
  return lines.length ? { lines, topic: clip(topics.join(' / '), maxTopicExcerpt) } : undefined
}

/** 확장이 보낸 화면 글을 근거 줄로 바꾼다. */
export function excerptPage(text: string): Excerpt | undefined {
  const body = redactBody(text)
  return /\p{L}/u.test(body.replaceAll('[가림]', '')) ? { lines: [`본문: ${clip(body, maxRecent)}`], topic: clip(body, maxTopicExcerpt) } : undefined
}
