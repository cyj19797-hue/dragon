import { screen, type BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'

const margin = 20
const start = { width: 720, height: 470 }
const smallest = { width: 360, height: 320 }
const foldedSize = { width: 340, height: 58 }

// 제목 표시줄 없이 다른 창 위에 떠 있는 위젯. 가장자리를 끌어 크기를 바꾼다. 반투명 배경은 운영체제가 그린다.
export function widgetOptions(): BrowserWindowConstructorOptions {
  const { x, y, width } = screen.getPrimaryDisplay().workArea
  return {
    ...start, x: x + width - start.width - margin, y: y + margin,
    minWidth: smallest.width, minHeight: smallest.height,
    frame: false, resizable: true, maximizable: false, fullscreenable: false, alwaysOnTop: true,
    backgroundColor: '#00000000', backgroundMaterial: 'acrylic', vibrancy: 'popover', visualEffectState: 'active'
  }
}

const openSizes = new WeakMap<BrowserWindow, { width: number; height: number }>()

/** 접으면 작은 막대로 줄이고, 펼치면 접기 전 크기로 되돌린다. 오른쪽 위를 고정하고 화면 밖으로 나가지 않게 한다. */
export function setFolded(win: BrowserWindow, folded: boolean) {
  const saved = openSizes.get(win)
  if (folded === !!saved) return
  const now = win.getBounds()
  const area = screen.getDisplayMatching(now).workArea
  if (folded) openSizes.set(win, { width: now.width, height: now.height })
  else openSizes.delete(win)
  const target = saved ?? foldedSize
  const width = Math.min(target.width, area.width)
  const height = Math.min(target.height, area.height)
  const within = (value: number, from: number, room: number) => Math.max(from, Math.min(value, from + room))
  const least = folded ? foldedSize : smallest
  // 최소 크기가 접은 크기보다 크면 줄어들지 않으므로 먼저 낮춘다.
  if (folded) win.setMinimumSize(least.width, least.height)
  win.setBounds({
    x: within(now.x + now.width - width, area.x, area.width - width),
    y: within(now.y, area.y, area.height - height),
    width, height
  })
  if (!folded) win.setMinimumSize(least.width, least.height)
  win.setResizable(!folded)
}
