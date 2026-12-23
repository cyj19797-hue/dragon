import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { isExcluded, readExclusions, siteNames, withExclusion, withoutExclusion, type Exclusions, type Target } from './exclusions'
import { findImported, isPlace, readPlace, splitPlace, type Place } from './places'
import { isScroll, type Scroll } from './place'
import { redact } from './redact'
import { pageKeyOf, readChromeAddress } from './webAddress'
import { readWindowsFront } from './windows'
import { writeJson } from './workStore'

const run = promisify(execFile)
const sampleMs = 5000
const idleSeconds = 90
const keepMs = 7 * 24 * 60 * 60 * 1000
const maxEntries = 1000
const maxPages = 500
// 확장은 Chrome에서만 지원한다.
const chrome = /google\.chrome|win\.chrome/i

export interface Sample {
  app: string
  bundle: string
  title: string
  /** 창이 연 파일의 실제 경로. Main 밖으로 보내지 않는다. */
  path?: string
  /** 문서에서 보던 곳. */
  place?: Place
  /** 확장이 읽은 웹페이지의 식별값. */
  page?: string
  /** 브라우저에서 보던 주소. 다시 열 때만 쓰고 Main 밖으로 보내지 않는다. */
  url?: string
  /** 제외한 사이트가 아닌 것을 확인했는지. 저장하지 않는다. */
  siteChecked?: boolean
}
/** 확장이 허용된 사이트에서 읽은 화면. 이 PC에만 둔다. */
export interface Page {
  id: string
  origin: string
  title: string
  excerpt: string
  /** 마지막으로 보던 스크롤 위치와 그때의 페이지 길이. */
  scroll?: Scroll
  /** 물음표 뒤가 없어 그대로 다시 열 수 있는 주소. */
  url?: string
  at: number
}
/** 본문을 읽지 않은 페이지도 포함해 마지막으로 보던 스크롤 위치. 주소 대신 식별값만 둔다. */
interface PagePlace extends Scroll {
  id: string
  origin: string
  at: number
}
export interface Entry extends Sample {
  /** 밀리초 시각. */
  from: number
  to: number
}
interface Saved {
  version: 1
  consentAt: string | null
  paused: boolean
  /** 시간을 정해 멈췄으면 다시 시작하는 시각. */
  pausedUntil?: number
  /** 마지막으로 멈춘 시각. */
  pausedAt?: number
  excluded?: Exclusions
  /** 이 시각까지의 기록은 이미 정리했다. */
  handledUntil: number
  entries: Entry[]
  /** 본문 분석 동의. 아직 묻지 않았으면 없다. */
  content?: boolean
  /** 본문을 읽어도 되는 사이트. */
  origins?: string[]
  /** 민감한 곳을 뺀 모든 사이트를 읽어도 되는지. */
  allSites?: boolean
  pages?: Page[]
  places?: PagePlace[]
}

