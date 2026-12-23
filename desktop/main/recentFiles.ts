import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import type { FileSuggestion } from '../shared/state'
import { fileExtensions } from './sourceFile'
import { findWindowsRecent } from './windows'

const run = promisify(execFile)
const options = { timeout: 5000, maxBuffer: 16 * 1024 * 1024 }
const maxSuggestions = 5
const day = 24 * 60 * 60 * 1000

export interface RecentFile {
  path: string
  useCount: number
  lastUsedAt: Date | null
  modifiedAt: Date
}

/** 사용자가 직접 관리하지 않는 폴더의 파일은 추천하지 않는다. */
export function isUserFile(home: string, path: string) {
  const inside = relative(home, path)
  const parts = inside.split(sep)
  // Windows에서 드라이브가 다르면 상대 경로로 바꿀 수 없다.
  return !isAbsolute(inside) && parts[0] !== '..' && parts[0] !== 'Library' && parts[0].toLowerCase() !== 'appdata' &&
    !parts.some(part => part.startsWith('.') || part === 'node_modules')
}

/** 운영체제가 이미 기록한 사용 정보만 조회한다. 파일은 열지 않는다. */
async function findRecentFiles(): Promise<RecentFile[]> {
  const home = homedir()
  if (process.platform === 'win32') return (await findWindowsRecent(fileExtensions)).filter(({ path }) => isUserFile(home, path))
  if (process.platform !== 'darwin') return []
  const names = fileExtensions.map(ext => `kMDItemFSName == "*.${ext}"c`).join(' || ')
  const week = '$time.now(-604800)'
  const found = await run('/usr/bin/mdfind', ['-0', '-onlyin', home,
    `(${names}) && (kMDItemLastUsedDate >= ${week} || kMDItemFSContentChangeDate >= ${week})`], options)
  const paths = found.stdout.split('\0').filter(path => path && isUserFile(home, path)).slice(0, 500)
  if (!paths.length) return []

  const { stdout } = await run('/usr/bin/mdls', [
    '-name', 'kMDItemUseCount', '-name', 'kMDItemLastUsedDate', '-name', 'kMDItemFSContentChangeDate', ...paths
  ], options)
  // 파일마다 고른 순서대로 속성이 한 줄씩 나온다. 개수가 다르면 다른 파일의 값과 섞이므로 쓰지 않는다.
  const values = (key: string) => {
    const list = [...stdout.matchAll(new RegExp(`^${key}\\s*= (.*)$`, 'gm'))].map(match => match[1])
    if (list.length !== paths.length) throw new Error('Unexpected metadata')
    return list
  }
  const counts = values('kMDItemUseCount')
  const used = values('kMDItemLastUsedDate')
  const modified = values('kMDItemFSContentChangeDate')
  return paths.map((path, index) => ({
    path,
    useCount: Number(counts[index]) || 0,
    lastUsedAt: used[index] === '(null)' ? null : new Date(used[index]),
    modifiedAt: new Date(modified[index])
  }))
}

// 테스트가 실제 사용자 파일을 조회하지 않도록 바꿔 끼울 수 있게 둔다.
export const fileSearch = { find: findRecentFiles }

const lastActive = ({ lastUsedAt, modifiedAt }: RecentFile) =>
  Math.max(lastUsedAt?.getTime() ?? 0, modifiedAt.getTime())

/** 자주 열수록, 최근에 쓸수록 높다. 오래전에 많이 연 파일이 계속 위에 남지 않게 횟수는 10번까지만 센다. */
export function rank(files: RecentFile[], now: number) {
  const score = (file: RecentFile) =>
    Math.min(file.useCount, 10) + 10 / (1 + Math.max(0, now - lastActive(file)) / day)
  return [...files].sort((a, b) => score(b) - score(a))
}

// 화면에는 경로 대신 임의의 ID를 준다. 같은 파일은 다시 조회해도 ID가 같다.
const idByPath = new Map<string, string>()
const pathById = new Map<string, string>()

export async function suggestFiles(registered: string[], isHidden: (path: string) => boolean = () => false): Promise<FileSuggestion[]> {
  let files: RecentFile[]
  try {
    files = await fileSearch.find()
  } catch {
    // 원래 오류 메시지에는 조회한 경로가 모두 들어 있다.
    throw new Error('자주 쓴 파일을 찾지 못했어요.')
  }
  const known = new Set(registered.map(path => path.normalize('NFC')))
  return rank(files.filter(({ path }) => !known.has(path.normalize('NFC')) && !isHidden(path)), Date.now())
    .slice(0, maxSuggestions)
    .map(({ path, useCount, lastUsedAt, modifiedAt }) => {
      const id = idByPath.get(path) ?? randomUUID()
      idByPath.set(path, id)
      pathById.set(id, path)
      return {
        id, name: basename(path).normalize('NFC'), folder: basename(dirname(path)).normalize('NFC'), useCount,
        lastUsedAt: lastUsedAt?.toISOString() ?? null, modifiedAt: modifiedAt.toISOString()
      }
    })
}

/** 추천한 적 있는 ID만 경로로 바꾼다. */
export function suggestedPaths(ids: unknown): string[] {
  if (!Array.isArray(ids) || !ids.length) throw new Error('파일을 골라 주세요.')
  return ids.map(id => {
    const path = pathById.get(id)
    if (!path) throw new Error('추천한 파일이 아니에요.')
    return path
  })
}
