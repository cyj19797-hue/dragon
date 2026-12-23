import assert from 'node:assert/strict'
import test from 'node:test'
import { createExample } from './example.ts'
import { isStale } from './briefing.ts'
import { mergeWorks, moveSources, placeKeysOf } from '../shared/workEdit.ts'

const now = '2026-01-02T00:00:00.000Z'
const empty = {
  revision: 1, tasksRevision: 0, paused: false, origins: [], updatedAt: null,
  sources: [], tasks: [], answers: [], briefingAt: null, mode: null, briefing: null
}
const doc = (id, path, evidence = path) => ({ source: { id, kind: 'doc', title: path, evidence }, detail: { id, path, bundle: 'win.acrobat' } })
const work = (id, docs, change = {}) => ({
  id, data: { ...empty, sources: docs.map(({ source }) => source), docs: docs.map(({ detail }) => detail), seen: docs.map(({ source }) => source.id), ...change }
})
const suggestion = (key, sourceIds, evidenceHash = key) => ({ key, evidenceHash, action: key, reason: '', sourceIds })
const briefing = (workId, summary, suggestions) => ({ briefing: { workId, revision: 1, tasksRevision: 0, summary, suggestions, question: null }, briefingAt: now, mode: 'mock' })

test('합치면 중복 자료를 하나로 줄이고 할 일과 요약의 연결을 남은 자료로 옮긴다', () => {
  const keep = work('a', [doc('a1', 'C:/os.pdf', '예전')], { lastActiveAt: '2026-01-01T00:00:00Z', ...briefing('a', [{ text: 'A', sourceIds: ['a1'] }], []) })
  const remove = work('b', [doc('b1', 'C:/os.pdf', '최근'), doc('b2', 'C:/math.pdf')], {
    revision: 5, lastActiveAt: '2026-01-02T00:00:00Z', ...briefing('b', [{ text: 'B', sourceIds: ['b1', 'b2'] }], [suggestion('k', ['b1'])]),
    recent: [{ sourceId: 'b2', line: 1 }, { sourceId: 'b1', line: 1 }]
  })
  const before = JSON.parse(JSON.stringify([keep, remove]))
  const { data, duplicates, dropped } = mergeWorks(keep, remove, { now })
  assert.deepEqual([keep, remove], before)
  assert.deepEqual(data.sources.map(({ id, evidence }) => [id, evidence]), [['a1', '최근'], ['b2', 'C:/math.pdf']])
  assert.deepEqual([duplicates, dropped], [['C:/os.pdf'], []])
  assert.deepEqual(data.briefing.summary.map(({ sourceIds }) => sourceIds), [['a1'], ['a1', 'b2']])
  assert.deepEqual(data.briefing.suggestions[0].sourceIds, ['a1'])
  assert.deepEqual(data.recent.map(({ sourceId }) => sourceId), ['b2', 'a1'])
  assert.equal(data.revision, 6)
  assert.ok(isStale({ ...data, works: [], workId: 'a' }))
})

test('한도를 넘으면 오래된 자동 기록부터 빠지고 직접 고른 파일은 남는다', () => {
  const many = (prefix, count) => Array.from({ length: count }, (_, index) => doc(`${prefix}${index}`, `C:/${prefix}${index}.pdf`))
  const keep = work('a', many('a', 12), { lastActiveAt: '2026-01-02T00:00:00Z' })
  const remove = work('b', many('b', 12), { lastActiveAt: '2026-01-01T00:00:00Z' })
  remove.data.sources.push({ id: 'f', kind: 'file', title: '직접 고른 파일', evidence: '' })
  remove.data.files = [{ id: 'f', path: 'C:/f.md' }]
  const { data, dropped } = mergeWorks(keep, remove, { now })
  assert.equal(data.sources.length, 20)
  assert.deepEqual(dropped, [0, 1, 2, 3, 4].map(index => `C:/b${index}.pdf`))
  assert.ok(data.files.length === 1 && data.docs.length === 19 && data.seen.length === 19)
  assert.throws(() => moveSources(remove, ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'b8'], keep, { now }), /20개/)
})

