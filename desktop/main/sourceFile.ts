import { createHash } from 'node:crypto'
import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { extname, parse } from 'node:path'

export const fileExtensions = ['md', 'txt', 'csv']
const maxBytes = 256 * 1024
const maxEvidence = 500

/** 링크를 따라간 실제 파일로 종류를 판단한다. 오류에 경로가 들어 있을 수 있어 호출한 쪽에서 바꿔야 한다. */
export function resolveSourcePath(selected: string) {
  const path = realpathSync.native(selected)
  if (!fileExtensions.includes(extname(path).slice(1).toLowerCase())) throw new Error('Unsupported extension')
  // 파이프나 장치 파일은 여는 것만으로 멈출 수 있어 열기 전에 거른다.
  if (!statSync(path).isFile()) throw new Error('Not a file')
  return path
}

function readHead(path: string) {
  const fd = openSync(path, 'r')
  try {
    const buffer = Buffer.alloc(Math.min(fstatSync(fd).size, maxBytes))
    return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0))
  } finally {
    closeSync(fd)
  }
}

function decode(bytes: Uint8Array) {
  // stream은 앞부분만 읽을 때 끝에서 잘린 글자를 오류로 보지 않게 한다.
  const read = (encoding: string) => new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: true })
  try {
    return read('utf-8')
  } catch {
    // 한국어 Excel이 저장한 CSV는 UTF-8이 아닐 수 있다.
    return read('euc-kr')
  }
}

const firstChars = (text: string, count: number) => Array.from(text).slice(0, count).join('')

/** 원문을 보관하지 않고 바뀐 줄을 찾기 위한 줄별 지문. */
export function hashLines(text: string) {
  return text.split('\n').map(line => createHash('sha256').update(line).digest('hex').slice(0, 8))
}

/** 최대 500자를 뽑는다. 긴 파일의 뒤쪽이 바뀌면 첫 줄과 바뀐 곳 주변을 담는다. */
export function excerpt(text: string, before?: string[], after: string[] = []) {
  const head = firstChars(text, maxEvidence)
  if (!before || head === text) return head
  const changed = after.findIndex((hash, index) => hash !== before[index])
  // 끝부분만 지워졌으면 남은 마지막 줄을 보여 준다.
  const at = changed < 0 ? after.length - 1 : changed
  const lines = text.split('\n')
  if (Array.from(lines.slice(0, at + 1).join('\n')).length <= maxEvidence) return head
  // 바뀐 줄의 바로 앞줄까지 담아 맥락을 남긴다. 앞줄이 길면 바뀐 내용이 밀려나므로 끝만 쓴다.
  const context = Array.from(lines[at - 1] ?? '').slice(-100).join('')
  return firstChars([firstChars(lines[0], 100), '…', context, ...lines.slice(at)].join('\n'), maxEvidence)
}

/** 사용자가 고른 파일의 실제 경로, 표시 이름, 내용을 읽는다. 내용은 발췌한 뒤 버린다. */
export function readSourceFile(selected: string, registered = false) {
  try {
    const path = resolveSourcePath(selected)
    // 등록한 뒤 다른 파일을 가리키는 링크로 바뀌었으면 사용자가 고른 파일이 아니므로 읽지 않는다.
    if (registered && path !== selected) throw new Error('Registered file was replaced')
    const text = decode(readHead(path))
    if (text.includes('\0')) throw new Error('Not a text file')
    // macOS 파일 이름은 자모가 분리돼 있을 수 있어 합친다.
    return { path, title: parse(path).name.normalize('NFC'), text: text.replace(/\r\n?/g, '\n').trim() }
  } catch {
    // 원래 오류 메시지에는 경로가 들어 있어 화면으로 전달되지 않게 바꾼다.
    throw new Error('파일을 읽을 수 없어요.')
  }
}
