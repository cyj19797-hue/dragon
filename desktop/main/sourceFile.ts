import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { parse } from 'node:path'

export const fileExtensions = ['md', 'txt', 'csv']
const maxBytes = 64 * 1024
const maxEvidence = 500

function readHead(path: string) {
  // 파이프나 장치 파일은 여는 것만으로 멈출 수 있어 열기 전에 거른다.
  if (!statSync(path).isFile()) throw new Error('Not a file')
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

/** 사용자가 고른 파일의 실제 경로, 표시 이름, 앞부분 발췌를 읽는다. 원문 전체는 보관하지 않는다. */
export function readSourceFile(selected: string) {
  try {
    // 링크를 따라간 실제 파일로 확장자와 중복을 판단한다.
    const path = realpathSync.native(selected)
    const { name, ext } = parse(path)
    if (!fileExtensions.includes(ext.slice(1).toLowerCase())) throw new Error('Unsupported extension')
    const text = decode(readHead(path))
    if (text.includes('\0')) throw new Error('Not a text file')
    const evidence = Array.from(text.replace(/\r\n?/g, '\n').trim()).slice(0, maxEvidence).join('')
    // macOS 파일 이름은 자모가 분리돼 있을 수 있어 합친다.
    return { path, title: name.normalize('NFC'), evidence }
  } catch {
    // 원래 오류 메시지에는 경로가 들어 있어 화면으로 전달되지 않게 바꾼다.
    throw new Error('파일을 읽을 수 없어요.')
  }
}
