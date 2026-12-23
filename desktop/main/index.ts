import { app, BrowserWindow, dialog, ipcMain, powerMonitor, systemPreferences, type IpcMainInvokeEvent } from 'electron'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { ActivityStatus, EraseScope, WorkState } from '../shared/state'
import { createActivity } from './activity'
import { createAnalysis } from './analysis'
import { startBackground } from './background'
import { createCategorizer } from './categorize'
import { siteLabel, siteOf } from './exclusions'
import { createHandover } from './handover'
import { mockState } from './mockState'
import { openSources } from './openSources'
import { createPdfReader } from './pdfText'
import { fileSearch, suggestedPaths, suggestFiles } from './recentFiles'
import { checkSelectFiles } from './smokeFiles'
import { checkAnalysis } from './smokeAnalysis'
import { checkActivity } from './smokeActivity'
import { checkDays } from './smokeDays'
import { checkRecovery } from './smokeRecovery'
import { checkBackground } from './smokeBackground'
import { checkContent } from './smokeContent'
import { popupOf, showPopup } from './popup'
import { checkOpenSources } from './smokeOpen'
import { checkEdit } from './smokeEdit'
import { checkArchive, checkDelete, checkPause } from './smokeManage'
import { checkPopup } from './smokePopup'
import { checkPrivacy } from './smokePrivacy'
import { checkTasks } from './smokeTasks'
import { checkProgress } from './smokeProgress'
import { checkResume } from './smokeResume'
import { checkStorage } from './smokeStorage'
import { checkWatchFiles } from './smokeWatch'
import { checkSuggestFiles } from './smokeSuggestions'
import { checkWorks } from './smokeWorks'
import { checkWidget } from './smokeWidget'
import { fileExtensions } from './sourceFile'
import { createFileWatcher } from './watchFiles'
import { pageKeyOf } from './webAddress'
import { createWebReceiver } from './webReceiver'
import { setFolded, widgetOptions } from './widget'
import { openStore, type WorkStore } from './workStore'

const smoke = process.argv.includes('--ieoon-smoke')
app.setName('이어온')
if (smoke) {
  // 테스트가 실제 사용자 데이터를 읽거나 바꾸지 않도록 매번 새 임시 폴더를 쓴다.
  const tempDir = mkdtempSync(join(tmpdir(), 'ieoon-smoke-'))
  app.setPath('userData', tempDir)
  fileSearch.find = async () => []
  app.on('quit', () => {
    try {
      rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 })
    } catch (error) {
      console.warn('임시 폴더를 지우지 못했어요.', error)
    }
  })
}
const dataDir = join(app.getPath('userData'), 'ieoon-data')
let store: WorkStore | undefined
// 열지 못하면 IPC가 거절되고 화면이 오류를 안내한다. 다음 요청 때 다시 시도한다.
function getStore() {
  if (!store) {
    store = openStore(dataDir, undefined, target => activity.excludes(target))
    activity.settle()
    // 앱이 꺼진 동안 바뀐 내용을 첫 화면부터 반영한다. 전체 기록을 멈춘 동안에는 읽지 않는다.
    if (!activity.status().paused) store.refreshFiles()
    syncWatcher(store.watchedPaths())
  }
  return store
}
const syncWatcher = createFileWatcher(refresh)

/** 등록한 파일을 다시 확인하고, 바뀌었으면 열린 화면에 최신 상태를 보낸다. */
function refresh(paths?: string[]) {
  if (!store) return
  syncWatcher(store.watchedPaths())
  activity.settle()
  if (activity.status().paused) return
  if (!store.refreshFiles(paths)) return
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('state:changed', store.getState())
}

// 인증 창을 만들기 전까지는 개발용 환경 변수로만 서버를 정한다.
const analysis = createAnalysis(getStore, () => ({
  url: process.env.IEOON_SERVER_URL ?? 'http://127.0.0.1:8000', token: process.env.IEOON_ACCESS_TOKEN ?? ''
}), () => activity.status().content, () => activity.exclusions())