// 대화, 메일, 비밀번호를 다루는 앱과 작업 내용을 알 수 없는 앱. 창 제목을 읽기 전에 거른다.
const excludedApps = [
  'com.kakao.', 'com.hnc.Discord', 'com.tinyspeck.', 'com.apple.MobileSMS', 'com.apple.mail', 'com.apple.FaceTime',
  'com.microsoft.Outlook', 'com.microsoft.teams', 'ru.keepcoder.Telegram', 'org.telegram.', 'net.whatsapp.', 'jp.naver.line',
  'com.facebook.', 'us.zoom.', 'com.1password.', 'com.agilebits.', 'com.bitwarden.', 'com.lastpass.', 'com.apple.Passwords',
  'com.apple.keychainaccess', 'com.apple.systempreferences', 'com.apple.loginwindow', 'com.apple.finder', 'com.apple.dock',
  'com.apple.ActivityMonitor', 'com.apple.SecurityAgent', 'com.github.Electron', 'com.electron.', 'com.ieoon.',
  // Windows는 실행 파일 이름으로 거른다.
  'win.kakaotalk', 'win.discord', 'win.slack', 'win.outlook', 'win.olk', 'win.hxoutlook', 'win.thunderbird', 'win.teams', 'win.ms-teams',
  'win.msteams', 'win.telegram', 'win.whatsapp', 'win.line', 'win.messenger', 'win.zoom', 'win.signal', 'win.phoneexperiencehost',
  'win.1password', 'win.bitwarden', 'win.lastpass', 'win.keepass', 'win.dashlane', 'win.credentialuibroker', 'win.consent',
  'win.explorer', 'win.searchhost', 'win.searchapp', 'win.startmenuexperiencehost', 'win.shellexperiencehost', 'win.shellhost', 'win.textinputhost',
  'win.lockapp', 'win.logonui', 'win.taskmgr', 'win.systemsettings', 'win.applicationframehost', 'win.electron', 'win.이어온'
]
// 브라우저 제목으로만 알 수 있는 민감한 화면과 비공개 창.
const privateTitle = /시크릿|사생활 보호|개인정보 보호 브라우징|incognito|inprivate|private brows|로그인|log ?in\b|sign ?in\b|결제|비밀번호|password|은행|뱅킹|bank|메일|mail\b|받은편지함|inbox|messenger|whatsapp/i
// 제목 끝의 브라우저 이름 뒤에는 프로필 이름이 붙을 수 있어 끝까지 뗀다. 예: '숙소 비교 - Chrome - 홍길동 (내 Chrome)'
const otherBrowsers = /^win\.(?:vivaldi|opera|zen|arc)$|vivaldi|operasoftware/i
const browsers = /chrome|chromium|safari|firefox|edgemac|msedge|brave|whale|thebrowser/i
// Chrome이 제목에 붙이는 탭 상태. 숫자가 계속 바뀌어 같은 창이 여러 개로 나뉜다.
const browserNotice = /(?:\s+[-–—]\s+(?:메모리 사용량 많음|High memory usage)(?:\s+[-–—]\s+[\d.,]+\s*[KMG]B)?|\s+[-–—]\s+(?:오디오 재생 중|Audio playing))+$/
const browserSuffix = /\s+[-–—]\s+(?:(?:Google )?Chrome|Chromium|(?:Microsoft )?Edge|Brave|Whale|네이버 웨일|(?:Mozilla )?Firefox|Safari|Arc)(?:\s*[-–—(].*)?$/
// Windows의 Edge는 이름 앞에 탭 수와 프로필을 붙인다. 예: '숙소 비교 외 페이지 2개 - 개인 - Microsoft Edge'
const edgeTail = /(?: 외 페이지 \d+개| and \d+ more pages?)?(?:\s+[-–—]\s+(?:개인|회사|학교|프로필 \d+|Personal|Work|School|Profile \d+))?$/

const script = `
ObjC.import('AppKit')
function run(argv) {
  const front = $.NSWorkspace.sharedWorkspace.frontmostApplication
  const bundle = ObjC.unwrap(front.bundleIdentifier) || ''
  if (!bundle || argv.some(name => bundle.startsWith(name))) return 'null'
  const process = Application('System Events').processes.whose({ unixId: front.processIdentifier })[0]
  const win = process.attributes.byName('AXFocusedWindow').value()
  const read = name => { try { return win.attributes.byName(name).value() } catch (e) { return null } }
  return JSON.stringify({ app: ObjC.unwrap(front.localizedName), bundle, title: read('AXTitle'), doc: read('AXDocument') })
}`

/** 화면 맨 앞 창의 앱, 제목, 열린 파일 위치만 읽는다. 화면을 찍거나 창 안의 내용을 읽지 않는다. */
export async function readFrontWindow(sites: string[] = []): Promise<Sample | null> {
  if (process.platform === 'win32') return readWindowsFront(excludedApps, undefined, sites)
  const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...excludedApps], { timeout: 4000 })
  const value = JSON.parse(stdout) as { app: string; bundle: string; title: string | null; doc: string | null } | null
  if (!value?.title) return null
  let path: string | undefined
  if (value.doc?.startsWith('file://')) {
    try {
      path = fileURLToPath(value.doc)
    } catch { /* 다른 컴퓨터의 주소는 쓰지 않는다. */ }
  }
  // 저장하지 않을 제목이면 주소도 읽지 않는다.
  const url = privateTitle.test(value.title.normalize('NFC')) ? undefined : await readChromeAddress(value.bundle, value.title)
  if (url === null) return null
  path ??= await findImported(value.bundle, value.title)
  const place = path && await readPlace(value.bundle)
  return { app: value.app, bundle: value.bundle, title: value.title, ...(url && { url }), ...(path && { path }), ...(place && { place }) }
}

