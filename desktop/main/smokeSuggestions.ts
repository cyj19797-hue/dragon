import type { BrowserWindow } from 'electron'
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { FileSuggestion, WorkState } from '../shared/state'
import { fileSearch, isUserFile, rank, type RecentFile } from './recentFiles'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** dir은 smoke 전용 임시 폴더다. 실제 사용자 파일 대신 정해 둔 사용 기록을 넣는다. */
export async function checkSuggestFiles(win: BrowserWindow, dir: string) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const made = join(`${dir}-recent`, '여행')
  mkdirSync(made, { recursive: true })
  const folder = realpathSync.native(made) // Spotlight처럼 링크를 푼 경로를 쓴다.
  const now = Date.now()
  const file = (name: string, useCount: number, usedDays: number | null, modifiedDays: number): RecentFile => {
    const path = join(folder, name)
    writeFileSync(path, name)
    const at = (days: number) => new Date(now - days * 86400000)
    return { path, useCount, lastUsedAt: usedDays === null ? null : at(usedDays), modifiedAt: at(modifiedDays) }
  }

  assert(isUserFile('/u', '/u/Documents/a.md'), 'User file was excluded')
  for (const path of ['/u/Library/a.md', '/u/p/node_modules/x/a.md', '/u/.config/a.md', '/other/a.md']) {
    assert(!isUserFile('/u', path), `Unexpected user file ${path}`)
  }

  if (process.platform === 'win32') {
    assert(isUserFile('C:\\u', 'C:\\u\\Documents\\a.md') && !isUserFile('C:\\u', 'D:\\a.md') &&
      !isUserFile('C:\\u', 'C:\\u\\AppData\\Local\\a.md'), 'Unexpected Windows user file')
  }

  const often = file('비교표.csv', 6, 1, 2)
  const recent = file('메모.md', 0, null, 0)
  const old = file('옛날.md', 3, 30, 6)
  const many = [1, 2, 3].map(index => file(`${index}.txt`, 0, null, 3 + index))
  assert(isDeepStrictEqual(rank([old, often, recent], now), [often, recent, old]), 'Unexpected ranking')

  const original = fileSearch.find
  const files = [...many, old, recent, often]
  fileSearch.find = async () => files
  try {
    // 추천은 화면에 없고 API로만 확인한다. 자료가 없는 새 작업에는 파일 추가 버튼만 보인다.
    const created: WorkState = await run(`(async () => {
      const form = document.querySelector('form:has([name="title"])')
      form.elements.title.value = '추천 작업'
      form.requestSubmit()
      while (document.querySelector('h1')?.textContent !== '추천 작업') await new Promise(resolve => setTimeout(resolve, 20))
      return window.ieoon.getState()
    })()`)
    const id = JSON.stringify(created.workId)
    assert(created.sources.length === 0, 'New work was not empty')
    const buttons: string[] = await run(`[...document.querySelectorAll('.sources button')].map(item => item.textContent + item.disabled)`)
    assert(isDeepStrictEqual(buttons, ['파일 추가false']), `Unexpected buttons for an empty work: ${buttons}`)

    const suggested: FileSuggestion[] = await run(`window.ieoon.suggestFiles(${id})`)
    assert(suggested.length === 5 && suggested[0].name === '비교표.csv' && suggested[1].name === '메모.md' &&
      suggested[0].folder === '여행' && suggested[0].useCount === 6, 'Unexpected suggestions')
    assert(!JSON.stringify(suggested).includes(dir), 'Suggestion exposed a path')
    assert(isDeepStrictEqual(await run(`window.ieoon.suggestFiles(${id})`), suggested), 'Suggestion ids changed')

    const refused: boolean[] = await run(`Promise.all([
      window.ieoon.suggestFiles('missing'), window.ieoon.addSuggested('missing', [${JSON.stringify(suggested[0].id)}]),
      ...[[], ['missing'], [null], null, 'x', [${JSON.stringify(suggested[0].id)}, 'missing']]
        .map(ids => window.ieoon.addSuggested(${id}, ids))
    ].map(call => call.then(() => false, () => true)))`)
    assert(refused.every(Boolean), 'Invalid suggestion was accepted')
    assert(isDeepStrictEqual(await run('window.ieoon.getState()'), created), 'Rejected suggestion changed state')

    // 고른 파일만 등록하고, 다음 추천에서는 뺀다.
    const added: WorkState = await run(`window.ieoon.addSuggested(${id}, [${JSON.stringify(suggested[0].id)}])`)
    assert(added.sources.length === 1 && added.sources[0].title === '비교표' &&
      added.sources[0].evidence === '비교표.csv', 'Picked file was not added')
    const next: FileSuggestion[] = await run(`window.ieoon.suggestFiles(${id})`)
    assert(next[0].name === '메모.md' && !next.some(({ name }) => name === '비교표.csv'), 'Registered file was suggested')

    // 추천한 뒤 사라진 파일은 등록하지 않는다.
    rmSync(recent.path)
    const gone: string | null = await run(`window.ieoon.addSuggested(${id}, [${JSON.stringify(next[0].id)}])
      .then(() => null, String)`)
    assert(gone !== null && !gone.includes(dir), 'Missing suggestion was accepted or leaked a path')

    // 조회에 실패해도 경로를 알리지 않는다.
    fileSearch.find = async () => { throw new Error(folder) }
    const error: string | null = await run(`window.ieoon.suggestFiles(${id}).then(() => null, String)`)
    assert(error !== null && !error.includes(folder), 'Failed search leaked a path')
  } finally {
    fileSearch.find = original
  }
}