const canReadWindows = process.platform === 'darwin' || process.platform === 'win32'
// Windows는 창 제목을 읽는 데 따로 권한이 필요 없다.
const allowed = () => process.platform === 'win32' || (canReadWindows && systemPreferences.isTrustedAccessibilityClient(false))
const activity = createActivity({
  file: join(dataDir, 'activity.json'),
  // 권한이 없거나 잠겼으면 창을 읽지 않는다.
  idle: () => !allowed() || powerMonitor.getSystemIdleState(60) === 'locked' ? Infinity : powerMonitor.getSystemIdleTime(),
  // 멈춘 동안 고친 파일은 다시 시작해도 가져오지 않는다.
  beforeResume: () => getStore().skipChanges(),
  onResume: () => {
    broadcast()
    // 멈춘 사이에 미뤄 둔 요약을 이어서 받는다.
    void handover.retry()
  }
})
const pdf = createPdfReader()
const web = createWebReceiver({ activity, file: join(dataDir, 'web.json'), notify: () => broadcast() })
const handover = createHandover({
  activity, pdf, getStore, group: analysis.group, analyze: analysis.analyzeWork,
  notify: broadcast, ...(smoke && { retryDelays: [] })
})
const categorize = createCategorizer({
  getStore, ask: analysis.categorize, notify: broadcast,
  allowed: () => !smoke && activity.status().consented && !activity.status().paused
})
function broadcast() {
  if (store) syncWatcher(store.watchedPaths())
  for (const win of BrowserWindow.getAllWindows()) {
    if (store) win.webContents.send('state:changed', store.getState())
    win.webContents.send('activity:changed', activityStatus())
  }
}
/** 화면에는 폴더 경로 대신 ID를 준다. */
const folderId = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 16)
function activityStatus(): ActivityStatus {
  const { consented, paused, pausedUntil, count, content, handledUntil } = activity.status()
  const { apps, sites, folders } = activity.exclusions()
  return {
    pausedUntil: pausedUntil ? new Date(pausedUntil).toISOString() : null,
    excluded: {
      apps: apps.map(({ bundle, name }) => ({ id: bundle, name })), sites: sites.map(site => ({ id: site, name: siteLabel(site) })),
      folders: folders.map(path => ({ id: folderId(path), name: basename(path) || path }))
    },
    recentApps: activity.apps().filter(({ bundle }) => !apps.some(app => app.bundle === bundle)).map(({ bundle, name }) => ({ id: bundle, name })),
    stored: { activity: count, works: store?.countWorks() ?? 0, excerpts: activity.pageCount() + (store?.countExcerpts() ?? 0) },
    supported: canReadWindows, consented, paused, count, content, web: web.status(), ...handover.status(),
    allowed: allowed(),
    handledUntil: handledUntil ? new Date(handledUntil).toISOString() : null
  }
}

/** 한 번 동의하면 그 뒤로는 켜고, 기록하고, 정리하는 일을 모두 알아서 한다. */
function startRecording() {
  activity.consent()
  // 개발용 Electron은 이 폴더를 모른 채 켜지므로 설치한 앱에서만 등록한다.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: true })
  // 권한이 없으면 macOS가 설정 화면으로 안내한다.
  if (process.platform === 'darwin' && !smoke) systemPreferences.isTrustedAccessibilityClient(true)
}

/** 본문 분석을 켜거나 끈다. 끄면 이미 읽은 글도 모두 지운다. */
function setContent(content: boolean) {
  activity.setContent(content)
  if (!content) {
    pdf.clear()
    getStore().dropExcerpts(() => true, true)
  }
  web.sync()
  broadcast()
}