test('같은 주제의 시간은 한 번씩만 더하고, 한쪽이 멈췄으면 멈춘 채로 둔다', () => {
  const keep = work('a', [], { topics: [{ name: '스케줄링', minutes: 10 }] })
  const remove = work('b', [], { paused: true, topics: [{ name: '스케줄링', minutes: 5 }, { name: '메모리', minutes: 3 }] })
  const { data } = mergeWorks(keep, remove, { now })
  assert.deepEqual(data.topics, [{ name: '스케줄링', minutes: 15 }, { name: '메모리', minutes: 3 }])
  assert.equal(data.paused, true)
})

test('끝낸 할 일은 자료 ID가 바뀌어도 끝난 채로 남고, 우연히 같은 key는 섞이지 않는다', () => {
  const task = (key, evidenceHash, status) => ({ key, evidenceHash, status, action: `${key} ${evidenceHash}`, userEdited: false })
  const hashes = (id, evidence) => evidence.split('\n').map(line => `${id}:${line}`)
  const keep = work('a', [doc('a1', 'C:/os.pdf', '줄')], { tasks: [task('same', 'x', 'open')] })
  const remove = work('b', [doc('b1', 'C:/os.pdf', '줄')], {
    tasks: [task('k', 'b1:줄', 'done'), task('same', 'y', 'dismissed')], done: [{ key: 'k', evidenceHash: 'b1:줄', action: 'k', at: now }]
  })
  const { data } = mergeWorks(keep, remove, { now, hashes })
  assert.equal(data.tasks.find(({ key }) => key === 'k').evidenceHash, 'a1:줄')
  assert.equal(data.done[0].evidenceHash, 'a1:줄')
  assert.deepEqual(data.tasks.map(({ status }) => status), ['open', 'done', 'dismissed'])
  assert.equal(new Set(data.tasks.map(({ key }) => key)).size, 3)
})

test('옮기면 그 자료만 쓰는 할 일이 함께 가고, 걸쳐 있는 할 일은 남은 자료만 가리킨다', () => {
  const from = work('a', [doc('os', 'C:/os.pdf'), doc('math', 'C:/math.pdf')], {
    ...briefing('a', [{ text: '수학', sourceIds: ['math'] }, { text: '둘 다', sourceIds: ['os', 'math'] }], [suggestion('m', ['math']), suggestion('both', ['math', 'os'])]),
    tasks: [{ key: 'm', evidenceHash: 'm', action: '고친 문구', status: 'open', userEdited: true }],
    recent: [{ sourceId: 'os', line: 1 }, { sourceId: 'math', line: 1 }, { sourceId: 'os', line: 1 }]
  })
  const { from: rest, to } = moveSources(from, ['math'], work('b', []), { now })
  assert.deepEqual([rest.sources.map(({ id }) => id), to.sources.map(({ id }) => id)], [['os'], ['math']])
  assert.deepEqual(rest.briefing.suggestions, [suggestion('both', ['os'])])
  assert.deepEqual(to.briefing.suggestions.map(({ key }) => key), ['m'])
  assert.deepEqual([rest.tasks.length, to.tasks[0].action], [0, '고친 문구'])
  assert.deepEqual([rest.briefing.summary.length, to.briefing.summary[0].text], [1, '수학'])
  // 가운데 자료가 빠지면 앞뒤를 이어 붙이지 않는다.
  assert.deepEqual(rest.recent, [{ sourceId: 'os', line: 1 }])
  assert.deepEqual(placeKeysOf(from.data, ['math']), ['file:C:/math.pdf'])
})

test('예시 연결에서도 미리 본 내용으로만 합치고 옮기고 이름을 바꾼다', async () => {
  const { api } = createExample(null)
  await assert.rejects(api.applyEdit('없는 계획'))
  const move = await api.planMove('trip', ['s2'], 'report')
  assert.deepEqual([move.target.title, move.sources], ['보고서 작성', 3])
  assert.equal((await api.getState()).sources.length, 2)
  assert.equal((await api.applyEdit(move.planId)).sources.length, 1)
  await assert.rejects(api.applyEdit(move.planId))
  await api.renameWork('trip', ' 부산 ')
  const merge = await api.planMerge('trip', 'report')
  const state = await api.applyEdit(merge.planId)
  assert.deepEqual([state.works, state.sources.length, state.workId], [[{ id: 'trip', title: '부산' }], 4, 'trip'])
})

