import assert from 'node:assert/strict'
import test from 'node:test'
import { dayLabel, formatMs, formatSpent, groupByTopic } from './topics.ts'

test('자료를 최근 주제부터 묶고 주제가 없는 자료는 마지막에 둔다', () => {
  const groups = groupByTopic({
    topics: [{ name: '동시성', minutes: 120 }, { name: '빈 주제', minutes: 3 }, { name: '스케줄링', minutes: 60 }],
    sources: [{ id: 'a' }, { id: 'b', topic: '스케줄링' }, { id: 'c', topic: '동시성' }, { id: 'd', topic: '스케줄링' }]
  })
  assert.deepEqual(groups.map(({ name, sources }) => [name, sources.map(({ id }) => id).join('')]), [['동시성', 'c'], ['스케줄링', 'bd'], [undefined, 'a']])
})

test('쓴 시간을 짧게 적는다', () => {
  assert.deepEqual([5, 60, 135, 0].map(formatSpent), ['5분', '1시간', '2시간 15분', ''])
})

test('날짜별 기록의 날짜와 시간을 적는다', () => {
  assert.deepEqual([600_000, 20_000, 5_400_000].map(formatMs), ['10분', '1분 미만', '1시간 30분'])
  assert.equal(dayLabel('2026-12-23', 2026), '12월 23일 (수)')
  assert.equal(dayLabel('2025-01-01', 2026), '2025년 1월 1일 (수)')
})
