import { BrowserWindow, shell } from 'electron'
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { documentOpener } from './places'
import { closePopup, isPopup } from './popup'
import type { WorkData } from './workSchema'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 할 일이 없어도 마지막으로 본 자료로 이어지는지 확인한다. 작업은 여기서만 만들고, 끝나면 파일을 되돌린다. */
export async function checkResume(win: BrowserWindow, dir: string, reopen: () => Promise<void>) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const until = async (test: string, message: string) => {
    for (let i = 0; i < 150; i++) {
      if (await run(`!!(${test})`)) return
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    throw new Error(message)
  }
  const indexFile = join(dir, 'index.json')
  const saved = readFileSync(indexFile, 'utf8')
  const fileOf = (id: string) => join(dir, 'works', `${id}.json`)
  const made = `${dir}-resume`
  mkdirSync(made)
  const folder = realpathSync.native(made)
  const put = (name: string) => {
    const path = join(folder, name)
    writeFileSync(path, name)
    return path
  }
  const pdf = put('운영체제 5장.pdf')
  const [note, table] = ['메모.md', '비교표.csv'].map(put)

  const base: WorkData = {
    revision: 1, tasksRevision: 0, paused: false, origins: [], sources: [], tasks: [], answers: [],
    mode: 'mock', briefing: null, briefingAt: null, updatedAt: '2026-12-01T10:00:00+09:00'
  }
  const asks = (workId: string, sourceIds: string[]): WorkData['briefing'] => ({
    workId, revision: base.revision, tasksRevision: 0, summary: [{ text: '정리하는 중이에요.', sourceIds: [] }], question: null,
    suggestions: [{ key: 'k', evidenceHash: 'h', action: '표 채우기', reason: '', sourceIds }]
  })
  const files: Pick<WorkData, 'sources' | 'files'> = {
    sources: [{ id: 'note', kind: 'file', title: '메모', evidence: '메모.md' }, { id: 'table', kind: 'file', title: '비교표', evidence: '비교표.csv' }],
    files: [{ id: 'note', path: note }, { id: 'table', path: table }]
  }
  const works: Record<string, Partial<WorkData>> = {
    // PDF만 읽고 끝낸 작업
    'resume-pdf': {
      sources: [{ id: 'pdf', kind: 'doc', title: '운영체제 5장', evidence: '운영체제 5장.pdf\n마지막 위치: 12쪽 (전체 30쪽)' }],
      docs: [{ id: 'pdf', path: pdf, bundle: 'com.apple.Preview', place: { unit: 'page', at: 12, of: 30 } }], recent: [{ sourceId: 'pdf', line: 1 }]
    },
    'resume-part': { ...files, briefing: asks('resume-part', ['note', 'table', 'gone']) },
    'resume-none': files,
    ...Object.fromEntries([1, 2, 3, 4].map(number => [`resume-more-${number}`, {}]))
  }
  const ids = Object.keys(works)

  const visible = win.isVisible()
  const { openPath } = shell
  const { open, go } = documentOpener
  const calls: string[] = []
  shell.openPath = async path => { calls.push(path); return '' }
  documentOpener.open = async (path, _bundle, place) => { calls.push(`${path}#${place?.at}`) }
  documentOpener.go = async () => {}
  try {
    for (const id of ids) writeFileSync(fileOf(id), JSON.stringify({ ...base, ...works[id] }))
    writeFileSync(indexFile, JSON.stringify({ version: 1, works: ids.map(id => ({ id, title: id })), workId: 'resume-part' }))
    await reopen()
    await until(`document.querySelector('.work:has([data-work="resume-pdf"]) .resume')`, 'Work without tasks has no resume button')

    // 작업 섹션, 왼쪽 패널, 전체 작업 목록이 같은 대상과 개수를 보인다.
    const section = (id: string) => run(`document.querySelector('.work:has([data-work="${id}"]) .about').textContent`) as Promise<string>
    const row = (id: string) => run(`document.querySelector('.all [data-work="${id}"]').textContent`) as Promise<string>
    const texts = { pdf: await section('resume-pdf'), part: await section('resume-part'), none: await section('resume-none') }
    assert(texts.pdf.includes('마지막으로 본 자료운영체제 5장 · 12쪽') && texts.pdf.includes('이어하기 · 운영체제 5장 ↗'), `Unexpected recent section: ${texts.pdf}`)
    assert(texts.part.includes('먼저 할 일표 채우기') && texts.part.includes('이어하기 · 자료 2개 ↗') && texts.part.includes('1개는 찾을 수 없어요'), `Unexpected task section: ${texts.part}`)
    assert(texts.none.includes('자료 고르기') && !texts.none.includes('이어하기') && !texts.none.includes('마지막으로 본'), `Unexpected empty section: ${texts.none}`)
    await run(`document.querySelector('.show-all').click()`)
    await until(`document.querySelector('.all [data-work="resume-pdf"]')`, 'List did not open')
    assert((await row('resume-pdf')).includes('이어하기 · 운영체제 5장') && (await row('resume-part')).includes('이어하기 · 자료 2개') &&
      !(await row('resume-none')).includes('이어하기'), 'List shows another target')
    await run(`document.querySelector('.all .back').click()`)
    const side = `document.querySelector('.opened:not([hidden]) .side-next')`

    // 이어할 자료가 없으면 작업을 열고 파일 추가로 옮긴다. 자료를 열지는 않는다.
    await run(`document.querySelector('.work:has([data-work="resume-none"]) .pick').click()`)
    await until(`${side} && document.activeElement.matches('#sources .add-file')`, 'Pick button did not lead to the file button')
    assert(!calls.length, 'Work without a target opened a source')
    await run(`document.querySelector('.opened .back').click()`)

    // 일부가 실패하면 나머지는 열고, 이름과 다시 고르기를 보인다.
    rmSync(table)
    await run(`document.querySelector('.work:has([data-work="resume-part"]) .resume').click()`)
    await until(`document.querySelector('#open-error')`, 'Partial failure was not shown')
    assert(await run(`document.querySelector('#open-error').textContent`) === '1개를 열었어요. ‘비교표’는 찾을 수 없어요.', 'Unexpected partial result')
    assert(isDeepStrictEqual(calls, [note]), `Unexpected files were opened: ${calls}`)
    assert(await run(`${side}.textContent.includes('이어하기 · 자료 2개 ↗') && ${side}.textContent.includes('1개는 찾을 수 없어요') &&
      document.querySelectorAll('.sources li .error').length === 1`), 'Panel differs from the section')
    await run(`document.querySelector('.notice button').click()`)
    await until(`document.activeElement.matches('#sources .add-file') && !document.querySelector('.notice')`, 'Pick again did not lead to the file button')
    await run(`document.querySelector('.opened .back').click()`)

    // PDF만 읽은 작업은 체크리스트가 비어 있어도 읽던 쪽으로 이어진다.
    calls.length = 0
    await run(`document.querySelector('.work:has([data-work="resume-pdf"]) .resume').click()`)
    await until(`document.querySelector('.notice')?.textContent === '자료 1개를 열었어요.'`, 'Recent source was not opened')
    assert(isDeepStrictEqual(calls, [`${pdf}#12`]), `Unexpected document was opened: ${calls}`)
    assert(await run(`${side}.textContent.includes('마지막으로 본 자료운영체제 5장 · 12쪽') && ${side}.textContent.includes('이어하기 · 운영체제 5장 ↗') &&
      document.querySelector('.tasks').textContent.includes('지금은 제안할 일이 없어요')`), 'Panel does not show the recent source')
    for (let tries = 0; tries < 100 && !BrowserWindow.getAllWindows().some(item => isPopup(item) && item.isVisible()); tries++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  } finally {
    closePopup()
    Object.assign(documentOpener, { open, go })
    shell.openPath = openPath
    if (visible) win.show()
    else win.hide()
    for (const id of ids) rmSync(fileOf(id), { force: true })
    writeFileSync(indexFile, saved)
    await reopen()
  }
}
