import assert from 'node:assert/strict'
import test from 'node:test'
import { createExample } from './example.ts'

const suggestion = { key: 'k', evidenceHash: 'new', action: '추천 문구', reason: '이유', sourceIds: ['s'] }
const fromMain = change => ({
  works: [{ id: 'w', title: '작업' }], workId: 'w', revision: 3, tasksRevision: 2, paused: false, origins: [], updatedAt: null,
  sources: [{ id: 's', kind: 'file', title: '자료', evidence: '내용' }], tasks: [], answers: [], briefingAt: null, mode: 'mock',
  briefing: { workId: 'w', revision: 3, tasksRevision: 2, summary: [], suggestions: [suggestion], question: null }, ...change
})

test('예시로 바꾼 항목만 Main 상태에 덧씌우고 버전은 Main을 따른다', async () => {
  const { api, sync } = createExample(null)
  sync(fromMain())
  await api.updateTask('w', 'k', { status: 'done' })
  const state = sync(fromMain({ revision: 4, sources: [] }))
  assert.equal(state.tasks[0].status, 'done')
  assert.deepEqual([state.revision, state.tasksRevision, state.sources.length], [4, 2, 0])
})
test('근거가 바뀌어 다시 열린 일은 문구를 고쳐도 열려 있다', async () => {
  const { api, sync } = createExample(null)
  sync(fromMain({ tasks: [{ key: 'k', evidenceHash: 'old', action: '이전', status: 'done', userEdited: false }] }))
  const { tasks } = await api.updateTask('w', 'k', { action: '고친 문구' })
  assert.deepEqual(tasks, [{ key: 'k', evidenceHash: 'new', action: '고친 문구', status: 'open', userEdited: true }])
})
test('분석하는 동안 자료가 바뀌면 늦은 결과를 저장하지 않는다', async () => {
  const { api } = createExample('empty')
  const { workId } = await api.createWork('작업')
  await api.selectFiles(workId)
  const { previewId } = await api.preview(workId, ['a'])
  const analysis = api.analyze(previewId)
  await api.updateTask(workId, 'x', {}).catch(() => {})
  await api.answer(workId, 'q1', 'a')
  await analysis
  assert.equal((await api.getState()).briefing, null)
})
