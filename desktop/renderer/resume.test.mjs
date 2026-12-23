import assert from 'node:assert/strict'
import test from 'node:test'
import { createExample } from './example.ts'
import { headingOf, openedText, resumeTargetOf, targetName } from './resume.ts'

const file = { id: 'f', kind: 'file', title: '메모', evidence: '내용' }
const pdf = { id: 'p', kind: 'doc', title: '운영체제 5장', evidence: '운영체제 5장.pdf\n마지막 위치: 12쪽 (전체 30쪽)\n12쪽: 스케줄링' }
const closed = { id: 'w1', kind: 'web', title: '예약 조건', evidence: '' }
const page = { id: 'w2', kind: 'web', title: '강의 안내', evidence: '강의 안내', canOpen: true }
const state = ({ ids, ...change } = {}) => ({
  works: [{ id: 'w', title: '작업' }], workId: 'w', revision: 1, tasksRevision: 0, sources: [file, pdf, closed, page], tasks: [],
  briefing: ids ? {
    workId: 'w', revision: 1, tasksRevision: 0, summary: [], question: null,
    suggestions: [{ key: 'k', evidenceHash: 'h', action: '정리하기', reason: '', sourceIds: ids }]
  } : null, ...change
})
const steps = (...ids) => ids.map(sourceId => ({ sourceId, line: 1 }))

test('할 일이 있으면 연결된 자료를 모두 연다', () => {
  const work = state({ ids: ['f', 'p', 'f'], recent: steps('w2') })
  const target = resumeTargetOf(work)
  assert.deepEqual(target, { kind: 'task', sourceIds: ['f', 'p'], missing: 0 })
  assert.equal(targetName(target), '자료 2개')
  assert.deepEqual(headingOf(work, target), { label: '먼저 할 일', text: '정리하기' })
})
test('연결 자료 일부가 사라지면 남은 자료만 열고 사라진 수를 알린다', () => {
  assert.deepEqual(resumeTargetOf(state({ ids: ['gone', 'f', 'lost'] })), { kind: 'task', sourceIds: ['f'], missing: 2 })
})
test('연결 자료가 모두 사라지면 마지막으로 본 자료를 열고, 할 일은 그대로 보인다', () => {
  const work = state({ ids: ['gone'], recent: steps('f', 'p') })
  const target = resumeTargetOf(work)
  assert.deepEqual(target, { kind: 'recent', sourceIds: ['p'], title: '운영체제 5장', place: '12쪽', missing: 1 })
  assert.equal(headingOf(work, target).label, '먼저 할 일')
})
test('할 일이 없으면 마지막으로 본 열 수 있는 자료 하나를 연다', () => {
  const work = state({ recent: steps('f', 'p') })
  const target = resumeTargetOf(work)
  assert.deepEqual(target, { kind: 'recent', sourceIds: ['p'], title: '운영체제 5장', place: '12쪽', missing: 0 })
  assert.deepEqual(headingOf(work, target), { label: '마지막으로 본 자료', text: '운영체제 5장 · 12쪽' })
  // 사라졌거나 열 수 없는 마지막 자료는 건너뛰고, 위치를 모르면 지어내지 않는다.
  assert.deepEqual(resumeTargetOf(state({ recent: steps('f', 'w1', 'gone') })),
    { kind: 'recent', sourceIds: ['f'], title: '메모', place: null, missing: 0 })
  assert.deepEqual(resumeTargetOf(state({ recent: steps('w2') })).sourceIds, ['w2'])
})
test('끝낸 할 일은 이어할 대상이 아니다', () => {
  const tasks = [{ key: 'k', evidenceHash: 'h', action: '정리하기', status: 'done', userEdited: false }]
  assert.equal(resumeTargetOf(state({ ids: ['f'], tasks, recent: steps('p') })).kind, 'recent')
})
test('흐름이 없으면 대상이 없다', () => {
  for (const recent of [undefined, []]) {
    const work = state({ recent })
    const target = resumeTargetOf(work)
    assert.deepEqual(target, { kind: 'none', sourceIds: [], missing: 0 })
    assert.equal(headingOf(work, target), null)
  }
})
test('열 수 없는 웹 자료만 있으면 대상이 없고, 사라진 자료로 세지 않는다', () => {
  assert.deepEqual(resumeTargetOf(state({ ids: ['w1'], sources: [closed], recent: steps('w1') })), { kind: 'none', sourceIds: [], missing: 0 })
})
test('연 결과를 개수와 이름으로 알린다', () => {
  assert.equal(openedText(2, 0, []), '자료 2개를 열었어요.')
  assert.equal(openedText(1, 1, ['비교표']), '1개를 열었어요. ‘비교표’는 찾을 수 없어요.')
  assert.equal(openedText(1, 2, ['비교표', '초안']), '1개를 열었어요. ‘비교표’, ‘초안’은 찾을 수 없어요.')
  assert.equal(openedText(0, 1, ['Lect1']), '‘Lect1’을(를) 열지 못했어요.')
  assert.equal(openedText(1, 1, []), '1개를 열었어요. 자료 1개는 찾을 수 없어요.')
})
test('작업을 합치거나 자료를 옮겨도 남은 자료로 이어진다', async () => {
  const merge = createExample(null).api
  const joined = await merge.applyEdit((await merge.planMerge('report', 'trip')).planId)
  const target = resumeTargetOf(joined)
  assert.deepEqual([joined.workId, target.missing], ['report', 0])
  assert.ok(target.kind !== 'none' && target.sourceIds.every(id => joined.sources.some(source => source.id === id)))

  const move = createExample(null).api
  await move.applyEdit((await move.planMove('trip', ['s2'], 'report')).planId)
  const left = resumeTargetOf(await move.selectWork('trip'))
  assert.deepEqual([left.kind, left.sourceIds, left.missing], ['task', ['s1'], 0])
})