/** 저장해도 되는 기록만 남긴다. 알림 개수나 편집 표시처럼 자주 바뀌는 부분은 떼어 같은 창으로 센다. */
export function cleanSample(sample: Sample): Sample | null {
  if (excludedApps.some(name => sample.bundle.startsWith(name)) || privateTitle.test(sample.title.normalize('NFC'))) return null
  // Edge는 이름 사이에 보이지 않는 글자를 넣는다.
  const { title: raw, place = sample.place } = splitPlace(sample.bundle, sample.title.normalize('NFC').replace(/\u200b/g, ''))
  const page = raw.replace(browserSuffix, '').replace(browserNotice, '')
  const title = redact((browsers.test(sample.bundle) ? (sample.bundle === 'win.msedge' ? page.replace(edgeTail, '') : page) : raw)
    .replace(/\s*\[(?:[a-z]:)?\\[^\]]*\]/i, '').replace(/^(?:\(\d+\+?\)|[●•*])\s*/, '').replace(/\s*[-–—]\s*(?:편집됨|Edited)$/, '').replace(/\s+/g, ' ').trim())
  if (!title || title === '[가림]') return null
  return { ...sample, app: redact(sample.app).slice(0, 100), title: Array.from(title).slice(0, 200).join(''), ...(place && { place }) }
}

const isEntry = (value: unknown): value is Entry => {
  const entry = value as Entry
  return typeof entry === 'object' && entry !== null &&
    [entry.app, entry.bundle, entry.title].every(text => typeof text === 'string') &&
    (entry.path === undefined || typeof entry.path === 'string') && (entry.place === undefined || isPlace(entry.place)) &&
    (entry.page === undefined || typeof entry.page === 'string') && (entry.url === undefined || typeof entry.url === 'string') && Number.isFinite(entry.from) && Number.isFinite(entry.to)
}

const isPage = (value: unknown): value is Page => {
  const page = value as Page | null
  return typeof page === 'object' && page !== null && [page.id, page.origin, page.title, page.excerpt].every(text => typeof text === 'string') &&
    (page.url === undefined || typeof page.url === 'string') && (page.scroll === undefined || isScroll(page.scroll)) && Number.isFinite(page.at)
}

const isPagePlace = (value: unknown): value is PagePlace =>
  isScroll(value) && [(value as PagePlace).id, (value as PagePlace).origin].every(text => typeof text === 'string') && Number.isFinite((value as PagePlace).at)

interface Options {
  file: string
  /** 제외한 사이트를 주면 그 사이트의 창은 읽지 않는다. */
  sample?: (sites: string[]) => Promise<Sample | null>
  /** 자리를 비운 시간(초). 잠겼으면 Infinity. */
  idle: () => number
  now?: () => number
  /** 멈춘 기록을 다시 시작하기 직전에 부른다. 실패하면 멈춘 채로 둔다. */
  beforeResume?: () => void
  /** 정한 시간이 지나 저절로 다시 시작했을 때 부른다. */
  onResume?: () => void
}