test('날짜별 기록은 합치면 더하고, 옮기면 그 주제의 시간만 옮긴다', () => {
  const work = (id, days, extra = {}) => ({ id, data: {
    revision: 0, tasksRevision: 0, paused: false, origins: [], updatedAt: null, tasks: [], answers: [], briefing: null, briefingAt: null, mode: null,
    sources: ['수학', '영어'].map(topic => ({ id: id + topic, kind: 'web', title: id + topic, evidence: '', topic })), days, ...extra
  } })
  const day = (date, id, math, english) => ({ date, ms: math + english + 1, topics: [{ name: '수학', ms: math }, { name: '영어', ms: english }], last: { title: `${id}수학`, at: math } })
  const a = work('a', [day('2026-12-22', 'a', 10, 5)], { countedUntil: 5 })
  const b = work('b', [day('2026-12-23', 'b', 7, 7), day('2026-12-22', 'b', 20, 1)], { summaryPending: true, countedUntil: 9 })
  const now = '2026-12-23T00:00:00.000Z'
  const { data } = mergeWorks(a, b, { now })
  assert.deepEqual(data.days.map(({ date, ms }) => [date, ms]), [['2026-12-23', 15], ['2026-12-22', 38]])
  assert.equal(data.days[1].topics.find(({ name }) => name === '수학').ms, 30)
  assert.equal(data.days[1].last.title, 'b수학')
  assert.deepEqual([data.summaryPending, data.countedUntil], [true, 9])

  const moved = moveSources(b, ['b수학'], a, { now })
  assert.deepEqual(moved.from.days.map(({ ms, last }) => [ms, last]), [[8, undefined], [2, undefined]])
  assert.deepEqual(moved.to.days.map(({ ms }) => ms), [7, 36])
  assert.equal(moved.to.days[0].last.title, 'b수학')
  const total = days => days.reduce((sum, { ms }) => sum + ms, 0)
  assert.equal(total(moved.from.days) + total(moved.to.days), total(a.data.days) + total(b.data.days))
})

test('같은 줄의 할 일은 합치면 하나가 되고, 옮기면 끝낸 기록도 따라간다', () => {
  const hashes = (id, evidence) => [`${id}:${evidence}`]
  const work = (id, status) => ({ id, data: {
    revision: 0, tasksRevision: 0, paused: false, origins: [], updatedAt: null, answers: [], briefing: null, briefingAt: null, mode: null,
    sources: [{ id: `${id}1`, kind: 'file', title: '계획', evidence: '표 사기' }, { id: `${id}2`, kind: 'file', title: '메모', evidence: id }],
    files: [{ id: `${id}1`, path: '/계획.md' }, { id: `${id}2`, path: `/${id}.md` }],
    tasks: [{ key: `${id}-key`, action: '표 사기', status, evidenceHash: `${id}1:표 사기`, userEdited: false }],
    ...(status === 'done' && { done: [{ key: `${id}-key`, evidenceHash: `${id}1:표 사기`, action: '표 사기', at: '2026-12-22T00:00:00.000Z' }] })
  } })
  const now = '2026-12-23T00:00:00.000Z'
  for (const [keep, remove] of [[work('a', 'open'), work('b', 'done')], [work('a', 'done'), work('b', 'open')]]) {
    const { data } = mergeWorks(keep, remove, { now, hashes })
    assert.deepEqual(data.tasks.map(({ key, status }) => [key, status]), [['a-key', 'done']])
  }
  const empty = { id: 'c', data: { ...work('c', 'open').data, sources: [], files: [], tasks: [] } }
  const moved = moveSources(work('b', 'done'), ['b1'], empty, { now, hashes })
  assert.deepEqual([moved.from.tasks.length, moved.from.done.length, moved.to.tasks[0].status, moved.to.done.length], [0, 0, 'done', 1])
})
