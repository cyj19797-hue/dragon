import assert from 'node:assert/strict'
import test from 'node:test'
import { groupArchive } from '../shared/archive.ts'

const at = (day, hour) => new Date(2026, 11, day, hour).toISOString()
const items = [
  { id: 'a', at: at(22, 9), category: '여행' }, { id: 'b', at: null, category: null },
  { id: 'c', at: at(23, 0), category: '학업' }, { id: 'd', at: at(22, 23), category: '학업' }
]
const shape = by => groupArchive(items, by).map(({ key, items }) => [key, items.map(({ id }) => id).join('')])

test('날짜별은 최근 날짜부터, 날짜를 모르는 항목은 마지막에 둔다', () => {
  assert.deepEqual(shape('date'), [['2026-12-23', 'c'], ['2026-12-22', 'da'], ['', 'b']])
})
test('카테고리별은 정해 둔 순서로 묶고 미분류를 마지막에 둔다', () => {
  assert.deepEqual(shape('category'), [['학업', 'cd'], ['여행', 'a'], ['', 'b']])
  assert.deepEqual(groupArchive([], 'category'), [])
})