/** 동의한 뒤에만 기록한다. 기록은 이 PC의 파일 하나에만 둔다. */
export function createActivity({ file, sample = readFrontWindow, idle, now = Date.now, beforeResume, onResume }: Options) {
  let saved: Saved = { version: 1, consentAt: null, paused: false, handledUntil: 0, entries: [] }
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Saved
    if (value.version === 1 && Array.isArray(value.entries) && value.entries.every(isEntry)) {
      saved = { ...saved, ...value }
      if (!saved.pages?.every(isPage)) saved.pages = []
      if (!saved.places?.every(isPagePlace)) saved.places = []
      if (!saved.origins?.every(item => typeof item === 'string')) saved.origins = []
      if (typeof saved.content !== 'boolean') delete saved.content
      if (!Number.isFinite(saved.pausedUntil)) delete saved.pausedUntil
      if (!Number.isFinite(saved.pausedAt)) delete saved.pausedAt
      saved.excluded = readExclusions(saved.excluded)
    }
  } catch { /* 없거나 손상됐으면 동의부터 다시 받는다. */ }
  let timer: NodeJS.Timeout | undefined
  let current: Entry | undefined
  let reading = false
  let dirty = false
  let ticks = 0
  // 읽는 사이에 멈추거나 지웠으면 그 결과를 버린다.
  let generation = 0

  function save(next: Partial<Saved> = {}) {
    const value = { ...saved, ...next }
    value.entries = value.entries.filter(({ to }) => to > now() - keepMs).slice(-maxEntries)
    value.pages = value.content ? (value.pages ?? []).filter(({ at }) => at > now() - keepMs).slice(-maxPages) : []
    value.places = value.content ? (value.places ?? []).filter(({ at }) => at > now() - keepMs).slice(-maxPages) : []
    writeJson(file, value)
    saved = value
    dirty = false
  }
  const recording = () => !!saved.consentAt && !saved.paused
  const rules = () => saved.excluded ?? { apps: [], sites: [], folders: [] }
  const excludes = (target: Target) => isExcluded(rules(), target)
  /** 크롬 확장이 보낸 화면. 확장은 앱 이름을 보내지 않지만 크롬에서만 온다. */
  const outPage = (excluded: Exclusions, origin: string) => excluded.apps.some(({ bundle }) => chrome.test(bundle)) || isExcluded(excluded, { url: origin })
  /** 제외한 사이트가 있으면, 주소를 확인하지 못한 브라우저 창은 그 사이트일 수 있어 기록하지 않는다. */
  const hides = ({ bundle, path, url, siteChecked }: Sample) => excludes({ bundle, path, url }) ||
    (rules().sites.length > 0 && !path && !url && !siteChecked && (browsers.test(bundle) || otherBrowsers.test(bundle)))
  let settling = false
  /** 정한 시간이 지났으면 다시 시작한다. */
  function settle() {
    if (settling || !saved.paused || !saved.pausedUntil || now() < saved.pausedUntil) return
    settling = true
    try {
      beforeResume?.()
      reset()
      save({ paused: false, pausedUntil: undefined })
    } catch (error) {
      console.warn('기록을 다시 시작하지 못했어요. 다음에 다시 시도해요.', error)
      return
    } finally {
      settling = false
    }
    onResume?.()
  }
  const reads = () => recording() && saved.content === true
  /** 같은 제목의 페이지가 여럿이면 가장 최근에 화면에 보인 것이다. */
  const pageOf = ({ bundle, title }: Sample) =>
    reads() && chrome.test(bundle) ? saved.pages?.filter(page => page.title === title).at(-1)?.id : undefined

  async function tick() {
    settle()
    if (!recording() || reading) return
    if (idle() >= idleSeconds) {
      current = undefined
      return
    }
    reading = true
    const started = generation
    try {
      const raw = await sample(siteNames(rules().sites))
      if (started !== generation) return
      const found = raw && !hides(raw) ? cleanSample(raw) : null
      if (found) delete found.siteChecked
      const time = now()
      const page = found && !found.path ? pageOf(found) : undefined
      if (page) found!.page = page
      if (!found) current = undefined
      // 이름이 같아도 다른 파일이나 다른 페이지면 나눈다.
      else if (current && current.bundle === found.bundle && current.title === found.title && time - current.to < sampleMs * 4 &&
        (!current.path || current.path === found.path) && (!current.page || current.page === found.page)) {
        current.to = time
        if (found.path) current.path = found.path
        if (found.place) current.place = found.place
        if (found.page) current.page = found.page
        if (found.url) current.url = found.url
        dirty = true
      } else {
        // 다음 창으로 넘어갈 때까지 앞 창을 본 것으로 센다. 그러지 않으면 잠깐 본 창이 0초가 된다.
        if (current && time - current.to < sampleMs * 4) current.to = time
        current = { ...found, from: time, to: time }
        saved.entries.push(current)
        dirty = true
      }
    } catch {
      // 창이 닫히는 중이거나 권한이 없다. 다음 차례에 다시 읽는다.
      current = undefined
    } finally {
      reading = false
    }
    if (++ticks % 6 === 0) flush()
  }

  function flush() {
    if (!dirty) return
    try {
      save()
    } catch (error) {
      console.warn('활동 기록을 저장하지 못했어요. 다음에 다시 시도해요.', error)
    }
  }
  function reset() {
    generation += 1
    current = undefined
  }

  return {
    tick, flush, settle, excludes,
    start() {
      timer ??= setInterval(() => void tick(), sampleMs)
    },
    stop() {
      clearInterval(timer)
      timer = undefined
      flush()
    },
    consent() {
      if (saved.paused) beforeResume?.()
      save({ consentAt: new Date(now()).toISOString(), paused: false, pausedUntil: undefined })
    },
    /** minutes를 주면 그만큼만 멈추고 저절로 다시 시작한다. */
    setPaused(paused: boolean, minutes?: number) {
      if (!paused && saved.paused) beforeResume?.()
      reset()
      save({ paused, pausedUntil: paused && minutes ? now() + minutes * 60_000 : undefined, ...(paused && !saved.paused && { pausedAt: now() }) })
    },
    pausedAt: () => saved.pausedAt,
    exclusions: rules,
    /** 앞으로 기록하지 않고, 활동 기록에 남은 것도 지워 다음 정리에서 빠지게 한다. */
    exclude(kind: keyof Exclusions, item: string | Exclusions['apps'][number]) {
      const excluded = withExclusion(rules(), kind, item)
      const out = (target: Target) => isExcluded(excluded, target)
      const pages = (saved.pages ?? []).filter(({ origin }) => !outPage(excluded, origin))
      const gone = new Set((saved.pages ?? []).filter(page => !pages.includes(page)).map(({ id }) => id))
      reset()
      save({
        excluded, pages, places: (saved.places ?? []).filter(({ origin }) => !outPage(excluded, origin)),
        entries: saved.entries.filter(entry => !out(entry) && !(entry.page && gone.has(entry.page)))
      })
    },
    include(kind: keyof Exclusions, item: string | Exclusions['apps'][number]) {
      reset()
      save({ excluded: withoutExclusion(rules(), kind, item) })
    },
    /** 최근에 기록한 앱. */
    apps: () => [...new Map([...saved.entries].reverse().map(({ bundle, app }) => [bundle, app]))].map(([bundle, name]) => ({ bundle, name })),
    /** 확장이 읽어 둔 본문만 지운다. */
    clearPages() {
      reset()
      save({ pages: [] })
    },
    pageCount: () => saved.pages?.length ?? 0,
    /** 활동 기록만 지운다. 이미 만든 작업과 원본 파일은 그대로다. */
    clear() {
      reset()
      save({ entries: [], pages: [], places: [] })
    },
    /** 본문을 읽어도 되는지 정한다. 끄면 읽어 둔 글도 지운다. */
    setContent(content: boolean) {
      reset()
      save({ content })
    },
    /** 본문 분석을 물어본 적이 있는지. */
    contentAsked: () => typeof saved.content === 'boolean',
    /** 지금 본문을 읽어도 되는지. */
    reads,
    origins: () => saved.origins ?? [],
    allSites: () => saved.allSites === true,
    addOrigins(origins: string[], allSites = false) {
      save({ allSites, origins: [...new Set([...(saved.origins ?? []), ...origins])] })
    },
    /** 사이트 허용을 거두고 그 사이트에서 읽은 글을 지운다. */
    removeOrigin(origin: string) {
      reset()
      save({ origins: (saved.origins ?? []).filter(item => item !== origin), pages: (saved.pages ?? []).filter(page => page.origin !== origin), places: (saved.places ?? []).filter(place => place.origin !== origin) })
    },
    /** 모든 사이트 허용을 거두고, 따로 고르지 않은 사이트에서 읽은 글을 지운다. */
    removeAllSites() {
      reset()
      save({ allSites: false, pages: (saved.pages ?? []).filter(page => saved.origins?.includes(page.origin)), places: (saved.places ?? []).filter(place => saved.origins?.includes(place.origin)) })
    },
    /** 확장이 읽은 화면을 보관한다. 기록하면 안 되는 제목이면 false다. */
    addPage({ title, ...page }: Omit<Page, 'at'>) {
      const found = reads() && !outPage(rules(), page.origin) && (saved.allSites || saved.origins?.includes(page.origin)) ? cleanSample({ app: 'Chrome', bundle: 'com.google.Chrome', title }) : null
      if (!found) return false
      save({ pages: [...(saved.pages ?? []).filter(({ id }) => id !== page.id), { ...page, title: found.title, at: now() }] })
      return true
    },
    /** 다시 열 때 내려갈 위치만 보관한다. */
    addPlace(place: Omit<PagePlace, 'at'>) {
      if (reads() && !outPage(rules(), place.origin)) save({ places: [...(saved.places ?? []).filter(({ id }) => id !== place.id), { ...place, at: now() }] })
    },
    placeOf(id: string): Scroll | undefined {
      const place = reads() ? saved.places?.find(item => item.id === id) : undefined
      return place && { y: place.y, height: place.height }
    },
    pages(): Page[] {
      if (!reads()) return []
      return (saved.pages ?? []).map(page => {
        const scroll = this.placeOf(page.id)
        return scroll ? { ...page, scroll } : page
      })
    },
    /** 이미 작업으로 정리한 기록만 지운다. 아직 정리하지 않은 활동은 그대로 둔다. */
    forgetHandled() {
      const { handledUntil } = saved
      const entries = saved.entries.filter(({ to }) => to > handledUntil).map(entry => ({ ...entry, from: Math.max(entry.from, handledUntil) }))
      const used = new Set(entries.flatMap(({ page, url }) => page ?? (url ? pageKeyOf(url) : undefined) ?? []))
      const keep = ({ id, at }: { id: string; at: number }) => at > handledUntil || used.has(id)
      reset()
      save({ entries, pages: (saved.pages ?? []).filter(keep), places: (saved.places ?? []).filter(keep) })
    },
    /** 지운 작업의 창 기록만 지운다. 남겨 두면 다음 정리에서 작업이 다시 생길 수 있다. */
    forget(windows: { bundle: string; title: string }[], paths: string[] = [], pages: string[] = []) {
      const keys = new Set(windows.map(({ bundle, title }) => JSON.stringify([bundle, title])))
      const files = new Set(paths.map(path => path.normalize('NFC')))
      const entries = saved.entries.filter(({ bundle, title, path, page }) => page ? !pages.includes(page)
        : !keys.has(JSON.stringify([bundle, title])) && !(path && files.has(path.normalize('NFC'))))
      const gone = new Set([...pages, ...saved.entries.filter(entry => entry.url && !entries.includes(entry)).map(({ url }) => pageKeyOf(url!))])
      reset()
      save({
        entries,
        places: (saved.places ?? []).filter(({ id }) => !gone.has(id)),
        pages: (saved.pages ?? []).filter(({ id }) => !pages.includes(id))
      })
    },
    status: () => ({ consented: !!saved.consentAt, paused: saved.paused, pausedUntil: saved.paused ? saved.pausedUntil ?? null : null, count: saved.entries.length, content: saved.content === true, handledUntil: saved.handledUntil }),
    /** 아직 정리하지 않은 기록. */
    pending: () => saved.entries.filter(({ to }) => to > saved.handledUntil)
      .map(entry => ({ ...entry, from: Math.max(entry.from, saved.handledUntil) })),
    /** 멈추거나 지울 때마다 바뀐다. 정리 도중에 바뀌었으면 결과를 버린다. */
    generation: () => generation,
    handled(until: number) {
      save({ handledUntil: until })
      // 같은 창을 계속 써도 다음 정리에는 새로 쓴 시간만 넣는다.
      current = undefined
    }
  }
}
export type Activity = ReturnType<typeof createActivity>
