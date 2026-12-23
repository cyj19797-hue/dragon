import assert from 'node:assert/strict'
import test from 'node:test'
import { groupArchive } from '../shared/archive.ts'

const at = (day, hour) => new Date(2026, 11, day, hour).toISOString()
const items = [
  { id: 'a', at: at(22, 9), category: '여행' }, { id: 'b', at: null, category: null },
  { id: 'c', at: at(23, 0), category: '학업' }, { id: 'd', at: at(22, 23), category: '학업' }
]
const shape = by => groupArchive(items, by, new Date(2026, 11, 23)).map(({ key, items }) => [key, items.map(({ id }) => id).join('')])

test('주별 파일철은 여섯 개를 유지하고, 날짜 없는 기록은 오래전에 둔다', () => {
  assert.deepEqual(shape('date'), [['1주 전', 'cda'], ['2주 전', ''], ['3주 전', ''], ['4주 전', ''], ['5주 전', ''], ['오래전', 'b']])
  assert.equal(groupArchive([], 'date').length, 6)
})
test('현지 자정을 기준으로 7일 단위로 묶고 35일을 넘긴 기록은 오래전에 둔다', () => {
  const today = new Date(2027, 0, 3, 12)
  const dates = [36, 35, 29, 28, 22, 21, 15, 14, 8, 7, 0].map(days => ({
    days, at: new Date(2027, 0, 3 - days, days % 7 ? 23 : 0, days % 7 ? 59 : 0).toISOString()
  }))
  const groups = groupArchive(dates, 'date', today)
  assert.deepEqual(groups.map(group => group.items.map(item => item.days)),
    [[0, 7], [8, 14], [15, 21], [22, 28], [29, 35], [36]])
})
test('카테고리별은 정해 둔 순서로 묶고 미분류를 마지막에 둔다', () => {
  assert.deepEqual(shape('category'), [['학업', 'cd'], ['여행', 'a'], ['', 'b']])
  assert.deepEqual(groupArchive([], 'category'), [])
})
