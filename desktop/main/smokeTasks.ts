import type { BrowserWindow } from 'electron'
import { cpSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Task, WorkState } from '../shared/state'
import { listTasks } from '../shared/tasks'
import { mockState } from './mockState'
import { openStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** 요약이 있는 예시 작업으로 확인하고, 끝나면 파일을 되돌린다. */
export async function checkTasks(win: BrowserWindow, dir: string, reopen: () => Promise<void>) {
  const run = (code: string) => win.webContents.executeJavaScript(code)
  const getState = (): Promise<WorkState> => run('window.ieoon.getState()')
  const { workId, briefing } = mockState
  assert(!!workId && !!briefing, 'Task check needs the example work')
  const { key, action, evidenceHash } = briefing.suggestions[0]
  const summary = JSON.stringify(briefing.summary[0].text)
  const file = join(dir, 'works', `${workId}.json`)
  const saved = readFileSync(file, 'utf8')
  const previous = (await getState()).workId

  // 근거가 같은 완료·삭제 항목은 그대로 두고, 근거가 달라지면 새 할 일로 본다.
  const done: Task = { key, action: '고친 문구', evidenceHash, status: 'done', userEdited: true }
  const other: Task = { ...done, key: 'old', status: 'open' }
  const same = listTasks({ workId, briefing, tasks: [other, done] })
  assert(same.length === 2 && same[0].status === 'done' && same[0].action === '고친 문구' && same[1].key === 'old', 'Task state was lost')
  const [renewed] = listTasks({ workId, briefing, tasks: [{ ...done, evidenceHash: 'before' }] })
  assert(renewed.status === 'open' && renewed.action === '고친 문구', 'Changed evidence kept the old status or lost the edit')
  assert(listTasks({ workId: 'another', briefing, tasks: [] }).length === 0, 'Suggestion of another work was listed')

  // 근거가 달라진 할 일을 바꿔도 고친 문구를 잃지 않는다. 다른 작업의 요약에 있는 할 일은 바꾸지 않는다.
  const copy = `${dir}-tasks`
  cpSync(dir, copy, { recursive: true })
  const copyFile = join(copy, 'works', `${workId}.json`)
  const data = JSON.parse(saved)
  writeFileSync(copyFile, JSON.stringify({ ...data, tasks: [{ ...done, evidenceHash: 'before' }] }))
  const store = openStore(copy)
  store.updateTask(workId, key, { status: 'dismissed' })
  assert(isDeepStrictEqual(JSON.parse(readFileSync(copyFile, 'utf8')).tasks, [{ ...done, status: 'dismissed' }]), 'Edited action was lost')
  writeFileSync(copyFile, JSON.stringify({ ...data, briefing: { ...briefing, workId: 'another' } }))
  let refused = false
  try { openStore(copy).updateTask(workId, key, { status: 'done' }) } catch { refused = true }
  assert(refused, 'Suggestion of another work was updated')

  await run(`window.ieoon.selectWork(${JSON.stringify(workId)})`)
  await reopen()
  const before = await getState()
  const update = (...args: unknown[]): Promise<WorkState> =>
    run(`window.ieoon.updateTask(${args.map(value => JSON.stringify(value) ?? 'undefined').join(', ')})`)
  const refusals: unknown[][] = [
    ['missing', key, { status: 'done' }], [workId, 'missing', { status: 'done' }], [workId, null, { status: 'done' }],
    [workId, key, null], [workId, key, {}], [workId, key, { status: 'x' }], [workId, key, { action: '  ' }],
    [workId, key, { action: 1 }], [workId, key, { action: 'a'.repeat(501) }], [workId, key, { status: 'done', userEdited: false }]
  ]
  for (const args of refusals) {
    assert(await update(...args).then(() => false, () => true), `Invalid task update was accepted: ${JSON.stringify(args)}`)
  }
  assert(isDeepStrictEqual(await getState(), before), 'Rejected update changed state')
  assert(isDeepStrictEqual(await update(workId, key, { status: 'open' }), before), 'Unchanged task raised the version')

  /** 화면을 조작한 뒤 저장된 할 일이 기대와 같아질 때까지 기다린다. */
  const act = async (code: string, expected: Partial<Task>, step: number) => {
    const ok = await run(`(async () => {
      const wait = async test => {
        for (let i = 0; i < 150 && !test(); i++) await new Promise(resolve => setTimeout(resolve, 20))
        return !!test()
      }
      const button = name => [...document.querySelectorAll('.tasks button')]
        .find(item => (item.getAttribute('aria-label') ?? item.textContent) === name)
      const box = () => document.querySelector('.tasks input[type="checkbox"]')
      if (!await wait(() => document.querySelector('.tasks') && !document.querySelector('.tasks button:disabled'))) return false
      ${code}
    })()`)
    assert(ok === true, `Task screen failed at step ${step}`)
    const state = await getState()
    assert(state.tasksRevision === before.tasksRevision + step && state.revision === before.revision, `Unexpected version at step ${step}`)
    assert(isDeepStrictEqual(state.tasks, [{ ...done, action, status: 'open', userEdited: false, ...expected }]), `Unexpected task at step ${step}`)
    assert(await run(`document.querySelector('section').textContent.includes(${summary})`), 'Summary disappeared')
  }
  const edited = { action: '취소 기한 전화로 묻기', userEdited: true }
  await act(`box().click()
    return wait(() => box().checked && !button('이어하기') && document.querySelector('.tasks').textContent.includes('남은 할 일이 없어요'))`,
  { status: 'done' }, 1)
  await act(`box().click()
    return wait(() => !box().checked && button('이어하기'))`, {}, 2)
  await act(`button(${JSON.stringify(`${action} 수정`)}).click()
    await wait(() => document.querySelector('.tasks [name="action"]'))
    document.querySelector('.tasks [name="action"]').value = '  ${edited.action} '
    document.querySelector('.tasks form').requestSubmit()
    return wait(() => !document.querySelector('.tasks form') && button('${edited.action} 수정'))`, edited, 3)
  await act(`button('${edited.action} 삭제').click()
    return wait(() => !box() && button('${edited.action} 되돌리기'))`, { ...edited, status: 'dismissed' }, 4)

  // 다시 실행해도 마지막 선택이 남는다.
  await reopen()
  await act(`return !box() && !!button('${edited.action} 되돌리기')`, { ...edited, status: 'dismissed' }, 4)
  await act(`button('${edited.action} 되돌리기').click()
    return wait(() => box() && !box().checked)`, edited, 5)

  // 저장에 실패하면 이전 상태를 유지하고 안내한다.
  renameSync(file, `${file}.bak`)
  mkdirSync(file)
  await act(`box().click()
    return wait(() => document.querySelector('#task-error') && !box().checked)`, edited, 5)
  rmdirSync(file)

  writeFileSync(file, saved)
  await reopen()
  await run(`window.ieoon.selectWork(${JSON.stringify(previous)})`)
  await reopen()
}
