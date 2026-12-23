import assert from 'node:assert/strict'
import test from 'node:test'
import { needsRecentAI, recentOf } from '../shared/recent.ts'

const sources = [
  { id: 'browser', kind: 'app', evidence: '요금표\n예약 조건\n교통편' },
  { id: 'doc', kind: 'doc', evidence: '숙소.xlsx' }
]
const app = line => ({ sourceId: 'browser', line })
const doc = { sourceId: 'doc', line: 1 }
const state = recent => ({
  sources, recent, workId: 'w', revision: 2,
  briefing: { workId: 'w', revision: 2, recentText: 'AI 설명' }
})

test('단일 자료, 두 자료 이동, 왕복은 이전 AI 설명 없이 로컬에서 표시한다', () => {
  for (const [steps, phrase] of [
    [[doc], '숙소.xlsx'], [[app(1), doc], '이동했어요'],
    [[doc, app(1), doc], '돌아왔어요'], [[app(1), app(2), app(3)], '교통편']
  ]) {
    const work = state(steps)
    assert.equal(needsRecentAI(work), false)
    assert.ok(recentOf(work).text.includes(phrase))
    assert.deepEqual(recentOf(work), recentOf({ ...work, briefing: null }))
  }
})

test('세 항목을 오간 복합 흐름은 최신 AI 설명만 쓰고 근거가 빠지면 전송하지 않는다', () => {
  const work = state([app(1), doc, app(2)])
  assert.equal(needsRecentAI(work), true)
  assert.equal(recentOf(work).text, 'AI 설명')
  assert.equal(recentOf({ ...work, revision: 3 }).text, null)
  assert.equal(needsRecentAI({ ...work, sources: sources.slice(0, 1) }), false)
  assert.equal(recentOf(state([])), null)
  assert.equal(recentOf(state([app(4)])), null)
})
