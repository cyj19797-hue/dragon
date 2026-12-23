import assert from 'node:assert/strict'
import test from 'node:test'
import { createExample } from './example.ts'
import { failureOf, labelOf, spokenOf, untilRetry } from './progress.ts'

const retryAt = '2026-12-23T12:00:00.000Z'
const problem = { code: 'TIMEOUT', retryable: true, retryAt: null }
const failed = [{ workId: 'c', ...problem }]
const status = (progress, change = {}) => ({
  supported: true, consented: true, allowed: true, paused: false, pausedUntil: null, running: false,
  progress: { stage: 'idle', done: 0, total: 0, failed: [], grouping: null, ...progress }, ...change
})
const label = (progress, justDone = false, change) => {
  const { dot, lead = '', text } = labelOf(status(progress, change), justDone)
  return [dot, lead + text]
}

test('단계마다 버튼의 글과 점이 다르다', () => {
  assert.deepEqual(label({ stage: 'grouping' }), ['busy', '작업 분류 중…'])
  assert.deepEqual(label({ stage: 'summarizing', done: 2, total: 3 }), ['busy', '요약 중 2/3'])
  assert.deepEqual(label({ stage: 'done', done: 3, total: 3 }, true), ['', '정리 완료'])
  assert.deepEqual(label({ stage: 'done', done: 3, total: 3 }), ['', '기록 중'])
  for (const stage of ['waiting', 'failed']) assert.deepEqual(label({ stage, done: 2, total: 3, failed }), ['off', '2개 완료 · 1개 실패'])
  assert.deepEqual(label({ stage: 'failed', done: 0, total: 1, failed }), ['off', '1개 실패'])
  assert.deepEqual(label({ stage: 'waiting', grouping: { ...problem, retryAt } }), ['off', '분류 실패'])
  assert.deepEqual(label({}), ['', '기록 중'])
})
test('동의, 권한, 멈춤은 진행 상태보다 먼저 보인다', () => {
  assert.deepEqual(label({ stage: 'failed', failed }, false, { consented: false }), ['off', '자동 기록 켜기'])
  assert.deepEqual(label({ stage: 'failed', failed }, false, { allowed: false }), ['off', '기록 권한 필요'])
  assert.deepEqual(label({ stage: 'failed', failed }, false, { paused: true }), ['off', '기록 멈춤'])
  assert.match(label({}, false, { paused: true, pausedUntil: retryAt })[1], /까지 멈춤$/)
  assert.deepEqual(label({}, false, { running: true }), ['busy', '정리 중'])
})
test('읽어 주는 말은 개수가 바뀌어도 같다', () => {
  const at = done => spokenOf(status({ stage: 'summarizing', done, total: 3 }))
  assert.equal(at(1), at(2))
  assert.ok(at(1) && !/\d/.test(at(1)))
})
test('실패한 작업에만 표시가 붙는다', () => {
  const now = status({ stage: 'failed', failed })
  assert.deepEqual([failureOf(now, 'a'), failureOf(now, 'c'), failureOf(null, 'c')], [null, failed[0], null])
})
test('자동 재시도까지 남은 시간', () => {
  const at = new Date(100_000).toISOString()
  const after = now => untilRetry(at, now)
  assert.deepEqual([70_000, 100_000, -200_000].map(after), ['30초 후', '곧', '5분 후'])
})
test('예시 장면에서 다시 시도해 성공하면 실패가 사라진다', async () => {
  const { activity, api } = createExample('partial')
  const { progress } = await activity.getActivity()
  assert.deepEqual([progress.done, progress.total, progress.failed.length], [2, 3, 1])
  assert.ok((await api.getState()).works.some(({ id }) => id === progress.failed[0].workId))
  const seen = []
  activity.onActivity(next => seen.push(next))
  const after = await activity.setActivity('summarize')
  assert.ok(seen[0].running && seen[0].progress.failed.length === 1)
  assert.deepEqual([after.progress.stage, after.progress.done, after.progress.failed.length], ['done', 3, 0])
  assert.equal(createExample(null).activity, undefined)
})
