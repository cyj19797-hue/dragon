import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, parse } from 'node:path'
import { isUserFile } from './recentFiles'

const run = promisify(execFile)

/** 문서에서 마지막으로 보거나 편집하던 곳. */
export interface Place {
  unit: 'slide' | 'page' | 'sheet'
  at: number
  /** 전체 개수. */
  of?: number
  /** 시트 이름. */
  name?: string
}

export const isPlace = (value: unknown): value is Place => {
  const place = value as Place | null
  return typeof place === 'object' && place !== null && ['slide', 'page', 'sheet'].includes(place.unit) &&
    Number.isSafeInteger(place.at) && place.at > 0 && (place.of === undefined || Number.isSafeInteger(place.of)) &&
    (place.name === undefined || typeof place.name === 'string')
}

/** 화면과 AI에 보여 줄 말. 예: 7번 슬라이드 (전체 12장) */
export function describePlace({ unit, at, of, name }: Place) {
  if (unit === 'sheet') return name ? `‘${name}’ 시트` : `${at}번째 시트`
  const total = of && of >= at ? ` (전체 ${of}${unit === 'slide' ? '장' : '쪽'})` : ''
  return unit === 'slide' ? `${at}번 슬라이드${total}` : `${at}쪽${total}`
}

const documentExtensions = [
  'pdf', 'ppt', 'pptx', 'key', 'show', 'xls', 'xlsx', 'xlsm', 'numbers', 'cell', 'doc', 'docx', 'pages', 'hwp', 'hwpx'
]
// macOS에서는 폴더 형태로 저장될 수 있는 문서.
const bundled = ['key', 'numbers', 'pages']

/** 내용은 읽지 않고 이름과 위치만 다루는 문서인지 확인한다. */
export function resolveDocument(selected: string) {
  const path = realpathSync.native(selected)
  const extension = extname(path).slice(1).toLowerCase()
  if (!documentExtensions.includes(extension)) throw new Error('Unsupported extension')
  const info = statSync(path)
  if (!info.isFile() && !(info.isDirectory() && bundled.includes(extension))) throw new Error('Not a document')
  return path
}

// 미리보기는 제목 끝에 쪽수를 붙인다. 예: '논문.pdf – 9/15페이지'
const previewTail = /\s+[–-]\s+(?:(\d+)(?:\/(\d+))?\s*페이지|Page (\d+)(?: of (\d+))?|(\d+) pages?)$/

/** 제목에 붙은 위치를 떼어 낸다. 쪽을 넘길 때마다 다른 창으로 세지 않기 위해서다. */
export function splitPlace(bundle: string, title: string): { title: string; place?: Place } {
  const found = bundle === 'com.apple.Preview' ? previewTail.exec(title) : null
  if (!found) return { title }
  const [at, of] = [Number(found[1] ?? found[3]), Number(found[2] ?? found[4])]
  // 전체 쪽수만 있는 제목은 위치를 알려 주지 않는다.
  return { title: title.slice(0, found.index), ...(at > 0 && of > 0 && { place: { unit: 'page' as const, at, of } }) }
}

const powerpoint = 'com.microsoft.Powerpoint'
const keynotes = ['com.apple.iWork.Keynote', 'com.apple.Keynote']
const numbers = ['com.apple.iWork.Numbers', 'com.apple.Numbers']

// Apple의 앱은 오피스 파일을 이름만 같은 새 문서로 바꿔 열고 원본 위치를 알려 주지 않는다.
const importers = [
  { bundles: numbers, extensions: ['xlsx', 'xls', 'xlsm'] },
  { bundles: keynotes, extensions: ['pptx', 'ppt'] },
  { bundles: ['com.apple.iWork.Pages', 'com.apple.Pages'], extensions: ['docx', 'doc'] }
]
const importsFrom = (bundle: string) => importers.find(({ bundles }) => bundles.includes(bundle))?.extensions

const nfc = (text: string) => text.normalize('NFC')

