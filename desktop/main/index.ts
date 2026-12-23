import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { WorkState } from '../shared/state'
import { mockState } from './mockState'
import { createWork, getState } from './workStore'

const smoke = process.argv.includes('--ieoon-smoke')
app.setName('이어온')

async function checkCreateWork(win: BrowserWindow) {
  const run = (code: string) => win.webContents.executeJavaScript(code)

  const rejected: boolean[] = await run(`Promise.all(['', '   ', 123, null, undefined, {}].map(title =>
    window.ieoon.createWork(title).then(() => false, () => true)))`)
  if (!rejected.every(Boolean)) throw new Error('Invalid title accepted')
  if (!isDeepStrictEqual(await run('window.ieoon.getState()'), mockState)) {
    throw new Error('Rejected title changed state')
  }

  const { created, state }: { created: WorkState; state: WorkState } = await run(`(async () => ({
    created: await window.ieoon.createWork('  보고서 초안  '),
    state: await window.ieoon.getState()
  }))()`)
  const id = created.workId
  if (!id || id === mockState.workId) throw new Error('Created work has no unique id')
  if (!isDeepStrictEqual(created, {
    works: [...mockState.works, { id, title: '보고서 초안' }], workId: id,
    revision: 0, tasksRevision: 0, paused: false, origins: [], updatedAt: null,
    sources: [], tasks: [], answers: [], briefingAt: null, mode: null, briefing: null
  })) throw new Error('Unexpected created state')
  if (!isDeepStrictEqual(state, created)) throw new Error('getState differs from createWork result')

  // 화면: 빈 이름은 안내하고, 연속 제출해도 같은 이름의 작업을 하나만 만든다.
  const formOk = await run(`(async () => {
    const until = async test => {
      while (!test()) await new Promise(resolve => setTimeout(resolve, 20))
    }
    const form = document.querySelector('form')
    form.elements.title.value = '   '
    form.requestSubmit()
    await until(() => form.querySelector('[role="alert"]'))
    form.elements.title.value = ' 보고서 초안 '
    form.requestSubmit()
    form.requestSubmit()
    await until(() => document.querySelector('h1').textContent === '보고서 초안')
    const { works, workId } = await window.ieoon.getState()
    return works.length === 3 && new Set(works.map(work => work.id)).size === 3 &&
      works[2].id === workId && works[2].title === '보고서 초안' &&
      !document.querySelector('[role="alert"]') && form.elements.title.value === '' &&
      !document.querySelector('section').textContent.includes('예시 데이터')
  })()`)
  if (!formOk) throw new Error('Create work form check failed')
}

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
    if (!isDeepStrictEqual(state, mockState)) throw new Error('Unexpected IPC state')
    await checkCreateWork(win)
    console.log('PASS: Electron, preload, getState, createWork, React')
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
function assertMainFrame(event: IpcMainInvokeEvent) {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid frame')
}
app.whenReady().then(() => {
  ipcMain.handle('state:get', event => {
    assertMainFrame(event)
    return getState()
  })
  ipcMain.handle('work:create', (event, title: unknown) => {
    assertMainFrame(event)
    return createWork(title)
  })
  start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) start()
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
