import assert from 'node:assert/strict'
import test from 'node:test'
import { groupArchive } from '../shared/archive.ts'

const at = (day, hour) => new Date(2026, 11, day, hour).toISOString()
const items = [
  { id: 'a', at: at(22, 9), category: '여행' }, { id: 'b', at: null, category: null },
  { id: 'c', at: at(23, 0), category: '학업' }, { id: 'd', at: at(22, 23), category: '학업' }
]
const shape = by => groupArchive(items, by).map(({ key, items }) => [key, items.map(({ id }) => id).join('')])

test('같은 달의 기록은 최신순으로 모으고 날짜가 없는 기록은 마지막에 둔다', () => {
  assert.deepEqual(shape('date'), [['2026-12', 'cda'], ['', 'b']])
})
test('현지 자정에 연월을 바꾸고 다른 해의 같은 달은 구분한다', () => {
  const dates = [new Date(2025, 11, 31, 23, 59), new Date(2026, 0, 1), new Date(2026, 11, 1)]
  assert.deepEqual(groupArchive(dates.map(date => ({ at: date.toISOString() })), 'date').map(group => group.key),
    ['2026-12', '2026-01', '2025-12'])
  assert.deepEqual(groupArchive([], 'date'), [])
})
test('카테고리별은 정해 둔 순서로 묶고 미분류를 마지막에 둔다', () => {
  assert.deepEqual(shape('category'), [['학업', 'cd'], ['여행', 'a'], ['', 'b']])
  assert.deepEqual(groupArchive([], 'category'), [])
})
