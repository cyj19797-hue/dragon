import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import { mockState } from './mockState'

const smoke = process.argv.includes('--ieoon-smoke')
app.setName('이어온')

async function openWindow() {
  const win = new BrowserWindow({
    title: '이어온', width: 1000, height: 700, minWidth: 480, minHeight: 420,
    backgroundColor: '#f5f7f5', show: !smoke,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  const url = process.env.ELECTRON_RENDERER_URL
  if (!app.isPackaged && !smoke && url) await win.loadURL(url)
  else await win.loadFile(join(__dirname, '../renderer/index.html'))

  if (smoke) {
    const ok = await win.webContents.executeJavaScript(`new Promise(resolve => {
      const check = () => {
        if (document.querySelector('[role="alert"]')) return resolve(false)
        if (document.querySelector('h1')?.textContent !== '부산 여행 준비') return requestAnimationFrame(check)
        const text = document.querySelector('section')?.textContent ?? ''
        resolve(text.includes('예시 데이터') &&
          text.includes(${JSON.stringify(mockState.briefing?.summary[0].text)}) &&
          text.includes(${JSON.stringify(mockState.briefing?.suggestions[0].action)}) &&
          document.title === '이어온' && window.ieoon.platform === ${JSON.stringify(process.platform)} && typeof require === 'undefined')
      }
      check()
    })`)
    if (!ok) throw new Error('Renderer or preload check failed')
    const state = await win.webContents.executeJavaScript('window.ieoon.getState()')
    if (JSON.stringify(state) !== JSON.stringify(mockState)) throw new Error('Unexpected IPC state')
    console.log('PASS: Electron, preload, getState, React')
    app.exit(0)
  }
}

if (smoke) setTimeout(() => app.exit(1), 15000)
function start() {
  openWindow().catch(error => {
    console.error(error)
    app.exit(1)
  })
}
app.whenReady().then(() => {
  ipcMain.handle('state:get', event => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid frame')
    return mockState
  })
  start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) start()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
