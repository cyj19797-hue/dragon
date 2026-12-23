import assert from 'node:assert/strict'
import test from 'node:test'
import { createExample } from './example.ts'
import { isBusy, labelOf, markOf, spokenOf, untilRetry } from './progress.ts'

const failure = { workId: 'c', title: '회비', retry: 'manual' }
const status = (progress, change = {}) => ({
  supported: true, consented: true, allowed: true, paused: false, running: false,
  ...(progress && { progress: { done: 0, total: 0, failed: [], ...progress } }), ...change
})
const label = (progress, justDone = false, change) => {
  const { dot, lead = '', text } = labelOf(status(progress, change), justDone)
  return [dot, lead + text]
}

test('단계마다 버튼의 글과 점이 다르다', () => {
  assert.deepEqual(label({ stage: 'classifying' }), ['busy', '작업 분류 중…'])
  assert.deepEqual(label({ stage: 'summarizing', done: 2, total: 3 }), ['busy', '요약 중 2/3'])
  assert.deepEqual(label({ stage: 'done', done: 3, total: 3 }, true), ['', '정리 완료'])
  assert.deepEqual(label({ stage: 'done', done: 3, total: 3 }), ['', '기록 중'])
  assert.deepEqual(label({ stage: 'partial', done: 2, total: 3, failed: [failure] }), ['off', '2개 완료 · 1개 실패'])
  assert.deepEqual(label({ stage: 'empty' }), ['', '기록 중'])
})
test('진행 상태가 없는 지금의 Main과 멈춘 상태도 그대로 보인다', () => {
  assert.deepEqual(label(undefined, false, { running: true }), ['busy', '정리 중'])
  assert.deepEqual(label(undefined), ['', '기록 중'])
  assert.deepEqual(label({ stage: 'partial', failed: [failure] }, false, { paused: true }), ['off', '기록 멈춤'])
  assert.deepEqual(label(undefined, false, { consented: false }), ['off', '자동 기록 켜기'])
})
test('읽어 주는 말은 개수가 바뀌어도 같다', () => {
  const at = done => spokenOf(status({ stage: 'summarizing', done, total: 3 }).progress)
  assert.equal(at(1), at(2))
  assert.ok(at(1) && !/\d/.test(at(1)))
})
test('요약 중이거나 실패한 작업에만 표시가 붙는다', () => {
  const { progress } = status({ stage: 'summarizing', total: 3, current: { workId: 'b', title: '보고서' }, failed: [failure] })
  assert.deepEqual([markOf(progress, 'a'), markOf(progress, 'b'), markOf(undefined, 'b')], [null, { kind: 'busy' }, null])
  assert.deepEqual(markOf(progress, 'c'), { kind: 'failed', failure })
})
test('자동 재시도까지 남은 시간', () => {
  const at = new Date(100_000).toISOString()
  assert.deepEqual([70_000, 100_000, -200_000].map(now => untilRetry(at, now)), ['30초 후', '곧', '5분 후'])
  assert.equal(untilRetry(undefined), '')
})
test('예시 장면에서 다시 시도하면 실패가 바로 사라지고 정리를 마친다', async () => {
  const { activity, api } = createExample('partial')
  const { progress } = await activity.getActivity()
  assert.deepEqual([progress.done, progress.total, progress.failed.length], [2, 3, 1])
  assert.ok((await api.getState()).works.some(({ id }) => id === progress.failed[0].workId))
  const done = new Promise(resolve => activity.onActivity(next => { if (next.progress.stage === 'done') resolve(next) }))
  const started = await activity.retryWork(progress.failed[0].workId)
  assert.ok(isBusy(started) && !started.progress.failed.length)
  assert.equal((await done).progress.done, 3)
  assert.equal(createExample(null).activity, undefined)
})
