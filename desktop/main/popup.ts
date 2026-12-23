import { BrowserWindow, screen } from 'electron'
import { lastTopic, recentOf } from '../shared/recent'
import { listTasks } from '../shared/tasks'
import { describePlace } from './places'
import type { WorkStore } from './workStore'

export interface PopupContent {
  /** 작업 이름. */
  title: string
  /** 직전까지 하던 흐름. 없으면 표시하지 않는다. */
  summary?: string | null
  recent?: (Omit<NonNullable<ReturnType<typeof recentOf>>, 'detail'> & { detail?: string | null }) | null
  /** 이 자료에서 멈춘 곳. 예: 12번 슬라이드를 편집하고 있었어요. */
  stoppedAt?: string | null
  /** 먼저 할 일 하나. */
  next?: string | null
}

/** 저장된 요약과 할 일로 팝업 내용을 만든다. 멈춘 곳은 방금 연 문서의 마지막 위치다. */
export function popupOf({ id, title, data }: ReturnType<WorkStore['getWork']>, opened: string[] = []): PopupContent {
  const briefing = data.briefing?.workId === id ? data.briefing : null
  const recent = recentOf({ ...data, workId: id })
  const places = opened.flatMap(sourceId => {
    const place = data.docs?.find(doc => doc.id === sourceId)?.place
    const source = data.sources.find(source => source.id === sourceId)
    const topic = source && lastTopic(source.evidence)?.split(' · ').slice(1).join(' · ')
    return place && source ? [`${source.title} ${describePlace(place)}${topic ? ` · ${topic}` : ''}`] : []
  })
  return {
    title,
    recent,
    summary: briefing?.summary.slice(0, recent ? 1 : 3).map(({ text }) => text).join(' '),
    stoppedAt: places.slice(0, 3).join(', ') || null,
    next: listTasks({ ...data, workId: id }).find(({ status }) => status === 'open')?.action
  }
}

const width = 340
const margin = 24
const maxHeight = 400
let current: BrowserWindow | undefined

const escape = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

function page({ title, summary, recent, stoppedAt, next }: PopupContent) {
  const trail = recent ? recent.labels.map(label => {
    const chars = Array.from(label)
    return chars.length > 14 ? chars.slice(0, 13).join('') + '…' : label
  }).join(' → ') : ''
  const row = (label: string, text?: string | null) => text?.trim() ? `<p class="${label ? 'row' : ''}">${label && `<b>${label}</b>`}${escape(text.trim())}</p>` : ''
  return `<!DOCTYPE html><html lang="ko"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>이어온 요약</title>
<style>
* { box-sizing: border-box; margin: 0; }
html { overflow: hidden; background: #f9faf5; cursor: default; user-select: none; app-region: drag; }
body { padding: 14px 16px 12px; border: 1px solid #b6c3b9; border-left: 4px solid #20372e; color: #17211e; font: 13.5px/1.5 "Instrument Sans", "SUITE", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; word-break: keep-all; overflow-wrap: anywhere; }
h1 { padding-right: 24px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 5px; font-size: 15px; font-weight: 700; line-height: 1.35; }
p { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 4; }
.row { margin-top: 8px; -webkit-line-clamp: 3; }
b { display: block; color: #4e5c54; font-size: 12px; }
.recent p:not(.row) { -webkit-line-clamp: 2; }
.trail { color: #345949; font-size: 12px; font-weight: 600; margin-top: 3px; }
button { position: absolute; top: 9px; right: 9px; width: 26px; height: 26px; padding: 0; background: none; border: 0; border-radius: 6px; color: #4e5c54; font: 18px/1 sans-serif; cursor: pointer; app-region: no-drag; }
button:hover { background: #e3e9e0; color: #17211e; }
</style><body class="${recent ? 'recent' : ''}"><h1>${escape(title)}</h1><button aria-label="닫기">×</button>${row('', summary)}
${recent ? row('마지막으로 하던 작업', recent.text || trail) : ''}
${recent?.text && recent.labels.length > 1 ? '<p class="trail">' + escape(trail) + '</p>' : ''}
${row('멈춘 곳', stoppedAt || recent?.detail)}${row('먼저 할 일', next)}</body></html>`
}

export const isPopup = (win: BrowserWindow) => win === current

export function closePopup() {
  const win = current
  current = undefined
  if (win && !win.isDestroyed()) win.destroy()
}

/**
 * 앱 창을 숨기고 화면 오른쪽 아래에 요약을 하나만 띄운다. 끌어서 옮기고 ×를 누르면 닫힌다.
 * 입력 중인 창의 포커스를 빼앗지 않는다. 저장된 내용만 받으며 AI를 기다리지 않는다.
 */
export async function showPopup(content: PopupContent) {
  closePopup()
  const win = new BrowserWindow({
    width, height: maxHeight, show: false, frame: false, resizable: false, maximizable: false, minimizable: false,
    fullscreenable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, title: '이어온 요약', backgroundColor: '#f9faf5',
    ...(process.platform === 'darwin' && { type: 'panel' }),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  current = win
  win.on('closed', () => { if (current === win) current = undefined })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(content))}`)
    const height: number = await win.webContents.executeJavaScript('Math.ceil(document.body.getBoundingClientRect().height)')
    // 팝업에는 스크립트를 넣지 않으므로 ×를 눌렀는지는 Main이 기다린다.
    void win.webContents.executeJavaScript("new Promise(resolve => { document.querySelector('button').onclick = () => resolve() })")
      .then(() => { if (current === win) closePopup() }, () => {})
    // 준비하는 동안 닫혔거나 다른 자료를 열어 새 팝업이 떴다.
    if (current !== win) return
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const size = { width, height: Math.min(height, maxHeight) }
    win.setBounds({ ...size, x: area.x + area.width - size.width - margin, y: area.y + area.height - size.height - margin })
    for (const other of BrowserWindow.getAllWindows()) if (other !== win) other.hide()
    win.showInactive()
  } catch (error) {
    // 새 팝업으로 바뀌면서 닫힌 것은 오류가 아니다. 띄우지 못하면 앱 창을 그대로 둔다.
    if (current !== win) return
    closePopup()
    throw error
  }
}
