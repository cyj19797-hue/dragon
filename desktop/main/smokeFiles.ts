import { dialog, type BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { WorkState } from '../shared/state'
import { linkFile } from './smokeLink'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** dir은 smoke 전용 임시 폴더다. 선택창은 사람이 눌러야 하므로 고른 결과만 대신 넣는다. */
export async function checkSelectFiles(win: BrowserWindow, dir: string) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const getState = (): Promise<WorkState> => run('window.ieoon.getState()')
  const before = await getState()
  const id = before.workId
  assert(!!id && before.sources.length === 0, 'File check needs a new selected work')

  const folder = `${dir}-sources`
  mkdirSync(folder)
  const put = (name: string, content: string | Uint8Array) => {
    const file = join(folder, name)
    writeFileSync(file, content)
    return file
  }

  const original = dialog.showOpenDialog
  let count = 0
  const opened = () => count
  let answer = { canceled: true, filePaths: [] as string[] }
  dialog.showOpenDialog = (async () => {
    count++
    return answer
  }) as typeof dialog.showOpenDialog
  const pick = (...filePaths: string[]): Promise<WorkState> => {
    answer = { canceled: false, filePaths }
    return run(`window.ieoon.selectFiles(${JSON.stringify(id)})`)
  }
  const rejects = async (message: string, ...filePaths: string[]) => {
    const state = await getState()
    const error = await pick(...filePaths).then(() => null, (reason: unknown) => String(reason))
    assert(error !== null, `${message} was accepted`)
    assert(!error.includes(folder), `${message} leaked a path`)
    assert(isDeepStrictEqual(await getState(), state), `${message} changed state`)
  }

  try {
    // 잘못된 작업 ID는 선택창도 열지 않는다. 취소하면 그대로다.
    const refused: boolean[] = await run(`Promise.all(['missing', '', 123, null, undefined, {}].map(id =>
      window.ieoon.selectFiles(id).then(() => false, () => true)))`)
    assert(refused.every(Boolean) && opened() === 0, 'Invalid work id opened the file dialog')
    const canceled = await run(`window.ieoon.selectFiles(${JSON.stringify(id)})`)
    assert(opened() === 1 && isDeepStrictEqual(canceled, before), 'Canceled selection changed state')

    // 화면의 버튼으로 등록하면 목록에 바로 보인다.
    const table = put('비교표.csv'.normalize('NFD'), '\uFEFF숙소,취소 기한\r\nB,\r\n')
    const long = put('메모.TXT', '😀'.repeat(600))
    answer = { canceled: false, filePaths: [table, long, table] }
    await run(`(async () => {
      const button = [...document.querySelectorAll('button')].find(item => item.textContent === '파일 추가')
      button.click()
      button.click()
      while (document.querySelectorAll('.sources li').length !== 2) await new Promise(resolve => setTimeout(resolve, 20))
    })()`)
    assert(opened() === 2, 'Double click opened two dialogs')
    // 발췌는 펼치지 않아도 보이고, 두 줄을 넘는 자료에만 ‘더 보기’가 붙는다.
    const cards: [string, boolean][] = await run(`(async () => {
      const cards = [...document.querySelectorAll('.sources li')]
      const more = card => card.querySelector('[aria-expanded]')
      while (!more(cards[1])) await new Promise(resolve => setTimeout(resolve, 20))
      return cards.map(card => [card.querySelector('.excerpt').textContent, !!more(card)])
    })()`)
    assert(await run(`[...document.querySelectorAll('.sources li .kind.file + .type')].map(item => item.textContent).join()`) === 'CSV,TXT', 'File types were not shown')
    assert(cards[0][0] === '숙소,취소 기한\nB,' && !cards[0][1] && cards[1][1], 'Excerpts were not shown on the cards')
    const added = await getState()
    assert(added.revision === before.revision + 1 && added.updatedAt !== null, 'Version was not updated')
    assert(added.sources.map(({ ext }) => ext).join() === 'csv,txt' && !readFileSync(join(dir, 'works', `${id}.json`), 'utf8').includes('"ext"'), 'File type was missing or saved')
    assert(added.sources.length === 2 && added.sources[0].id !== added.sources[1].id, 'Same file was added twice')
    assert(isDeepStrictEqual(added.sources.map(({ kind, title, evidence }) => [kind, title, evidence]), [
      ['file', '비교표', '숙소,취소 기한\nB,'], ['file', '메모', '😀'.repeat(500)]
    ]), 'Unexpected sources')
    assert(!JSON.stringify(added).includes(folder) && !('files' in added), 'Path reached the renderer')
    assert(isDeepStrictEqual((await getState()).works, before.works), 'File selection changed the work list')

    // 다시 연 저장소도 같은 파일을 알아보고, 내용이 같으면 버전을 올리지 않는다.
    const stored = readFileSync(join(dir, 'works', `${id}.json`), 'utf8')
    assert(isDeepStrictEqual(openStore(dir).addFiles(id, [table]), added), 'Registered path was not restored')
    assert(readFileSync(join(dir, 'works', `${id}.json`), 'utf8') === stored, 'Unchanged file was saved again')

    // 내용이 바뀐 파일은 링크로 골라도 같은 자료로 갱신한다. EUC-KR로 저장한 한글도 읽는다.
    writeFileSync(table, Uint8Array.of(0xb0, 0xa1, 0x2c, 0x42))
    const link = join(folder, 'link.csv')
    const updated = await pick(linkFile(table, link) ? link : table)
    assert(updated.revision === added.revision + 1 && updated.sources.length === 2, 'Changed file was not updated')
    assert(isDeepStrictEqual(updated.sources[0], { ...added.sources[0], evidence: '가,B' }), 'Changed file lost its id')

    // 하나라도 등록할 수 없으면 함께 고른 정상 파일도 등록하지 않는다.
    const good = put('정상.md', '# 정상')
    const hidden = join(folder, 'hidden.md')
    const linked = linkFile(put('비밀.pem', 'x'), hidden)
    const directory = join(folder, '폴더.md')
    mkdirSync(directory)
    await rejects('Unsupported extension', good, put('문서.pdf', 'x'))
    if (linked) await rejects('Link to an unsupported file', good, hidden)
    await rejects('Directory', good, directory)
    await rejects('Missing file', good, join(folder, '없음.md'))
    await rejects('Binary file', good, put('이진.txt', Uint8Array.of(65, 0, 66)))
    const many = Array.from({ length: 19 }, (_, index) => put(`${index}.md`, String(index)))
    await rejects('21st source', ...many)

    // 작업 파일 자리에 폴더를 두어 저장을 실패시킨다.
    const file = join(dir, 'works', `${id}.json`)
    renameSync(file, `${file}.bak`)
    mkdirSync(file)
    await rejects('Failed save', good)
    rmdirSync(file)
    renameSync(`${file}.bak`, file)

    // 일시정지한 작업은 읽지 않는다.
    const pausedDir = `${dir}-paused`
    mkdirSync(join(pausedDir, 'works'), { recursive: true })
    writeFileSync(join(pausedDir, 'index.json'), readFileSync(join(dir, 'index.json')))
    writeFileSync(join(pausedDir, 'works', `${id}.json`),
      JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), paused: true }))
    let blocked = false
    try { openStore(pausedDir).addFiles(id, [good]) } catch { blocked = true }
    assert(blocked, 'Paused work accepted a file')

    // 화면은 실패를 안내하고, 다음 등록에 성공하면 안내를 지운다. 20개까지는 등록된다.
    answer = { canceled: false, filePaths: many }
    await run(`(async () => {
      [...document.querySelectorAll('button')].find(item => item.textContent === '파일 추가').click()
      while (!document.querySelector('#files-error')) await new Promise(resolve => setTimeout(resolve, 20))
    })()`)
    answer = { canceled: false, filePaths: many.slice(0, 18) }
    await run(`(async () => {
      [...document.querySelectorAll('button')].find(item => item.textContent === '파일 추가').click()
      while (document.querySelectorAll('.sources li').length !== 20) await new Promise(resolve => setTimeout(resolve, 20))
    })()`)
    assert(await run(`!document.querySelector('[role="alert"]')`), 'Error remained after selection')
  } finally {
    dialog.showOpenDialog = original
  }
}
