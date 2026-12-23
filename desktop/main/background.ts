import { app, BrowserWindow, Menu, powerMonitor, Tray } from 'electron'
import { closePopup } from './popup'
import { trayIcon } from './trayIcon'

interface Options {
  openWindow: () => void
  refresh: () => void
  onReturn: () => void
  /** 잠긴 상태에서 시작했는지 OS에 묻는다. */
  detectLock: boolean
}

// 참조가 사라지면 메뉴 막대의 아이콘도 사라진다.
let tray: Tray | undefined

/** 창을 닫아도 트레이에 남고, 잠금을 풀면 인수인계 창을 다시 보여 준다. */
export function startBackground({ openWindow, refresh, onReturn, detectLock }: Options) {
  let locked = detectLock && powerMonitor.getSystemIdleState(60) === 'locked'
  let quitting = false
  let hiding = false
  let closed = false

  function hide(win: BrowserWindow) {
    if (!win.isFullScreen()) return win.hide()
    // 전체 화면에서 바로 숨기면 빈 화면이 남는다. 빠져나오는 사이에 다시 열었으면 숨기지 않는다.
    hiding = true
    win.once('leave-full-screen', () => {
      if (hiding) win.hide()
      hiding = false
    })
    win.setFullScreen(false)
  }

  /** 앱 시작, 잠금 해제, 트레이, Dock이 모두 이 함수로 창 하나만 연다. 잠긴 동안에는 열지 않는다. */
  function show() {
    if (locked) return
    hiding = false
    // 팝업을 앱 창으로 착각하지 않게 먼저 닫는다.
    closePopup()
    const [win] = BrowserWindow.getAllWindows()
    if (!win) return openWindow()
    refresh()
    if (closed) {
      closed = false
      onReturn()
    }
    if (win.isMinimized()) win.restore()
    win.show()
    app.focus({ steal: true })
  }

  function keep(win: BrowserWindow) {
    win.on('close', event => {
      if (quitting) return
      event.preventDefault()
      closed = true
      hide(win)
    })
  }

  powerMonitor.on('lock-screen', () => {
    locked = true
    closePopup()
    for (const win of BrowserWindow.getAllWindows()) win.hide()
  })
  powerMonitor.on('unlock-screen', () => {
    locked = false
    // 닫힌 상태에서 잠금을 풀어도 한 번만 정리한다.
    closed = false
    show()
    onReturn()
  })
  // 절전 해제만으로는 창을 띄우지 않고 파일만 다시 확인한다.
  powerMonitor.on('resume', refresh)
  app.on('before-quit', () => { quitting = true })
  app.on('activate', show)
  app.on('second-instance', show)

  const menu = Menu.buildFromTemplate([
    { id: 'open', label: '이어온 열기', click: show },
    { type: 'separator' },
    { id: 'quit', label: '완전히 종료', click: () => app.quit() }
  ])
  tray = new Tray(trayIcon())
  tray.setToolTip('이어온')
  tray.setContextMenu(menu)
  // Windows는 왼쪽 클릭으로 메뉴가 열리지 않아 창을 바로 연다.
  if (process.platform !== 'darwin') tray.on('click', show)

  return { show, keep, menu }
}