/** 동의하기 전에는 켤 때마다 한 번 묻는다. 본문 분석은 이미 쓰던 사람에게도 따로 묻는다. */
async function askConsent() {
  const [win] = BrowserWindow.getAllWindows()
  if (!canReadWindows || smoke || !win) return
  if (!activity.status().consented) await askRecording(win)
  if (!activity.status().consented || activity.contentAsked()) return
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['본문 일부도 분석', '이름만 기록'], defaultId: 1, cancelId: 1,
    message: '보던 PDF와 웹페이지의 일부도 읽을까요?',
    detail: '무슨 주제를 어디까지 봤는지 알려 드리려면 본문이 필요해요. PDF는 첫 쪽과 마지막으로 본 쪽(글이 적으면 옆 쪽까지), 웹은 크롬 확장에서 직접 고른 사이트나 모든 사이트의 화면에 보이는 글만 읽어요. 모든 사이트를 골라도 메일, 은행, 메신저, 로그인 화면과 시크릿 창은 빼요.\n\n' +
      '자료마다 최대 500자를 이 PC에 7일 동안 두고, 정리할 때 AI 서버로 보내요. 연락처와 인증정보는 가리고, 원본 파일, 경로, 웹 주소는 보내지 않아요. ‘기록 중’에서 언제든 끌 수 있고, 끄면 읽어 둔 글을 지워요.'
  })
  setContent(response === 0)
}

async function askRecording(win: BrowserWindow) {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['동의하고 시작', '나중에'], defaultId: 0, cancelId: 1,
    message: '하던 일을 자동으로 기록할까요?',
    detail: '쓰는 앱의 이름, 창 제목, 열어 둔 파일과 웹 주소를 이 PC에 7일 동안 기록해요. 앱을 시작하거나 닫은 창을 다시 열거나 PC 잠금을 풀거나 작업을 보관하면 앱 이름, 창 제목, 작업 이름, 할 일, 문서 이름과 마지막 위치, .md·.txt·.csv 파일의 일부를 AI 서버로 보내 지난 작업을 정리해요. 파일 경로와 웹 주소는 보내지 않아요.\n\n' +
      '화면을 찍거나 키 입력을 기록하지 않아요. 메신저, 메일, 비밀번호 앱과 시크릿 창은 빼요. PC를 켜면 자동으로 시작하며, 첫 화면 오른쪽 위의 ‘기록 중’에서 언제든 멈출 수 있어요.'
  })
  if (response !== 0) return
  startRecording()
  for (const item of BrowserWindow.getAllWindows()) item.webContents.send('activity:changed', activityStatus())
}

