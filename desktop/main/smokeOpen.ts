import { BrowserWindow, shell } from 'electron'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { OpenResult, WorkState } from '../shared/state'
import { mockState } from './mockState'
import { closePopup, isPopup, popupOf } from './popup'
import { linkFile } from './smokeLink'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** add는 파일을 현재 작업에 등록한다. 실제 앱을 띄우지 않도록 여는 함수만 대신 넣는다. */
export async function checkOpenSources(win: BrowserWindow, dir: string, add: (id: string, paths: string[]) => WorkState) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const made = `${dir}-open`
  mkdirSync(made)
  const folder = realpathSync.native(made)
  const put = (name: string) => {
    const path = join(folder, name)
    writeFileSync(path, name)
    return path
  }
  const paths = ['열기.csv', '앱 없음.md', '삭제.md', '바뀜.md'].map(put)

  const popups = () => BrowserWindow.getAllWindows().filter(isPopup)
  const wasVisible = win.isVisible()
  win.showInactive()
  const original = shell.openPath
  const calls: string[] = []
  shell.openPath = async path => {
    calls.push(path)
    return path === paths[1] ? `No application for ${path}` : ''
  }
  try {
    const { workId }: WorkState = await run(`window.ieoon.createWork('자료 열기')`)
    assert(!!workId, 'No work to open')
    const before = add(workId, paths)
    const [good, noApp, gone, swapped] = before.sources.map(({ id }) => id)
    rmSync(paths[2])
    rmSync(paths[3])
    linkFile(put('실행.command'), paths[3])
    const open = (id: unknown, ids: unknown): Promise<OpenResult> =>
      run(`window.ieoon.openSources(${JSON.stringify(id)}, ${JSON.stringify(ids)})`)

    // 중복은 한 번만 열고, 실패한 자료가 있어도 나머지는 연다.
    const result = await open(workId, [gone, swapped, 'missing', noApp, good, good])
    assert(isDeepStrictEqual(result, { opened: [good], failed: [gone, swapped, 'missing', noApp] }), 'Unexpected open result')
    assert(isDeepStrictEqual(calls, [paths[1], paths[0]]), 'Unexpected file was opened')
    assert(!popups().length && win.isVisible(), 'Window was hidden although a source failed')

    // 다른 작업의 자료와 잘못된 요청은 열지 않는다.
    calls.length = 0
    assert(isDeepStrictEqual(await open(mockState.workId, [good]), { opened: [], failed: [good] }), 'Source of another work was opened')
    for (const [id, ids] of [['missing', [good]], [null, [good]], [workId, []], [workId, null], [workId, [1]], [workId, good]]) {
      assert(await open(id, ids).then(() => false, () => true), 'Invalid open request was accepted')
    }
    assert(calls.length === 0, 'Rejected request opened a file')
    assert(isDeepStrictEqual(await run('window.ieoon.getState()'), before), 'Opening changed state')

    // 화면: 성공하면 안내가 없고, 실패하면 자료 이름을 알린다.
    const loaded = new Promise<void>(resolve => win.webContents.once('did-finish-load', () => resolve()))
    win.webContents.reload()
    await loaded
    const alerts: (string | null)[] = await run(`(async () => {
      const wait = async test => {
        while (!test()) await new Promise(resolve => setTimeout(resolve, 20))
      }
      const button = name => [...document.querySelectorAll('button')].find(item => item.getAttribute('aria-label') === name)
      const alertText = () => document.querySelector('#open-error')?.textContent ?? null
      await wait(() => button('삭제 열기'))
      button('삭제 열기').click()
      await wait(alertText)
      const failed = alertText()
      await wait(() => !button('열기 열기').disabled)
      button('열기 열기').click()
      await wait(() => !alertText() && !button('열기 열기').disabled)
      const opened = alertText()
      document.querySelector('[data-work="${mockState.workId}"]').click()
      const resume = () => [...document.querySelectorAll('button')].find(item => item.textContent === '이어하기')
      await wait(() => resume() && !resume().disabled)
      resume().click()
      await wait(alertText)
      return [failed, opened, alertText()]
    })()`)
    assert(!!alerts[0]?.includes('삭제') && alerts[1] === null, 'Open result was not shown')
    // 주소를 모르는 웹 자료(B 숙소 예약 조건)는 열려고 하지 않는다.
    assert(!!alerts[2]?.includes('비교표') && !alerts[2].includes('B 숙소 예약 조건'), 'Resume did not use suggested sources')
    assert(isDeepStrictEqual(calls, [paths[0]]), 'Open button opened an unexpected file')
    // 모두 열었을 때만 앱 창 대신 그 작업의 팝업을 띄운다. 그 뒤에 실패한 열기는 새로 띄우지 않는다.
    for (let tries = 0; tries < 100 && !popups()[0]?.isVisible(); tries++) await new Promise(resolve => setTimeout(resolve, 20))
    const [popup] = popups()
    assert(popups().length === 1 && popup.isVisible() && !win.isVisible(),
      `Opening did not show one popup: ${popups().length}, ${popup?.isVisible()}, ${win.isVisible()}`)
    const text: string = await popup.webContents.executeJavaScript('document.body.innerText')
    assert(text.includes('자료 열기') && !text.includes('먼저 할 일'), 'Unexpected popup for a work without a briefing')

    // 저장된 요약과 첫 번째 남은 할 일을 쓴다.
    const { works, workId: tripId, ...data } = mockState
    const trip = { id: tripId!, title: works[0].title, data }
    const [first, second] = mockState.briefing!.suggestions
    const content = popupOf(trip)
    assert(content.title === '부산 여행 준비' && !!content.summary?.startsWith(mockState.briefing!.summary[0].text) && content.next === first.action, 'Unexpected popup content')
    const { key, action, evidenceHash } = first
    const done = popupOf({ ...trip, data: { ...data, tasks: [{ key, action, evidenceHash, status: 'done', userEdited: false }] } })
    assert(done.next === second?.action, 'Finished task was shown as next')
    await run(`window.ieoon.selectWork(${JSON.stringify(workId)})`)
  } finally {
    closePopup()
    if (!wasVisible) win.hide()
    shell.openPath = original
  }
}
