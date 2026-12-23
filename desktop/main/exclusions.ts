import { realpathSync } from 'node:fs'
import { sep } from 'node:path'
import { domainToASCII, domainToUnicode } from 'node:url'

/** 사용자가 고른 기록 제외 목록. 폴더 경로는 Main에만 둔다. */
export interface Exclusions {
  apps: { bundle: string; name: string }[]
  /** 소문자 ASCII 도메인. 하위 도메인도 함께 뺀다. */
  sites: string[]
  folders: string[]
}
export interface Target {
  bundle?: string
  path?: string
  /** 전체 주소나 origin. */
  url?: string
}

const maxItems = 100
const isText = (value: unknown): value is string => typeof value === 'string' && !!value

/** 저장된 값에서 쓸 수 있는 항목만 남긴다. 하나가 손상됐다고 나머지 제외까지 풀지 않는다. */
export function readExclusions(value: unknown): Exclusions {
  const { apps, sites, folders } = (value ?? {}) as Partial<Record<keyof Exclusions, unknown>>
  const list = (items: unknown): unknown[] => Array.isArray(items) ? items : []
  return {
    apps: (list(apps) as { bundle?: unknown; name?: unknown }[]).flatMap(app => isText(app?.bundle) ? [{ bundle: app.bundle, name: isText(app.name) ? app.name : app.bundle }] : []),
    sites: list(sites).flatMap(site => siteOf(site) ?? []), folders: list(folders).filter(isText)
  }
}

/** 입력한 주소나 도메인을 비교할 도메인으로 바꾼다. 'https://www.youtube.com/watch'는 'youtube.com'이 된다. */
export function siteOf(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 2000 || /\s/.test(text)) return undefined
  try {
    const { hostname } = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`)
    const site = hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')
    return site.includes('.') && domainToASCII(site) ? site : undefined
  } catch {
    return undefined
  }
}

/** 주소창에는 한글 도메인이 그대로 보여 두 표기를 모두 비교한다. */
export const siteNames = (sites: string[]) => [...new Set(sites.flatMap(site => [site, domainToUnicode(site)]))]
export const siteLabel = (site: string) => domainToUnicode(site) || site

function onSite(address: string, sites: string[]) {
  const site = siteOf(address)
  return !!site && sites.some(item => site === item || site.endsWith(`.${item}`))
}

const same = (path: string) => process.platform === 'linux' ? path.normalize('NFC') : path.normalize('NFC').toLowerCase()

/** 바로 가기나 짧은 이름으로 열어도 실제 위치로 비교한다. */
function inFolder(path: string, folders: string[]) {
  const paths = [path]
  try {
    paths.push(realpathSync.native(path))
  } catch { /* 옮기거나 지운 파일은 적힌 경로로만 비교한다. */ }
  return folders.some(folder => {
    const root = same(folder.endsWith(sep) ? folder : folder + sep)
    return paths.some(item => same(item).startsWith(root) || same(item) + sep === root)
  })
}

export function isExcluded({ apps, sites, folders }: Exclusions, { bundle, path, url }: Target) {
  return (!!bundle && apps.some(app => app.bundle === bundle)) || (!!url && sites.length > 0 && onSite(url, sites)) ||
    (!!path && folders.length > 0 && inFolder(path, folders))
}

const isSame = <T>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b)

export function withExclusion(rules: Exclusions, kind: keyof Exclusions, item: string | Exclusions['apps'][number]): Exclusions {
  const items = rules[kind] as unknown[]
  if (items.some(known => isSame(known, item))) return rules
  if (items.length >= maxItems) throw new Error(`제외 목록은 종류마다 ${maxItems}개까지 등록할 수 있어요.`)
  return { ...rules, [kind]: [...items, item] }
}

export function withoutExclusion(rules: Exclusions, kind: keyof Exclusions, item: string | Exclusions['apps'][number]): Exclusions {
  return { ...rules, [kind]: (rules[kind] as unknown[]).filter(known => !isSame(known, item)) }
}
