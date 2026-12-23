import assert from 'node:assert/strict'
import test from 'node:test'
import { explain, formatTime, isStale, listItems, toOrigin } from './briefing.ts'

const suggestion = { key: 'k', evidenceHash: 'h1', action: '추천 문구', reason: '이유', sourceIds: ['s1'] }
const task = { key: 'k', evidenceHash: 'h1', action: '고친 문구', status: 'done', userEdited: false }
const state = (tasks, change = {}) => ({
  workId: 'w', revision: 1, tasksRevision: 1, tasks,
  briefing: { workId: 'w', revision: 1, tasksRevision: 0, summary: [], suggestions: [suggestion], question: null }, ...change
})

test('같은 근거로 끝낸 일은 다시 열리지 않는다', () => {
  for (const status of ['done', 'dismissed']) {
    const items = listItems(state([{ ...task, status }]))
    assert.equal(items.open.length, 0)
    assert.equal(items[status][0].action, '고친 문구')
  }
})
test('근거가 바뀌면 다시 열리고 고친 문구는 남는다', () => {
  const { open } = listItems(state([{ ...task, evidenceHash: 'h0', userEdited: true }]))
  assert.deepEqual([open[0].status, open[0].action, open[0].evidenceHash], ['open', '고친 문구', 'h1'])
})
test('이번 추천에 없는 할 일은 뒤에 남는다', () => {
  const { open } = listItems(state([{ ...task, key: 'old', status: 'open' }]))
  assert.deepEqual(open.map(item => item.key), ['k', 'old'])
})
test('다른 작업의 요약은 쓰지 않는다', () => {
  assert.equal(listItems(state([], { workId: 'other' })).open.length, 0)
})
test('자료가 바뀌면 이전 요약이고, 할 일만 바뀌면 아니다', () => {
  assert.equal(isStale(state([], { revision: 2 })), true)
  assert.equal(isStale(state([], { tasksRevision: 9 })), false)
})
test('HTTPS 사이트만 출처로 바꾼다', () => {
  assert.equal(toOrigin(' example.org/hotel?id=1#a '), 'https://example.org')
  for (const text of ['http://example.org', 'https://me:pw@example.org', 'localhost', 'javascript:alert(1)', '']) {
    assert.equal(toOrigin(text), null, text)
  }
})
test('시각은 오늘과 어제를 구분한다', () => {
  const now = new Date(2026, 11, 24, 9, 2)
  assert.match(formatTime(new Date(2026, 11, 24, 0, 0).toISOString(), now), /^오늘/)
  assert.match(formatTime(new Date(2026, 11, 23, 23, 59).toISOString(), now), /^어제/)
  assert.match(formatTime(new Date(2026, 11, 23, 0, 0).toISOString(), now), /^어제/)
  assert.match(formatTime(new Date(2026, 11, 22, 23, 59).toISOString(), now), /^12월 22일/)
})
test('모르는 오류도 안내한다', () => assert.equal(explain('???').fix, 'retry'))
