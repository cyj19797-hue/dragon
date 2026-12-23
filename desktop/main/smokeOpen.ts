import { shell, type BrowserWindow } from 'electron'
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { OpenResult, WorkState } from '../shared/state'
import { mockState } from './mockState'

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
    symlinkSync(put('실행.command'), paths[3])
    const open = (id: unknown, ids: unknown): Promise<OpenResult> =>
      run(`window.ieoon.openSources(${JSON.stringify(id)}, ${JSON.stringify(ids)})`)

    // 중복은 한 번만 열고, 실패한 자료가 있어도 나머지는 연다.
    const result = await open(workId, [gone, swapped, 'missing', noApp, good, good])
    assert(isDeepStrictEqual(result, { opened: [good], failed: [gone, swapped, 'missing', noApp] }), 'Unexpected open result')
    assert(isDeepStrictEqual(calls, [paths[1], paths[0]]), 'Unexpected file was opened')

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
      const picker = document.querySelector('#work-select')
      picker.value = ${JSON.stringify(mockState.workId)}
      picker.dispatchEvent(new Event('change', { bubbles: true }))
      const resume = () => [...document.querySelectorAll('button')].find(item => item.textContent === '이어하기')
      await wait(() => resume() && !resume().disabled)
      resume().click()
      await wait(alertText)
      return [failed, opened, alertText()]
    })()`)
    assert(!!alerts[0]?.includes('삭제') && alerts[1] === null, 'Open result was not shown')
    assert(!!alerts[2]?.includes('비교표') && alerts[2].includes('B 숙소 예약 조건'), 'Resume did not use suggested sources')
    assert(isDeepStrictEqual(calls, [paths[0]]), 'Open button opened an unexpected file')
    await run(`window.ieoon.selectWork(${JSON.stringify(workId)})`)
  } finally {
    shell.openPath = original
  }
}