/** 바꿔 연 문서의 이름과 같은 파일을 고른다. 여러 번 열면 '예산 2'처럼 번호가 붙는다. 이름이 같은 파일이 여럿이면 고르지 않는다. */
export function pickImported(bundle: string, title: string, paths: string[]) {
  const extensions = importsFrom(bundle) ?? []
  const name = nfc(title).replace(/\s+[–—-]\s+(?:편집됨|Edited)$/, '')
  for (const wanted of [name, name.replace(/ \d+$/, '')]) {
    const found = paths.filter(path => {
      const file = parse(nfc(path))
      return extensions.includes(file.ext.slice(1).toLowerCase()) && (file.name === wanted || file.base === wanted)
    })
    if (found.length) return found.length === 1 ? found[0] : undefined
  }
  return undefined
}

let lastFound: { key: string; path?: string; until: number } | undefined

/** 제목만 아는 문서의 원본 파일을 검색 색인에서 찾는다. 파일은 열지 않는다. */
export async function findImported(bundle: string, title: string) {
  if (!importsFrom(bundle)) return undefined
  const key = JSON.stringify([bundle, title])
  if (lastFound?.key !== key || lastFound.until < Date.now()) {
    let path: string | undefined
    try {
      const start = nfc(title).replace(/\s+[–—-]\s+(?:편집됨|Edited)$/, '').replace(/ \d+$/, '').replace(/["\\*]/g, '\\$&')
      const { stdout } = await run('/usr/bin/mdfind', ['-0', '-onlyin', homedir(), `kMDItemFSName == "${start}*"c`], { timeout: 3000 })
      path = pickImported(bundle, title, stdout.split('\0').filter(item => item && isUserFile(homedir(), item)))
    } catch { /* 색인을 쓸 수 없으면 창 제목만 남긴다. */ }
    // 방금 만든 파일은 색인에 늦게 올라올 수 있어 못 찾았으면 1분 뒤에 다시 찾는다.
    lastFound = { key, path, until: Date.now() + (path ? 10 * 60_000 : 60_000) }
  }
  return lastFound.path
}

function readScript(bundle: string) {
  if (bundle === powerpoint) return `tell application id "${bundle}"
  set w to document window 1
  return "slide/" & (slide index of slide range of selection of w) & "/" & (count of slides of presentation of w)
end tell`
  if (keynotes.includes(bundle)) return `tell application id "${bundle}" to tell front document
  return "slide/" & (slide number of current slide) & "/" & (count of slides)
end tell`
  if (numbers.includes(bundle)) return `tell application id "${bundle}" to tell front document
  set n to name of active sheet
  repeat with i from 1 to count of sheets
    if name of sheet i is n then return "sheet/" & i & "/" & (count of sheets) & "/" & n
  end repeat
end tell`
  return null
}

const refused = new Set<string>()

/** 앞에 있는 문서의 위치를 앱에 묻는다. 처음에는 macOS가 앱을 제어해도 되는지 묻는다. */
export async function readPlace(bundle: string): Promise<Place | undefined> {
  const script = readScript(bundle)
  if (!script || refused.has(bundle)) return undefined
  try {
    // 처음 물을 때 사용자가 답할 시간을 준다.
    const { stdout } = await run('/usr/bin/osascript', ['-e', script], { timeout: 15_000 })
    const [unit, at, of, ...name] = stdout.trim().split('/')
    const place = { unit, at: Number(at), of: Number(of), ...(name.length && { name: name.join('/').slice(0, 100) }) }
    return isPlace(place) ? place : undefined
  } catch (error) {
    // 거절했으면 5초마다 다시 묻지 않는다. 앱을 다시 켜면 다시 시도한다.
    if (/-1743/.test(String((error as { stderr?: string }).stderr))) refused.add(bundle)
    return undefined
  }
}

// 문서가 열려 맨 앞에 올 때까지 기다린 뒤 이동한다. 다른 문서가 앞에 있으면 건드리지 않는다.
function goScript(bundle: string) {
  if (bundle === powerpoint) return `on run {docName, place, stem}
  tell application id "${bundle}"
    repeat 24 times
      try
        set w to document window 1
        if name of presentation of w is docName then
          if (place as integer) > (count of slides of presentation of w) then return "gone"
          go to slide view of w number (place as integer)
          return "ok"
        end if
      end try
      delay 0.5
    end repeat
  end tell
end run`
  const isKeynote = keynotes.includes(bundle)
  if (!isKeynote && !numbers.includes(bundle)) return null
  // 확장자를 숨기면 문서 이름에도 확장자가 없다.
  return `on run {docName, place, stem}
  tell application id "${bundle}"
    repeat 24 times
      try
        set d to front document
        if name of d is docName or name of d is stem then
          ${isKeynote ? 'set current slide of d to slide (place as integer) of d' : 'set active sheet of d to sheet (place as integer) of d'}
          return "ok"
        end if
      end try
      delay 0.5
    end repeat
  end tell
end run`
}

const raiseScript = (bundle: string) => `on run {stem}
  if application id "${bundle}" is not running then return "closed"
  tell application id "${bundle}"
    set found to windows whose name is stem
    if (count of found) is 0 then return "closed"
    set index of item 1 of found to 1
    activate
  end tell
  return "ok"
end run`

const previewScript = `
ObjC.import('Foundation')
function run([path, page]) {
  const events = Application('System Events')
  const app = events.processes.whose({ bundleIdentifier: 'com.apple.Preview' })[0]
  const read = (item, name) => { try { return item.attributes.byName(name).value() } catch (e) { return null } }
  const isOurs = () => {
    const url = read(app.windows[0], 'AXDocument')
    return !!url && ObjC.unwrap($.NSURL.URLWithString(url).path).normalize('NFC') === path.normalize('NFC')
  }
  let ready = false
  for (let i = 0; i < 24 && !ready; i++) {
    try { ready = app.frontmost() && isOurs() } catch (e) { }
    if (!ready) delay(0.5)
  }
  if (!ready) return 'timeout'
  // 없는 쪽을 넣으면 입력 창이 닫히지 않고 남는다.
  const pages = /(\\d+)(?:\\/(\\d+)\\s*페이지| of (\\d+))$/.exec(app.windows[0].name())
  if (!pages || Number(pages[2] || pages[3]) < Number(page)) return 'gone'
  if (pages[1] === page) return 'ok'
  let go
  for (const item of app.menuBars[0].menuBarItems()) {
    const menu = item.menus[0]
    let names = []
    try { names = menu.menuItems.name() } catch (e) { }
    const at = names.findIndex(name => /^(페이지로 이동|Go to Page)/.test(name || ''))
    if (at >= 0) { go = menu.menuItems[at]; break }
  }
  if (!go || !go.enabled()) return 'no menu'
  go.click()
  const find = (item, depth) => {
    for (const child of depth > 4 ? [] : item.uiElements()) {
      const field = child.role() === 'AXTextField' ? child : find(child, depth + 1)
      if (field) return field
    }
    return null
  }
  for (let i = 0; i < 10; i++) {
    delay(0.2)
    let sheet
    try { sheet = app.windows[0].sheets.length ? app.windows[0].sheets[0] : null } catch (e) { }
    const field = sheet && find(sheet, 0)
    if (!field) continue
    field.value = page
    delay(0.1)
    events.keyCode(36)
    return 'ok'
  }
  return 'no field'
}`

// 테스트가 실제 앱을 띄우지 않도록 바꿔 끼울 수 있게 둔다.
export const documentOpener = {
  /** 쓰던 앱으로 문서를 연다. 그 앱을 지웠으면 기본 앱으로 연다. */
  open: async (path: string, bundle: string) => {
    const options = { timeout: 10_000 }
    // 바꿔 여는 앱은 이미 열린 파일을 또 열면 복사본을 만든다. 열려 있으면 그 창을 앞으로 가져온다.
    if (importsFrom(bundle)?.includes(extname(path).slice(1).toLowerCase())) {
      const { stdout } = await run('/usr/bin/osascript', ['-e', raiseScript(bundle), parse(path).name], options).catch(() => ({ stdout: '' }))
      if (stdout.trim() === 'ok') return
    }
    await run('/usr/bin/open', ['-b', bundle, path], options).catch(() => run('/usr/bin/open', [path], options))
  },
  /** 연 문서를 마지막 위치로 옮긴다. */
  go: async (path: string, bundle: string, place: Place) => {
    const name = basename(path)
    const script = bundle === 'com.apple.Preview' ? null : goScript(bundle)
    if (bundle !== 'com.apple.Preview' && !script) return
    await run('/usr/bin/osascript', script
      ? ['-e', script, name, String(place.at), name.slice(0, -extname(name).length)]
      : ['-l', 'JavaScript', '-e', previewScript, path, String(place.at)], { timeout: 20_000 })
  }
}
