import type { BrowserWindow } from 'electron'
import { cpSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { WorkState } from '../shared/state'
import { linkFile } from './smokeLink'
import { readSourceFile } from './sourceFile'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** 실제 파일을 저장해 감지부터 화면 갱신까지 확인한다. */
export async function checkWatchFiles(win: BrowserWindow, dir: string, add: (id: string, paths: string[]) => WorkState) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const made = `${dir}-watch`
  mkdirSync(made)
  const folder = realpathSync.native(made)
  const table = join(folder, '감지표.csv'.normalize('NFD'))
  const long = join(folder, '긴 글.md')
  const paragraphs = Array.from({ length: 200 }, (_, index) => `${index}번째 줄이다.`)
  writeFileSync(table, '숙소,기한\nB,')
  writeFileSync(long, ['# 제목', ...paragraphs].join('\n'))

  const { workId }: WorkState = await run(`window.ieoon.createWork('변경 감지')`)
  assert(!!workId, 'No work to watch')
  let last = add(workId, [table, long])
  // 등록 직전에 만든 파일의 알림이 늦게 와도 내용이 같으면 화면에 보내지 않는다.
  await run(`(() => {
    window.received = []
    window.stopReceiving = window.ieoon.onChange(state => window.received.push(state))
  })()`)
  await wait(600)
  const received = (): Promise<WorkState[]> => run('window.received')
  assert((await received()).length === 0, 'Unchanged file was reported')

  /** 저장 한 번에 상태가 한 번만 오고, 자료 수와 ID는 그대로여야 한다. */
  const expectChange = async (message: string, save: () => void) => {
    await run('window.received.length = 0')
    save()
    for (let tries = 0; tries < 150 && !(await received()).length; tries++) await wait(20)
    await wait(500)
    const states = await received()
    assert(states.length === 1, `${message}: ${states.length} updates`)
    const [state] = states
    assert(state.revision === last.revision + 1 && state.workId === workId, `${message}: unexpected version`)
    assert(isDeepStrictEqual(state.sources.map(({ id }) => id), last.sources.map(({ id }) => id)), `${message}: ids changed`)
    assert(!JSON.stringify(state).includes(folder) && !('files' in state), `${message}: path reached the renderer`)
    last = state
    return state.sources.map(({ evidence }) => evidence)
  }
  const expectQuiet = async (message: string, action: () => void) => {
    await run('window.received.length = 0')
    action()
    await wait(700)
    assert((await received()).length === 0, message)
    assert(isDeepStrictEqual(await run('window.ieoon.getState()'), last), `${message}: state changed`)
  }

  const [saved] = await expectChange('Burst save', () => {
    for (const text of ['1', '12', '12/2', '12/28']) writeFileSync(table, `숙소,기한\nB,${text}`)
  })
  assert(saved === '숙소,기한\nB,12/28', 'Saved content was not read')
  assert(await run(`document.querySelector('.sources').textContent.includes('B,12/28')`), 'Screen was not updated')
  await expectQuiet('Same content was reported', () => writeFileSync(table, '숙소,기한\nB,12/28'))
  await expectQuiet('Unregistered file was reported', () => writeFileSync(join(folder, '다른 글.md'), '비공개'))

  const [replaced] = await expectChange('Atomic save', () => {
    writeFileSync(`${table}.tmp`, '숙소,기한\nB,12/29')
    renameSync(`${table}.tmp`, table)
  })
  assert(replaced === '숙소,기한\nB,12/29', 'Replaced file was not read')

  // 앞 500자 밖을 고쳐도 바뀐 부분이 발췌에 담긴다.
  const [, far] = await expectChange('Far edit', () => {
    writeFileSync(long, ['# 제목', ...paragraphs.slice(0, 150), '결론을 여기서 고쳤다.', ...paragraphs.slice(151)].join('\n'))
  })
  assert(far.startsWith('# 제목\n…\n149번째') && far.includes('결론을 여기서 고쳤다.') &&
    Array.from(far).length <= 500, 'Far edit is missing from the excerpt')
  const [, cut] = await expectChange('Truncated file', () => {
    writeFileSync(long, ['# 제목', ...paragraphs.slice(0, 140)].join('\n'))
  })
  assert(cut.includes('139번째 줄이다.'), 'Truncated file has an unexpected excerpt')

  // 지운 파일은 마지막 발췌를 유지하고, 다시 생기면 이어서 갱신한다.
  await expectQuiet('Deleted file was reported', () => rmSync(table))
  await expectChange('Recreated file', () => writeFileSync(table, '숙소,기한\nB,12/30'))
  let linked = false
  await expectQuiet('Swapped link was read', () => {
    rmSync(table)
    linked = linkFile(join(folder, '다른 글.md'), table)
  })
  if (linked) {
    let refused = false
    try { readSourceFile(table, true) } catch { refused = true }
    assert(refused && readSourceFile(table).text === '비공개', 'Swapped link was not refused')
    rmSync(table)
  }
  await expectChange('Restored file', () => writeFileSync(table, '숙소,기한\nB,12/31'))

  // 꺼진 동안의 변경은 다시 열 때 반영하고, 일시정지한 작업은 읽지 않는다.
  const copy = `${dir}-offline`
  cpSync(dir, copy, { recursive: true })
  await expectChange('Save for offline check', () => writeFileSync(table, '숙소,기한\nB,1/1'))
  const file = join(copy, 'works', `${workId}.json`)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...data, paused: true }))
  assert(!openStore(copy).refreshFiles(), 'Paused work was refreshed')
  assert(!openStore(copy).refreshFiles([table]), 'Paused work was refreshed by a saved file')
  writeFileSync(file, JSON.stringify(data))
  const offline = openStore(copy)
  assert(offline.refreshFiles() && !offline.refreshFiles(), 'Offline change was not refreshed once')
  assert(offline.getState().sources[0].evidence === '숙소,기한\nB,1/1', 'Offline change is missing')

  // 지문이 없는 이전 저장 파일은 내용이 같으면 버전을 올리지 않고 지문만 채운다.
  const legacy = JSON.parse(readFileSync(join(dir, 'works', `${workId}.json`), 'utf8'))
  legacy.files = [{ id: legacy.files[0].id, path: legacy.files[0].path }]
  writeFileSync(file, JSON.stringify(legacy))
  const upgraded = openStore(copy)
  assert(!upgraded.refreshFiles() && upgraded.getState().revision === legacy.revision, 'Legacy file changed version')
  assert(Array.isArray(JSON.parse(readFileSync(file, 'utf8')).files[0].lines), 'Legacy file was not upgraded')

  await run('window.received.length = 0; window.stopReceiving()')
  writeFileSync(table, '숙소,기한\nB,1/2')
  await wait(700)
  assert((await received()).length === 0, 'Unsubscribed listener was called')
  assert(await run(`document.querySelector('.sources').textContent.includes('B,1/2')`), 'Screen stopped updating')
}
