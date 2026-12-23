import { app, BrowserWindow, powerMonitor, type Menu } from 'electron'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 실제로 화면을 잠그지 않고 OS 이벤트만 대신 보낸다. 창은 실제로 띄우되 사용자의 포커스는 빼앗지 않는다. */
export async function checkBackground(win: BrowserWindow, menu: Menu, handover: { run: () => Promise<void> }) {
  const originalFocus = app.focus
  const originalRun = handover.run
  let runs = 0
  handover.run = async () => { runs++ }
  let focused = 0
  app.focus = () => { focused++ }
  win.show = () => win.showInactive()
  const expect = async (visible: boolean, message: string) => {
    await new Promise(resolve => setTimeout(resolve, 100))
    assert(win.isVisible() === visible, message)
    assert(BrowserWindow.getAllWindows().length === 1, `${message}: not a single window`)
  }
  const openFromTray = () => menu.getMenuItemById('open')?.click()
  try {
    assert(!!menu.getMenuItemById('quit'), 'Quit menu is missing')
    // 다른 Electron 앱이 함께 실행 중이면 macOS가 이 앱을 활성화해 창이 이미 떠 있을 수 있다.
    win.hide()
    powerMonitor.emit('resume')
    await expect(false, 'Resume showed the window')
    powerMonitor.emit('unlock-screen')
    powerMonitor.emit('unlock-screen')
    await expect(true, 'Unlock did not show the window')
    assert(focused === 2, 'Unlock did not focus the app')

    powerMonitor.emit('lock-screen')
    await expect(false, 'Lock did not hide the window')
    openFromTray()
    app.emit('activate')
    app.emit('second-instance')
    powerMonitor.emit('resume')
    await expect(false, 'Window was shown while locked')
    powerMonitor.emit('unlock-screen')
    await expect(true, 'Unlock did not restore the window')

    // 창을 닫아도 앱과 화면 상태가 남고 트레이에서 다시 연다.
    const before = runs
    // 화면의 × 버튼도 창만 숨겨야 한다.
    await win.webContents.executeJavaScript(`document.querySelector('[aria-label="이어온 숨기기"]').click()`)
    await expect(false, 'Close did not hide the window')
    assert(!win.isDestroyed(), 'Close destroyed the window')
    openFromTray()
    await expect(true, 'Tray did not reopen the window')
    openFromTray()
    app.emit('activate')
    assert(runs === before + 1, 'Tray should summarize once on reopen only')
    win.close()
    app.emit('activate')
    await expect(true, 'Dock did not reopen the window')
    assert(runs === before + 2, 'Dock did not summarize on reopen')
    win.close()
    await expect(false, 'Second close did not hide the window')
    powerMonitor.emit('unlock-screen')
    await expect(true, 'Unlock did not reopen a closed window')
    assert(runs === before + 3, 'Unlock after close duplicated summarization')

    // 전체 화면을 빠져나온 뒤 숨기되, 그 사이 잠금을 풀었으면 계속 보여 준다.
    const { isFullScreen, setFullScreen } = win
    win.isFullScreen = () => true
    win.setFullScreen = () => {}
    win.close()
    powerMonitor.emit('unlock-screen')
    win.emit('leave-full-screen')
    await expect(true, 'Late full screen exit hid the window')
    win.close()
    win.emit('leave-full-screen')
    await expect(false, 'Full screen close did not hide the window')
    Object.assign(win, { isFullScreen, setFullScreen })
  } finally {
    handover.run = originalRun
    app.focus = originalFocus
  }
}
