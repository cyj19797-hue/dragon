import type { BrowserWindow } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createActivity, type Sample } from './activity'
import { createHandover, type Group } from './handover'
import { openStore, writeJson, type WorkStore } from './workStore'

function assert(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const refuses = (job: () => unknown) => {
  try { job() } catch { return true }
  return false
}

/** 창마다 1분씩 쓴 기록을 AI가 정해 둔 답대로 나누게 한다. */
async function sortInto(dir: string, home: string, store: WorkStore, fronts: Sample[], groups: Group[], during = () => {}) {
  let time = Date.now() - 60 * 60_000
  let front = fronts[0]
  const activity = createActivity({ file: join(mkdtempSync(join(dir, 'log-')), 'activity.json'), sample: async () => front, idle: () => 0, now: () => time })
  activity.consent()
  for (front of fronts) {
    for (let passed = 0; passed < 65; passed += 5) {
      time += 5000
      await activity.tick()
    }
  }
  await createHandover({
    activity, home, getStore: () => store, notify: () => {},
    group: async () => { during(); return { body: { works: groups } } },
    analyze: async () => ({ error: { code: 'TIMEOUT', message: '' } })
  }).run()
}

/** 이름 변경, 합치기, 옮기기가 저장되고 자동 정리 뒤에도 유지되는지 확인한다. */
export async function checkEdit(win: BrowserWindow, base: string) {
  const dir = realpathSync.native(mkdtempSync(join(base, 'edit-')))
  const home = join(dir, 'home')
  mkdirSync(home)
  const storeDir = join(dir, 'store')
  const fileOf = (id: string) => join(storeDir, 'works', `${id}.json`)
  let failing = ''
  const store = openStore(storeDir, (file, value) => {
    if (failing && file.endsWith(failing)) throw new Error('Disk is full')
    writeJson(file, value)
  })
  const pdf = (name: string) => {
    const path = join(home, `${name}.pdf`)
    writeFileSync(path, name)
    return path
  }
  const [os1, os2, math] = ['스케줄링', '가상 메모리', '선형대수'].map(pdf)
  const front = (path: string, title: string): Sample => ({ app: 'Acrobat', bundle: 'win.acrobat', title, path })
  const add = (title: string, paths: string[]) => store.addActivity(null, title, {
    windows: [], paths: [], docs: paths.map(path => ({ path, bundle: 'win.acrobat' })), lastActiveAt: new Date().toISOString()
  })
  const first = add('OS 1강', [os1, math])
  const second = add('OS 2강', [os2, os1])
  const mathWork = store.createWork('수학').workId!
  const pathsOf = (target: WorkStore, id: string) => target.getDocs(id).map(({ path }) => path).sort()

  // 이름: 빈 이름과 너무 긴 이름은 거절하고, 바꾸면 요약을 갱신 대상으로 만든다.
  for (const value of ['', '  ', 1, null, '가'.repeat(81)]) assert(refuses(() => store.renameWork(first, value)), 'Invalid name was saved')
  const revision = store.getWork(first).data.revision
  store.renameWork(first, ' 운영체제 ')
  assert(store.getWork(first).title === '운영체제' && store.getWork(first).data.revision === revision + 1, 'Name was not changed')

  // 합치기: 확인한 계획만 한 번 실행하고, 그사이 바뀌었거나 저장에 실패하면 아무것도 바꾸지 않는다.
  assert(refuses(() => store.planMerge(first, first)) && refuses(() => store.planMerge(first, 'missing')), 'Invalid merge was planned')
  const old = store.planMerge(first, second)
  store.renameWork(second, 'OS 둘째')
  assert(refuses(() => store.applyEdit(old.planId)), 'Outdated plan was applied')
  const count = store.getState().works.length
  for (const file of ['index.json', `${first}.json`]) {
    const failed = store.planMerge(first, second)
    failing = file
    assert(refuses(() => store.applyEdit(failed.planId)), 'Failed merge was reported as done')
    failing = ''
    const kept = openStore(storeDir)
    assert(kept.getState().works.length === count && pathsOf(kept, first).length === 2 && pathsOf(kept, second).length === 2, 'Failed merge changed the works')
  }
  const plan = store.planMerge(first, second)
  assert(plan.sources === 3 && plan.duplicates.length === 1 && !plan.dropped.length, 'Unexpected merge plan')
  assert(store.applyEdit(plan.planId).workId === first && !existsSync(fileOf(second)), 'Works were not merged')
  assert(refuses(() => store.applyEdit(plan.planId)) && store.resolveWork(second) === first, 'Merged work was not resolved')

  // 옮기기: 등록되지 않은 자료는 거절하고, 고른 자료만 옮긴다.
  const mathSource = store.getDocs(first).find(({ path }) => path === math)!.id
  for (const ids of [[], ['missing'], null]) assert(refuses(() => store.planMove(first, ids, mathWork)), 'Invalid sources were planned')
  const failed = store.planMove(first, [mathSource], mathWork)
  failing = `${first}.json`
  assert(refuses(() => store.applyEdit(failed.planId)), 'Failed move was reported as done')
  failing = ''
  assert(!openStore(storeDir).getDocs(mathWork).length, 'Failed move changed the works')
  // 내준 작업을 되돌리지 못하면 받은 작업도 그대로 둔다. 다시 열어도 자료가 어느 한쪽에는 있어야 한다.
  const lossy = join(dir, 'lossy')
  let writes: string[] | undefined
  const broken = openStore(lossy, (file, value) => {
    if (writes) {
      if (file.endsWith('index.json')) throw new Error('Disk is full')
      if (writes.includes(file)) throw new Error('File is locked')
      writes.push(file)
    }
    writeJson(file, value)
  })
  const giver = broken.addActivity(null, '내줄 작업', { windows: [], paths: [], docs: [{ path: math, bundle: 'win.acrobat' }], lastActiveAt: new Date().toISOString() })
  const taker = broken.createWork('받을 작업').workId!
  const stuck = broken.planMove(giver, broken.getDocs(giver).map(({ id }) => id), taker)
  writes = []
  assert(refuses(() => broken.applyEdit(stuck.planId)), 'Stuck move was reported as done')
  writes = undefined
  for (const target of [broken, openStore(lossy)]) assert([giver, taker].some(id => pathsOf(target, id).includes(math)), 'Failed rollback lost the source')

  store.applyEdit(store.planMove(first, [mathSource], mathWork).planId)

  // 다시 열고 AI가 다르게 나눠도 사용자가 정한 이름과 자리를 지킨다.
  const again = openStore(storeDir)
  const check = (when: string) => {
    assert(pathsOf(again, first).join() === [os1, os2].sort().join(), `Merged sources were split ${when}`)
    assert(pathsOf(again, mathWork).join() === math, `Moved source came back ${when}`)
    assert(again.getWork(first).title === '운영체제', `Name was changed ${when}`)
  }
  check('after reopening')
  const before = again.getWork(mathWork).data.revision
  await sortInto(dir, home, again, [front(os1, 'a'), front(os2, 'b'), front(math, 'c')], [
    { workId: null, title: 'OS 새 작업', activityIds: ['a2'] }, { workId: first, title: 'OS 1강', activityIds: ['a1', 'a3'] }
  ])
  check('after sorting')
  assert(again.getWork(mathWork).data.revision > before, 'Activity was not added to the placed work')
  assert(again.getState().works.length === count - 1, 'Sorting made a work for placed sources')
  // 정리를 기다리는 동안 합쳐서 없어진 작업의 활동은 남은 작업에 넣는다. 새 자료는 AI의 답을 따른다.
  const fresh = pdf('파일 시스템')
  const late = again.createWork('늦은 작업').workId!
  await sortInto(dir, home, again, [front(fresh, 'd')], [{ workId: late, title: '늦은 작업', activityIds: ['a1'] }],
    () => again.applyEdit(again.planMerge(first, late).planId))
  assert(pathsOf(again, first).includes(fresh) && again.getState().works.length === count - 1, 'Late activity was lost')
  // 작업을 지우면 정해 둔 자리도 지운다. 경로가 남지 않아야 한다.
  assert(readFileSync(join(storeDir, 'index.json'), 'utf8').includes('.pdf'), 'Placement was not saved')
  again.deleteWork(first)
  again.deleteWork(mathWork)
  assert(!readFileSync(join(storeDir, 'index.json'), 'utf8').includes('.pdf'), 'Deleted placement remained')

  // 화면: 이름을 바꾸고, 합친 결과를 확인한 뒤 실행한다.
  const problem: string | null = await win.webContents.executeJavaScript(`(async () => {
    const until = async test => { while (!await test()) await new Promise(resolve => setTimeout(resolve, 20)) }
    const button = (area, name) => [...document.querySelectorAll(area + ' button')].find(item => item.textContent === name)
    const choose = (id, value) => {
      const select = document.getElementById(id)
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, value)
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    const make = async title => {
      if (document.querySelector('.back')?.checkVisibility()) document.querySelector('.back').click()
      await until(() => document.querySelector('.works') || document.querySelector('.all'))
      const form = document.querySelector('form:has([name="title"])')
      form.elements.title.value = title
      form.requestSubmit()
      await until(() => document.querySelector('h1')?.textContent === title)
      return (await window.ieoon.getState()).workId
    }
    const { works, workId } = await window.ieoon.getState()
    const other = await make('합쳐질 작업')
    const id = await make('바꿀 작업')
    button('.arrange', '이름 변경').click()
    await until(() => document.getElementById('rename-work'))
    document.getElementById('rename-work').value = '바꾼 작업'
    document.getElementById('rename-work').form.requestSubmit()
    await until(() => document.querySelector('h1')?.textContent === '바꾼 작업')
    await until(() => button('.arrange', '다른 작업과 합치기'))
    button('.arrange', '다른 작업과 합치기').click()
    await until(() => document.getElementById('merge-work'))
    if (!button('.arrange', '합치기').disabled) return 'Merge was allowed without a plan'
    choose('merge-work', other)
    await until(() => document.querySelector('.arrange .plan') && !button('.arrange', '합치기').disabled)
    if (!document.querySelector('.arrange .plan').textContent.includes('‘합쳐질 작업’ 작업이 없어지고')) return 'Merge result was not shown'
    if ((await window.ieoon.getState()).works.length !== works.length + 2) return 'Merged without confirmation'
    button('.arrange', '합치기').click()
    await until(async () => (await window.ieoon.getState()).works.length === works.length + 1)
    await until(() => button('.arrange', '이름 변경'))
    button('.delete', '작업 삭제').click()
    await until(() => button('.delete', '지우기'))
    button('.delete', '지우기').click()
    await until(() => document.querySelector('.works') && !document.querySelector('.back')?.checkVisibility())
    const left = (await window.ieoon.selectWork(workId)).works
    return JSON.stringify(left) === JSON.stringify(works) ? null : 'Unexpected works after merge'
  })()`)
  assert(problem === null, problem ?? '')
}
