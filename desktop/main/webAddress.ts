import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** 확장(extension/rules.mjs)과 같은 규칙으로 로그인, 결제, 계정 주소를 한 번 더 거른다. */
export function isSensitivePath(path: string) {
  try {
    for (let count = 0; count < 4 && path.includes('%'); count++) path = decodeURIComponent(path)
  } catch {
    return true
  }
  return path.includes('%') ||
    /(?:^|[^a-z0-9])(?:log[-_ ]?(?:in|on)|sign[-_ ]?(?:in|up|on)|sso|oauth2?|auth(?:enticate|orize)?|(?:my[-_ ]?)?accounts?|check[-_ ]?out|payments?|billing|passwords?|reset)(?:$|[^a-z0-9])/i.test(path)
}

// extension/rules.mjs의 목록과 같아야 한다.
const sensitiveNames = /(?:^|[.-])(?:mail|webmail|gmail|outlook|messages?|messenger|chat|whatsapp|telegram|discord|slack|teams|zoom|bank|banking|card|pay|payments?|paypal|toss|wallet|invest|securities|stock|insurance|login|signin|auth|sso|accounts?|passwords?|1password|bitwarden|lastpass|health|hospital|clinic|hometax|porn|sex|xvideos|xnxx)(?=[.-]|$)|bank|kakao(?:talk|pay)|chatgpt|claude\.ai|gemini\.google|instagram|facebook|^(?:www\.)?gov\.kr$/i
export const isSensitiveHost = (host: string) => !host.includes('.') || /^[\d.]+$|^\[|\.(?:local|internal|lan)$/.test(host) || sensitiveNames.test(host)

const secretName = /token|secret|passw|session|sid$|^(?:code|key|sig|signature|auth|otp|state|ticket)$|api[-_]?key/i

/** 나중에 다시 열 주소만 남긴다. 로그인이나 인증값이 든 주소는 저장하지 않는다. */
export function safeAddress(value: unknown) {
  try {
    const url = new URL(value as string)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.href.length > 2000 || isSensitivePath(url.pathname)) return undefined
    const names = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()]
    return names.some(name => secretName.test(name)) ? undefined : url.href
  } catch {
    return undefined
  }
}

/** 확장(extension/worker.mjs)이 페이지를 구분하는 값과 같다. */
export const pageKeyOf = (address: string) => createHash('sha256').update(address.split('#')[0]).digest('hex').slice(0, 32)

const readable = 'com.google.Chrome'
let refused = false

/** 맨 앞 Chrome 창의 주소. 처음에는 macOS가 Chrome을 제어해도 되는지 묻는다. 시크릿 창이면 null이다. */
export async function readChromeAddress(bundle: string, title: string): Promise<string | null | undefined> {
  if (bundle !== readable || refused) return undefined
  try {
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `function run() {
      const win = Application('${readable}').windows[0]
      const tab = win.activeTab
      return JSON.stringify({ mode: win.mode(), title: tab.title(), url: tab.url() })
    }`], { timeout: 15_000 })
    const tab = JSON.parse(stdout) as { mode: string; title: string; url: string }
    if (tab.mode === 'incognito') return null
    // 제목을 읽은 뒤 탭을 바꿨으면 다른 페이지의 주소를 붙이지 않는다.
    return tab.title && title.normalize('NFC').startsWith(tab.title.normalize('NFC').trim()) ? safeAddress(tab.url) : undefined
  } catch (error) {
    // 거절했으면 5초마다 다시 묻지 않는다.
    if (/-1743/.test(String((error as { stderr?: string }).stderr))) refused = true
    return undefined
  }
}

/** 이미 열린 탭이 있으면 그 탭으로 간다. 없으면 false다. */
export async function showChromeTab(bundle: string, address: string) {
  if (process.platform !== 'darwin' || bundle !== readable || refused) return false
  try {
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `function run([url]) {
      const chrome = Application('${readable}')
      if (!chrome.running()) return 'none'
      for (const win of chrome.windows()) {
        if (win.mode() === 'incognito') continue
        const at = win.tabs.url().indexOf(url)
        if (at < 0) continue
        win.activeTabIndex = at + 1
        win.index = 1
        chrome.activate()
        return 'ok'
      }
      return 'none'
    }`, address], { timeout: 5000 })
    return stdout.trim() === 'ok'
  } catch {
    return false
  }
}
