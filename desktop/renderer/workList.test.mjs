import assert from 'node:assert/strict'
import test from 'node:test'
import { itemsOf, pinFirst, recentWorks, searchWorks, sortWorks } from './workList.ts'

const data = (workId, updatedAt, lastActiveAt) => ({ workId, updatedAt, lastActiveAt })
const state = (all, workId = null) => ({
  ...all.find(item => item.workId === workId), workId,
  works: [...all.map(item => ({ id: item.workId, title: item.workId })), { id: '가 손상', title: '가 손상' }]
})
const ids = items => items.map(({ id }) => id)
const all = [
  data('다', '2026-01-02T00:00:00Z'), data('나 새 작업', null), data('라', '2026-01-01T00:00:00Z', '2026-01-05T00:00:00Z'),
  // 시간대가 달라도 실제 시각으로 비교한다. 아래는 1월 2일 23시(UTC)다.
  data('가', '2026-01-03T08:00:00+09:00')
]

test('시각이 없는 작업과 읽지 못한 작업은 모든 정렬에서 맨 아래에 둔다', () => {
  const items = itemsOf(state(all), all)
  assert.deepEqual(ids(sortWorks(items, 'recent')), ['라', '가', '다', '나 새 작업', '가 손상'])
  assert.deepEqual(ids(sortWorks(items, 'oldest')), ['다', '가', '라', '나 새 작업', '가 손상'])
  assert.deepEqual(ids(sortWorks(items, 'name')), ['가', '다', '라', '나 새 작업', '가 손상'])
  assert.deepEqual(ids(items), ['다', '나 새 작업', '라', '가', '가 손상'])
})

test('최근 작업 5개를 고르고, 연 작업이 빠지면 마지막 자리에 넣는다', () => {
  const many = Array.from({ length: 8 }, (_, index) => data(`w${index}`, `2026-01-0${index + 1}T00:00:00Z`))
  const pick = workId => ids(recentWorks(itemsOf(state(many, workId), many), workId))
  assert.deepEqual(pick('w7'), ['w7', 'w6', 'w5', 'w4', 'w3'])
  assert.deepEqual(pick('w0'), ['w7', 'w6', 'w5', 'w4', 'w0'])
  assert.deepEqual(pick(null), ['w7', 'w6', 'w5', 'w4', 'w3'])
})

test('고정한 작업은 고정한 순서대로 앞에 두고, 연 작업의 자리는 남긴다', () => {
  const many = Array.from({ length: 8 }, (_, index) => data(`w${index}`, `2026-01-0${index + 1}T00:00:00Z`))
  const pick = (pins, workId = 'w7') => ids(recentWorks(itemsOf(state(many, workId), many), workId, pins))
  assert.deepEqual(pick(['w1', 'w6']), ['w1', 'w6', 'w7', 'w5', 'w4'])
  assert.deepEqual(pick(['w3', '지운 작업', 'w2', 'w1', 'w0'], 'w4'), ['w3', 'w2', 'w1', 'w0', 'w4'])
  assert.deepEqual(pick(['w4', 'w3', 'w2', 'w1', 'w0']), ['w4', 'w3', 'w2', 'w1', 'w7'])
})

test('작업이 적으면 고정한 작업만 앞으로 옮기고 나머지 순서는 그대로 둔다', () => {
  const items = itemsOf(state(all), all)
  assert.deepEqual(ids(pinFirst(items, ['가', '라'])), ['가', '라', '다', '나 새 작업', '가 손상'])
  assert.deepEqual(ids(pinFirst(items, [])), ids(items))
})

test('작업 이름을 대소문자와 앞뒤 공백, 자모 분리에 상관없이 찾는다', () => {
  const items = [{ id: '1', title: 'React 공부' }, { id: '2', title: '여행' }]
  assert.deepEqual(ids(searchWorks(items, ' react ')), ['1'])
  assert.deepEqual(ids(searchWorks(items, '여행'.normalize('NFD'))), ['2'])
  assert.deepEqual(ids(searchWorks(items, '')), ['1', '2'])
  assert.deepEqual(ids(searchWorks(items, '없음')), [])
})