function registerFiles(id: unknown, paths: string[]) {
  const state = getStore().addFiles(id, paths)
  syncWatcher(getStore().watchedPaths())
  return state
}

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
    const form = document.querySelector('form:has([name="title"])')
    form.elements.title.value = '   '
    form.requestSubmit()
    await until(() => form.querySelector('[role="alert"]'))
    form.elements.title.value = ' 보고서 초안 '
    form.requestSubmit()
    form.requestSubmit()
    await until(() => document.querySelector('h1').textContent === '보고서 초안')
    const { works, workId } = await window.ieoon.getState()
    const count = ${mockState.works.length + 2}
    const last = works[count - 1]
    return works.length === count && new Set(works.map(work => work.id)).size === count &&
      last.id === workId && last.title === '보고서 초안' &&
      !document.querySelector('[role="alert"]') && form.elements.title.value === '' &&
      !document.querySelector('section').textContent.includes('예시 데이터')
  })()`)
  if (!formOk) throw new Error('Create work form check failed')
}

async function checkSelectWork(win: BrowserWindow) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const select = (id: string): Promise<{ selected: WorkState; state: WorkState }> => run(`(async () => ({
    selected: await window.ieoon.selectWork(${JSON.stringify(id)}),
    state: await window.ieoon.getState()
  }))()`)

  const before: WorkState = await run('window.ieoon.getState()')
  if (!before.workId || !mockState.workId) throw new Error('No work to select')
  const rejected: boolean[] = await run(`Promise.all(['missing', '', 123, null, undefined, {}].map(id =>
    window.ieoon.selectWork(id).then(() => false, () => true)))`)
  if (!rejected.every(Boolean)) throw new Error('Invalid work id accepted')
  if (!isDeepStrictEqual(await run('window.ieoon.getState()'), before)) {
    throw new Error('Rejected work id changed state')
  }

  // 예시 작업으로 갔다가 새 작업으로 돌아와도 각 작업의 데이터가 그대로여야 한다.
  const trip = await select(mockState.workId)
  if (!isDeepStrictEqual(trip.selected, { ...mockState, works: before.works })) {
    throw new Error('Example work data was not preserved')
  }
  if (!isDeepStrictEqual(trip.state, trip.selected)) throw new Error('getState differs from selectWork result')
  const back = await select(before.workId)
  if (!isDeepStrictEqual(back.selected, before)) throw new Error('New work data was not preserved')
  if (!isDeepStrictEqual(back.state, before)) throw new Error('getState differs from selectWork result')

  // 모든 작업의 상태를 읽어도 선택은 그대로다.
  const all: WorkState[] = await run('window.ieoon.getAllStates()')
  if (all.length !== before.works.length ||
    !isDeepStrictEqual(all.find(({ workId }) => workId === before.workId), before) ||
    !isDeepStrictEqual(all.find(({ workId }) => workId === mockState.workId), trip.selected) ||
    !isDeepStrictEqual(await run('window.ieoon.getState()'), before)) throw new Error('Unexpected states of all works')

  // 섹션을 열지 못하면 안내를 띄우고 현재 작업을 유지한다.
  const opened = getStore()
  const { selectWork } = opened
  opened.selectWork = () => { throw new Error('Selection failed') }
  const current: string = await run(`(async () => {
    const until = async test => {
      while (!test()) await new Promise(resolve => setTimeout(resolve, 20))
    }
    const card = () => document.querySelector('[data-work="${mockState.workId}"]')
    document.querySelector('.back').click()
    await until(card)
    card().click()
    await until(() => document.querySelector('[role="alert"]'))
    return document.querySelector('[data-work][aria-current]').dataset.work
  })()`).finally(() => { opened.selectWork = selectWork })
  if (current !== before.workId) throw new Error('Failed selection moved the current work')

  const uiError: string | null = await run(`(async () => {
    const until = async test => {
      while (!test()) await new Promise(resolve => setTimeout(resolve, 20))
    }
    const form = document.querySelector('form:has([name="title"])')
    const alertBox = () => document.querySelector('[role="alert"]')
    const card = id => document.querySelector('[data-work="' + id + '"]')
    const home = async () => {
      if (!card(newId)) document.querySelector('.back').click()
      // 작업이 많으면 최근 작업만 섹션에 있어 전체 목록에서 찾는다.
      await until(() => card(newId) || document.querySelector('.show-all'))
      if (!card(newId)) document.querySelector('.show-all').click()
      await until(() => card(newId)?.getAttribute('aria-disabled') === 'false')
    }
    const pick = id => card(id).click()
    const shown = title => until(() => document.querySelector('h1').textContent === title && !card(newId))
    const hasExample = () => document.querySelector('section').textContent
      .includes(${JSON.stringify(mockState.briefing?.summary[0].text)})
    const tripId = ${JSON.stringify(mockState.workId)}
    const newId = ${JSON.stringify(before.workId)}
    const count = ${before.works.length}

    // 앞에서 실패한 선택의 안내가 남아 있다. 작업이 6개보다 많으면 최근 5개만 섹션으로 보인다.
    await home()
    if (document.querySelectorAll('[data-work]').length !== (count > 6 ? 5 : count)) return 'Sections do not match works'

    // 전환 중에 제출한 생성은 무시한다.
    form.elements.title.value = '끼어든 작업'
    pick(tripId)
    form.requestSubmit()
    await shown('부산 여행 준비')
    if (alertBox()) return 'Error remained after selection'
    if (!hasExample()) return 'Example briefing is missing'
    let state = await window.ieoon.getState()
    if (state.workId !== tripId || state.works.length !== count) return 'Create ran during selection'

    await home()
    pick(newId)
    await shown('보고서 초안')
    if (hasExample()) return 'Previous briefing remained'

    // 생성 중에 고른 작업은 무시한다.
    await home()
    form.elements.title.value = '여행 후기'
    form.requestSubmit()
    pick(tripId)
    await shown('여행 후기')
    state = await window.ieoon.getState()
    if (state.works.length !== count + 1 || state.workId !== state.works[count].id) return 'Selection ran during create'
    return null
  })()`)
  if (uiError) throw new Error(uiError)
}

let background: ReturnType<typeof startBackground>

async function openWindow() {
  const win = new BrowserWindow({
    ...widgetOptions(), title: '이어온', show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      // 점검하는 동안 창이 숨으면 타이머가 1초 간격으로 느려져 제한 시간을 넘긴다.
      ...(smoke && { backgroundThrottling: false })
    }
  })
  background.keep(win)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  const url = process.env.ELECTRON_RENDERER_URL
  if (!app.isPackaged && !smoke && url) await win.loadURL(url)
  else await win.loadFile(join(__dirname, '../renderer/index.html'))
  if (!smoke) background.show()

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
    await checkSelectWork(win)
    await checkSelectFiles(win, dataDir)
    await checkSuggestFiles(win, dataDir)
    await checkOpenSources(win, dataDir, registerFiles)
    await checkWatchFiles(win, dataDir, registerFiles)
    await checkBackground(win, background.menu, handover)
    await checkWidget(win)
    await checkPopup(win, background.menu)
    const reopen = async () => {
      store = undefined
      const loaded = new Promise<void>(resolve => win.webContents.once('did-finish-load', () => resolve()))
      win.webContents.reload()
      await loaded
    }
    await checkPause(win, dirname(dataDir))
    await checkDelete(win, dirname(dataDir))
    await checkArchive(win, dirname(dataDir))
    await checkEdit(win, dirname(dataDir))
    await checkTasks(win, dataDir, reopen)
    await checkWorks(win, dataDir, reopen)
    await checkResume(win, dataDir, reopen)
    await checkProgress(win, join(__dirname, '../renderer/index.html'))
    await checkAnalysis(win, dataDir, reopen, (id, action) => getStore().updateTask(mockState.workId, id, { action }))
    await checkStorage(win, dataDir, reopen)
    await checkActivity(dirname(dataDir))
    await checkRecovery(dirname(dataDir))
    await checkDays(dirname(dataDir))
    await checkPrivacy(win, dirname(dataDir), async () => {
      // 저장 점검이 손상된 목록을 남긴다. 점검용 임시 폴더라 비우고 예시부터 다시 시작한다.
      rmSync(dataDir, { recursive: true, force: true })
      await reopen()
    })
    await checkContent(dirname(dataDir))
    console.log('PASS: Electron, preload, getState, createWork, selectWork, getAllStates, selectFiles, suggestFiles, openSources, onChange, background, resize, popup, setPaused, deleteWork, archive, edit, updateTask, work list, pins, resume, progress, analyze, storage, activity, recovery, days, privacy, content, React')
    // 트레이의 종료 메뉴로 끝낸다. 창이 종료를 막으면 제한 시간을 넘겨 실패한다.
    background.menu.getMenuItemById('quit')?.click()
  }
}

function start() {
  openWindow().catch(fail)
}
function fail(error: unknown) {
  console.error(error)
  app.exit(1)
}
function assertMainFrame(event: IpcMainInvokeEvent) {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid frame')
}

async function main() {
  await app.whenReady()
  background = startBackground({
    openWindow: start, refresh: () => refresh(), detectLock: !smoke,
    onReturn: () => { if (canReadWindows || smoke) void handover.run().then(categorize) }
  })
  ipcMain.handle('state:get', event => {
    assertMainFrame(event)
    return getStore().getState()
  })
  ipcMain.handle('state:all', event => {
    assertMainFrame(event)
    return getStore().getAllStates()
  })
  ipcMain.handle('work:create', (event, title: unknown) => {
    assertMainFrame(event)
    return getStore().createWork(title)
  })
  ipcMain.handle('work:select', (event, id: unknown) => {
    assertMainFrame(event)
    return getStore().selectWork(id)
  })
  ipcMain.handle('work:pause', (event, id: unknown, paused: unknown) => {
    assertMainFrame(event)
    const state = getStore().setPaused(id, paused)
    syncWatcher(getStore().watchedPaths())
    return state
  })
  ipcMain.handle('work:delete', (event, id: unknown) => {
    assertMainFrame(event)
    activity.forget(getStore().getWindows(id), getStore().getDocs(id).map(({ path }) => path), getStore().getWeb(id).map(({ page }) => page))
    pdf.clear()
    const state = getStore().deleteWork(id)
    syncWatcher(getStore().watchedPaths())
    return state
  })
  ipcMain.handle('work:rename', (event, id: unknown, title: unknown) => {
    assertMainFrame(event)
    return getStore().renameWork(id, title)
  })
  ipcMain.handle('work:plan-merge', (event, keepId: unknown, removeId: unknown) => {
    assertMainFrame(event)
    return getStore().planMerge(keepId, removeId)
  })
  ipcMain.handle('work:plan-move', (event, fromId: unknown, sourceIds: unknown, toId: unknown) => {
    assertMainFrame(event)
    return getStore().planMove(fromId, sourceIds, toId)
  })
  ipcMain.handle('work:apply-edit', (event, planId: unknown) => {
    assertMainFrame(event)
    const state = getStore().applyEdit(planId)
    syncWatcher(getStore().watchedPaths())
    return state
  })
  ipcMain.handle('work:archive', (event, id: unknown) => {
    assertMainFrame(event)
    const state = getStore().archiveWork(id)
    syncWatcher(getStore().watchedPaths())
    void categorize()
    return state
  })
  ipcMain.handle('work:restore', (event, id: unknown) => {
    assertMainFrame(event)
    const state = getStore().restoreWork(id)
    syncWatcher(getStore().watchedPaths())
    return state
  })
  ipcMain.handle('work:category', (event, id: unknown, category: unknown) => {
    assertMainFrame(event)
    return getStore().setCategory(id, category)
  })
  ipcMain.handle('archive:get', event => {
    assertMainFrame(event)
    return getStore().getArchive()
  })
  ipcMain.handle('files:select', async (event, id: unknown) => {
    assertMainFrame(event)
    getStore().requireRecording(id)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) throw new Error('Window is closed')
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: '이 작업의 자료 선택', buttonLabel: '등록',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Markdown, 텍스트, CSV', extensions: fileExtensions }]
    })
    return canceled ? getStore().getState() : registerFiles(id, filePaths)
  })
  ipcMain.handle('files:suggest', (event, id: unknown) => {
    assertMainFrame(event)
    getStore().requireRecording(id)
    return suggestFiles(getStore().getFiles(id).map(({ path }) => path), path => activity.excludes({ path }))
  })
  ipcMain.handle('files:add-suggested', (event, id: unknown, ids: unknown) => {
    assertMainFrame(event)
    return registerFiles(id, suggestedPaths(ids))
  })
  ipcMain.handle('task:update', (event, id: unknown, key: unknown, patch: unknown) => {
    assertMainFrame(event)
    return getStore().updateTask(id, key, patch)
  })
  ipcMain.handle('analysis:preview', (event, id: unknown, sourceIds: unknown) => {
    assertMainFrame(event)
    return analysis.preview(id, sourceIds)
  })
  ipcMain.handle('analysis:run', (event, previewId: unknown) => {
    assertMainFrame(event)
    return analysis.analyze(previewId)
  })
  // 화면의 window.close()는 close 이벤트 없이 창을 없애 앱까지 끝낸다. Main에서 닫아야 창만 숨는다.
  ipcMain.handle('window:close', event => {
    assertMainFrame(event)
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
  ipcMain.handle('window:fold', (event, folded: unknown) => {
    assertMainFrame(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (win) setFolded(win, folded === true)
  })
  ipcMain.handle('sources:open', async (event, id: unknown, sourceIds: unknown) => {
    assertMainFrame(event)
    for (const item of getStore().getWeb(id)) {
      if (!Array.isArray(sourceIds) || !sourceIds.includes(item.id)) continue
      // 정리한 뒤에 더 읽었으면 그 위치가 최신이다.
      const scroll = activity.placeOf(item.page) ?? item.scroll
      if (scroll?.y) web.restore(item.page, scroll)
    }
    for (const { id: sourceId, url } of getStore().getApps(id)) {
      if (!url || !Array.isArray(sourceIds) || !sourceIds.includes(sourceId)) continue
      const scroll = activity.placeOf(pageKeyOf(url))
      if (scroll) web.restore(pageKeyOf(url), scroll)
    }
    const result = await openSources(getStore().getFiles(id), getStore().getApps(id), getStore().getDocs(id), sourceIds, getStore().getWeb(id))
    // 열지 못한 자료가 있으면 안내를 볼 수 있게 앱 창을 그대로 둔다.
    if (result.failed.length) return result
    try {
      await showPopup(popupOf(getStore().getWork(id), result.opened))
    } catch (error) {
      console.warn('요약 팝업을 띄우지 못했어요. 자료는 열었어요.', error)
    }
    return result
  })
  ipcMain.handle('activity:get', event => {
    assertMainFrame(event)
    return activityStatus()
  })
  ipcMain.handle('activity:do', async (event, action: unknown) => {
    assertMainFrame(event)
    if (action === 'consent') startRecording()
    else if (action === 'pause') activity.setPaused(true)
    else if (action === 'resume') {
      activity.setPaused(false)
      // 멈춘 사이에 미뤄 둔 요약을 이어서 받는다.
      void handover.retry()
    } else if (action === 'clear') {
      activity.clear()
      pdf.clear()
    } else if (action === 'read') {
      if (!activity.status().consented) throw new Error('Recording is not allowed')
      setContent(true)
    } else if (action === 'unread') setContent(false)
    else if (action === 'pair') web.issueCode()
    else if (action === 'summarize') {
      await handover.run(true)
      void categorize()
    }
    else if (action !== 'allow') throw new Error('Unknown action')
    if (process.platform === 'darwin' && !smoke && action === 'allow') systemPreferences.isTrustedAccessibilityClient(true)
    return activityStatus()
  })
  ipcMain.handle('activity:pause-for', (event, minutes: unknown) => {
    assertMainFrame(event)
    if (!Number.isInteger(minutes) || (minutes as number) < 1 || (minutes as number) > 24 * 60) throw new Error('멈출 시간이 올바르지 않아요.')
    activity.setPaused(true, minutes as number)
    return activityStatus()
  })
  ipcMain.handle('privacy:exclude', async (event, kind: unknown, value: unknown) => {
    assertMainFrame(event)
    if (kind === 'sites') {
      const site = siteOf(value)
      if (!site) throw new Error('사이트 주소를 확인해 주세요.')
      activity.exclude('sites', site)
    } else if (kind === 'apps') {
      const app = activity.apps().find(({ bundle }) => bundle === value)
      if (!app) throw new Error('최근에 쓴 앱에서 골라 주세요.')
      activity.exclude('apps', app)
    } else if (kind === 'folders') {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) throw new Error('Window is closed')
      const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: '기록에서 제외할 폴더', buttonLabel: '제외', properties: ['openDirectory'] })
      if (canceled || !filePaths[0]) return activityStatus()
      activity.exclude('folders', realpathSync.native(filePaths[0]))
    } else throw new Error('Unknown exclusion')
    pdf.clear()
    getStore().outdateHidden()
    broadcast()
    return activityStatus()
  })
  ipcMain.handle('privacy:include', (event, kind: unknown, id: unknown) => {
    assertMainFrame(event)
    const { apps, sites, folders } = activity.exclusions()
    if (kind === 'apps') {
      const app = apps.find(({ bundle }) => bundle === id)
      if (app) {
        getStore().skipChanges(target => activity.excludes(target))
        activity.include('apps', app)
      }
    } else if (kind === 'sites') {
      const site = sites.find(item => item === id)
      if (site) activity.include('sites', site)
    } else if (kind === 'folders') {
      const folder = folders.find(path => folderId(path) === id)
      // 제외한 동안 고친 내용은 해제해도 가져오지 않는다.
      if (folder) {
        getStore().skipChanges(target => activity.excludes(target))
        activity.include('folders', folder)
      }
    } else throw new Error('Unknown exclusion')
    broadcast()
    return activityStatus()
  })
  ipcMain.handle('privacy:erase', (event, scopes: unknown) => {
    assertMainFrame(event)
    const known: EraseScope[] = ['activity', 'works', 'excerpts']
    if (!Array.isArray(scopes) || !scopes.length || !scopes.every(scope => known.includes(scope))) throw new Error('지울 정보를 골라 주세요.')
    const works = getStore()
    // 정리 중이면 늦은 결과가 지운 내용을 되살리지 않게 먼저 기록 쪽을 비운다. 비울 때마다 진행 중인 정리가 무효가 된다.
    if (scopes.includes('works')) activity.forgetHandled()
    if (scopes.includes('activity')) activity.clear()
    if (scopes.includes('excerpts')) activity.clearPages()
    pdf.clear()
    try {
      if (scopes.includes('works')) works.deleteAll()
      if (scopes.includes('excerpts')) works.dropExcerpts(() => true, true)
    } finally {
      broadcast()
    }
    return activityStatus()
  })
  ipcMain.handle('site:remove', (event, origin: unknown) => {
    assertMainFrame(event)
    if (origin === '*') {
      web.endRun()
      activity.removeAllSites()
      getStore().dropExcerpts(item => !!item.origin && !activity.origins().includes(item.origin), true)
    } else {
      if (typeof origin !== 'string' || !activity.origins().includes(origin)) throw new Error('Unknown site')
      web.endRun()
      activity.removeOrigin(origin)
      getStore().dropExcerpts(item => item.origin === origin, true)
    }
    broadcast()
    return activityStatus()
  })
  openWindow().then(askConsent).catch(fail)
  if (canReadWindows && !smoke) {
    // 지난번에 켜 두었을 때의 기록을 정리한다. 새 기록은 다음 정리에 들어간다.
    void handover.run().then(categorize)
    activity.start()
    web.sync()
    powerMonitor.on('lock-screen', activity.flush)
    app.on('before-quit', activity.stop)
    app.on('before-quit', web.close)
  }
  // 감지를 놓쳤거나 폴더가 다시 생긴 경우를 위해 창으로 돌아올 때 한 번 더 확인한다.
  app.on('browser-window-focus', () => refresh())
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
if (smoke) setTimeout(() => app.exit(1), 60000)
// 잠금은 userData 폴더 단위다. 두 프로세스가 같은 파일을 서로 덮어쓰지 않게 한다.
if (app.requestSingleInstanceLock()) main().catch(fail)
else {
  console.log('이어온이 이미 실행 중이에요.')
  app.quit()
}
