import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'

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
        if (!document.querySelector('h1')) return requestAnimationFrame(check)
        resolve(document.title === '이어온' && window.ieoon.platform === ${JSON.stringify(process.platform)} && typeof require === 'undefined')
      }
      check()
    })`)
    if (!ok) throw new Error('Renderer or preload check failed')
    console.log('PASS: Electron, preload, React')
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
  start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) start()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
