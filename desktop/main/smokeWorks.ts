import type { BrowserWindow } from 'electron'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { mockState } from './mockState'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 작업이 6개보다 많을 때의 첫 화면과 전체 목록을 확인한다. 작업은 여기서만 만들고, 끝나면 파일을 되돌린다. */
export async function checkWorks(win: BrowserWindow, dir: string, reopen: () => Promise<void>) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const until = async (test: string, message: string) => {
    for (let i = 0; i < 100; i++) {
      if (await run(`!!(${test})`)) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error(message)
  }
  const ids = (): Promise<string[]> => run(`[...document.querySelectorAll('[data-work]')].map(item => item.dataset.work)`)
  const expect = async (wanted: string[], message: string) => {
    let now: string[] = []
    for (let i = 0; i < 100; i++) {
      now = await ids()
      if (isDeepStrictEqual(now, wanted)) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error(`${message}: ${now}`)
  }
  const click = (selector: string) => run(`document.querySelector('${selector}').click()`)
  // React가 바뀐 값을 알아채도록 원래 setter로 넣는다.
  const fill = (selector: string, value: string) => run(`(() => {
    const field = document.querySelector('${selector}')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${JSON.stringify(value)})
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })()`)

  const indexFile = join(dir, 'index.json')
  const saved = readFileSync(indexFile, 'utf8')
  const fileOf = (id: string) => join(dir, 'works', `${id}.json`)
  const example = JSON.parse(readFileSync(fileOf(mockState.workId!), 'utf8'))
  // 이름 순서와 시각 순서가 서로 다른 작업들. 14번째는 시각이 없고, 15번째는 파일이 손상됐다.
  const names = ['다', '하', '나', '카', '파', '마', '자', '사', '타', '라', '차', '바', '아', '가 새 작업', '가 손상']
  const works = names.map((title, index) => ({ id: `many-${index}`, title }))
  const id = (...numbers: number[]) => numbers.map(number => `many-${number}`)
  const open = async (list: typeof works, workId: string) => {
    list.forEach((work, index) => {
      const number = works.indexOf(work)
      writeFileSync(fileOf(work.id), number === 14 ? '{broken' : JSON.stringify({
        ...example, briefing: null, briefingAt: null, paused: index === 1,
        updatedAt: number === 13 ? null : new Date(Date.UTC(2026, 0, 20 - number)).toISOString()
      }))
    })
    writeFileSync(indexFile, JSON.stringify({ version: 1, works: list, workId }))
    await reopen()
    await until(`document.querySelector('.back')`, 'Work did not load')
  }

  const visible = win.isVisible()
  const original = win.getBounds()
  const { warn } = console
  console.warn = () => {}
  try {
    await run(`localStorage.clear()`)

    // 6개까지는 저장된 순서대로 모두 섹션이다.
    const six = [5, 4, 3, 2, 1, 0].map(number => works[number])
    await open(six, 'many-0')
    await expect(id(5, 4, 3, 2, 1, 0), 'Six works are not all sections')
    assert(await run(`!document.querySelector('.show-all')`), 'Six works have a list button')

    // 핀을 누른 순서대로 앞에 고정한다. 6개 이하면 나머지 순서는 그대로다.
    const pin = (number: number) => run(`(() => {
      const button = document.querySelector('.work:has([data-work="many-${number}"]) .pin')
      button.click()
      return document.activeElement === button
    })()`)
    await pin(1)
    await pin(4)
    await expect(id(1, 4, 5, 3, 2, 0), 'Few works were not pinned in clicked order')
    await pin(1)
    await pin(4)
    await expect(id(5, 4, 3, 2, 1, 0), 'Few works were not unpinned')

    // 연 작업의 핀도 첫 화면과 같은 상태를 쓴다.
    const pressed = `document.querySelector('.side .pin').ariaPressed`
    await click('[data-work="many-0"]')
    await until(`document.querySelector('.side .pin')?.checkVisibility() && ${pressed} === 'false'`, 'Opened work has no pin')
    await click('.side .pin')
    await until(`${pressed} === 'true'`, 'Opened work was not pinned')
    await click('.opened .back')
    await expect(id(0, 5, 4, 3, 2, 1), 'Pin of the opened work did not move its section')
    await pin(0)
    await expect(id(5, 4, 3, 2, 1, 0), 'Opened work was not unpinned')
    await until(`${pressed} === 'false'`, 'Pins of the two screens differ')

    // 7개부터는 최근 5개와 전체 작업 보기만 있고, 연 작업은 항상 보인다.
    await open([works[6], ...six], 'many-6')
    await expect(id(0, 1, 2, 3, 6), 'Recent works are not sections')
    assert(await run(`document.querySelectorAll('.work').length === 6 &&
      document.querySelector('.work:last-child .show-all').textContent === '전체 작업 보기'`), 'List button is missing')

    // 하나를 지워 6개가 되면 목록에서 섹션으로 돌아간다.
    await click('.show-all')
    await expect(id(0, 1, 2, 3, 4, 5, 6), 'List is not newest first')
    await click('[data-work="many-6"]')
    await until(`!document.querySelector('.all') && document.querySelector('.opened .back').checkVisibility()`, 'Work did not open from the list')
    await click('.opened .back')
    await until(`document.activeElement.dataset.work === 'many-6' && document.querySelector('.all')`, 'List did not come back to the opened work')
    await click('[data-work="many-6"]')
    await until(`!document.querySelector('.all')`, 'Work did not open again')
    await run(`(async () => {
      const button = name => [...document.querySelectorAll('.delete button')].find(item => item.textContent === name)
      button('작업 삭제').click()
      while (!button('지우기')) await new Promise(resolve => setTimeout(resolve, 20))
      button('지우기').click()
    })()`)
    await until(`document.querySelector('.works') && !document.querySelector('.show-all')`, 'Sections did not return after delete')
    await expect(id(5, 4, 3, 2, 1, 0), 'Unexpected sections after delete')

    // 많은 작업의 정렬. 시각이 없는 작업과 손상된 작업은 항상 맨 아래다.
    await open(works, 'many-7')
    await click('.show-all')
    const timed = Array.from({ length: 13 }, (_, index) => index)
    await expect(id(...timed, 13, 14), 'Unexpected newest order')
    await fill('.all select', 'oldest')
    await expect(id(...[...timed].reverse(), 13, 14), 'Unexpected oldest order')
    await fill('.all select', 'name')
    const named = id(2, 0, 9, 5, 11, 7, 12, 6, 10, 3, 8, 4, 1, 13, 14)
    await expect(named, 'Unexpected name order')
    const rows: string[] = await run(`[...document.querySelectorAll('.all li')].map(item => item.textContent)`)
    assert(rows[12].includes('기록 멈춤') && rows[11].includes('기록 중') && rows[14].includes('읽지 못해'), 'Row state is missing')
    assert(await run(`document.querySelector('.all select').labels[0].textContent.includes('정렬')`), 'Sort has no label')

    // 이름으로 찾고, 화살표로 줄을 옮긴다.
    await fill('.all input', ' 가 ')
    await expect(id(13, 14), 'Unexpected search result')
    await fill('.all input', '없는 이름')
    await until(`!document.querySelector('.all li') && document.querySelector('.all [role="status"]')`, 'Empty search has no message')
    await fill('.all input', '')
    await expect(named, 'Search was not cleared')
    const moved: string[] = await run(`['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp'].map((key, index) => {
      if (!index) document.querySelector('.all li button').focus()
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      return document.activeElement.dataset.work
    })`)
    assert(isDeepStrictEqual(moved, id(0, 9, 0, 2, 2)), `Arrow keys moved to ${moved}`)

    // 손상된 작업을 열지 못하면 목록에서 안내한다.
    await click('[data-work="many-14"]')
    await until(`document.querySelector('.all [role="alert"]')`, 'Failed open has no message')

    // 가장 작은 창에서도 넘치지 않고 줄만 스크롤된다.
    win.showInactive()
    win.setSize(360, 320)
    await until(`Math.abs(innerWidth - 360) <= 2 && Math.abs(innerHeight - 320) <= 2`, 'Window did not shrink')
    assert(await run(`(() => {
      const list = document.querySelector('.all ul')
      const last = list.lastElementChild.firstElementChild
      last.focus()
      const [box, row] = [list, last].map(item => item.getBoundingClientRect())
      return document.documentElement.scrollWidth <= innerWidth && list.scrollWidth <= list.clientWidth && document.querySelector('.columns').checkVisibility() &&
        list.scrollHeight > list.clientHeight && list.clientHeight >= 80 && box.bottom <= innerHeight + 1 && row.bottom <= box.bottom + 1
    })()`), 'List does not fit the smallest window')

    // 돌아가기와, 앱을 다시 켠 뒤에도 남는 정렬.
    await click('.all .back')
    await until(`document.activeElement.matches('.show-all')`, 'Back did not return to sections')
    await expect(id(0, 1, 2, 3, 7), 'Unexpected sections for many works')

    // 작업이 많아도 고정한 순서대로 앞에 오고, 네 개가 차면 더 고정할 수 없다. 앱을 다시 켜도 남는다.
    assert(await pin(3), 'Pin lost focus')
    await expect(id(3, 0, 1, 2, 7), 'First pin is not in front')
    await pin(1)
    await expect(id(3, 1, 0, 2, 7), 'Pins are not in clicked order')
    await pin(7)
    await pin(2)
    await expect(id(3, 1, 7, 2, 0), 'Unexpected pinned sections')
    assert(await run(`document.querySelector('.work:has([data-work="many-0"]) .pin').disabled`), 'Too many pins were allowed')
    await pin(1)
    await expect(id(3, 7, 2, 0, 1), 'Work was not unpinned')
    const scheme = `getComputedStyle(document.documentElement).colorScheme`
    assert(await run(scheme) === 'dark', 'Dark theme is not the default')
    await click('.controls .theme')
    await until(`${scheme} === 'light'`, 'Theme did not change')
    await reopen()
    await until(`document.querySelector('.show-all')`, 'Sections did not load')
    await expect(id(3, 7, 2, 0, 1), 'Pins were not remembered')
    assert(await run(scheme) === 'light', 'Theme was not remembered')
    await click('.controls .theme')
    await until(`${scheme} === 'dark'`, 'Theme did not change back')
    await click('.show-all')
    await until(`document.querySelector('.all select').value === 'name'`, 'Sort was not remembered')
  } finally {
    console.warn = warn
    await run(`localStorage.clear()`)
    win.setBounds(original)
    if (!visible) win.hide()
    for (const work of works) rmSync(fileOf(work.id), { force: true })
    writeFileSync(indexFile, saved)
    await reopen()
  }
}
