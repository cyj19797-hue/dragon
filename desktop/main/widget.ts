import { screen, type BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'

const margin = 20
const start = { width: 720, height: 300 }

// 제목 표시줄 없이 다른 창 위에 떠 있는 위젯. 반투명 배경은 운영체제가 그린다.
export function widgetOptions(): BrowserWindowConstructorOptions {
  const { x, y, width } = screen.getPrimaryDisplay().workArea
  return {
    ...start, x: x + width - start.width - margin, y: y + margin,
    frame: false, resizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true,
    backgroundColor: '#00000000', backgroundMaterial: 'acrylic', vibrancy: 'popover', visualEffectState: 'active'
  }
}

// 화면 내용이 바뀌면 창 크기를 맞춘다. 오른쪽 위를 고정하고 화면 밖으로 나가지 않게 한다.
// webPreferences.enablePreferredSizeMode가 켜져 있어야 한다.
export function fitToContent(win: BrowserWindow) {
  win.webContents.on('preferred-size-changed', (_event, size) => {
    const now = win.getBounds()
    const area = screen.getDisplayMatching(now).workArea
    const width = Math.min(size.width, area.width)
    const height = Math.min(size.height, area.height)
    const within = (value: number, from: number, room: number) => Math.max(from, Math.min(value, from + room))
    win.setBounds({
      x: within(now.x + now.width - width, area.x, area.width - width),
      y: within(now.y, area.y, area.height - height),
      width, height
    })
  })
}
