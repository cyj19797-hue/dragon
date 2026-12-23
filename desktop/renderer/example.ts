import type { ArchiveItem, Category } from '../shared/archive'
import type { Briefing, EditPlan, Task, WorkState } from '../shared/state'
import { listTasks } from '../shared/tasks.ts'
import { mergeWorks, moveSources } from '../shared/workEdit.ts'
import type { IeoonApi, Payload, Source } from './bridge'
import { createProgressExample, PROGRESS_SCENES } from './progressExample.ts'

type Data = Omit<WorkState, 'works' | 'workId'>

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const empty = (): Data => ({
  revision: 0, tasksRevision: 0, paused: false, origins: [], updatedAt: null,
  sources: [], tasks: [], answers: [], briefingAt: null, mode: null, briefing: null
})

const TRIP: Source[] = [
  { id: 's1', kind: 'file', ext: 'xlsx', title: '비교표', evidence: 'A와 B의 가격과 거리 입력 완료. B 취소 기한은 빈칸.' },
  { id: 's2', kind: 'web', title: 'B 숙소 예약 조건', evidence: '무료 취소 기한은 객실별로 확인하세요.' }
]
const DRAFTS: Source[] = [
  { id: 'a', kind: 'file', ext: 'docx', title: '초안 A', evidence: '제목과 목차까지 적음.' },
  { id: 'b', kind: 'file', ext: 'docx', title: '초안 B', evidence: '설문 결과를 인용함. 출처 쪽수는 빈칸.' }
]

// 보관함 예시. 모든 주별 파일철에 기록이 있도록 오늘 기준으로 날짜를 정한다.
const ARCHIVE: [daysAgo: number, category: Category | null, title: string, summary: string, ...tasks: string[]][] = [
  [2, '학업', '기말 발표 준비', '발표를 8분으로 줄이고 질의응답 자료를 덧붙였어요.', '발표 순서 정하기', '최종 슬라이드 제출하기'],
  [6, '업무', '연말 회고', '팀 설문에서 나온 개선안 세 가지를 내년 계획에 반영했어요.', '팀 설문 결과 정리하기'],
  [9, '여행', '경주 주말 여행', '황리단길과 동궁과 월지를 잇는 1박 2일 일정을 정했어요.', '왕복 열차 예매하기', '한옥 숙소 예약하기'],
  [13, '쇼핑', '책상 조명 고르기', '밝기를 조절할 수 있는 집게형 스탠드를 골랐어요.', '책상 상판 두께 재기'],
  [16, '생활', '이사 준비', '이삿짐센터 예약과 주소 변경을 마쳤어요.', '이사 견적 비교하기', '우편물 주소 변경하기'],
  [21, '기타', '여름 사진집', '필름 사진 32장을 골라 작은 사진집을 만들었어요.', '인쇄용 표지 내보내기'],
  [25, '업무', '신규 가입 화면 개선', '가입 단계를 세 단계로 줄인 시안을 전달했어요.', '가입 오류 문구 검토하기', '모바일 시안 공유하기'],
  [31, '학업', '자료구조 과제', '탐색 방식별 실행 시간을 표로 정리했어요.', '실험 결과 그래프 만들기'],
  [35, '여행', '제주 자전거 여행', '해안길을 따라 사흘간 달릴 코스를 정했어요.', '자전거 대여점에 문의하기'],
  [65, null, '오래된 메모 정리', '노트별로 흩어진 메모를 한곳에 모았어요.', '중복 메모 확인하기']
]

// server/app/mock.py와 같은 규칙으로 답한다.
function respond({ workId, revision, tasksRevision, title, sources, tasks, answers }: Payload): Briefing {
  const version = { workId, revision, tasksRevision }
  if (title === '부산 여행 준비' && TRIP.every(({ id }) => sources.some(source => source.id === id))) {
    const suggestion = {
      key: 's1:B:cancel', evidenceHash: 'sample-v1', action: 'B 숙소 무료 취소 기한을 비교표에 적기',
      reason: '두 숙소의 취소 조건을 비교하려면 필요해요.', sourceIds: ['s2', 's1']
    }
    const closed = tasks.some(task => task.key === suggestion.key &&
      task.evidenceHash === suggestion.evidenceHash && task.status !== 'open')
    return {
      ...version, question: null, suggestions: closed ? [] : [suggestion],
      summary: [{ text: '두 곳의 가격과 거리를 채웠고 B의 취소 기한이 비어 있어요.', sourceIds: ['s1'] }]
    }
  }
  const picked = sources.find(({ id }) => answers.some(answer => answer.questionId === 'q1' && answer.sourceId === id))
  return {
    ...version, suggestions: [],
    summary: (picked ? [picked] : sources.slice(0, 3)).map(({ id }) => ({ text: '등록된 자료예요.', sourceIds: [id] })),
    question: picked || sources.length < 2 ? null : {
      id: 'q1', text: '어느 자료에서 이어갈까요?',
      options: sources.map(({ id, title }) => ({ sourceId: id, label: title }))
    }
  }
}

function initial(scene: string | null) {
  const saved = new Map<string, Data>()
  if (scene === 'empty') return saved
  const trip = { ...empty(), revision: 4, origins: ['https://example.org'], sources: TRIP, updatedAt: '2026-12-23T11:30:00+09:00' }
  const report = { ...empty(), revision: 2, sources: DRAFTS, updatedAt: '2026-12-22T17:05:00+09:00' }
  const analysed = (workId: string, title: string, data: Data, briefingAt: string): Data =>
    ({ ...data, briefingAt, mode: 'mock', briefing: respond({ ...data, workId, title }) })
  saved.set('trip', analysed('trip', '부산 여행 준비', trip, '2026-12-23T11:31:00+09:00'))
  saved.set('report', analysed('report', '보고서 작성', report, '2026-12-22T17:06:00+09:00'))
  return saved
}

// Electron 없이 화면을 확인하기 위한 가짜 연결. 파일, 웹, AI를 실제로 쓰지 않는다.
// scene: empty(작업 없음), PROGRESS_SCENES의 이름(자동 정리 진행 상태), question(확인 질문), loadfail(불러오기 실패), openfail(자료 열기 실패), 오류 코드(예: TIMEOUT)
export function createExample(scene: string | null) {
  const saved = initial(scene)
  let works: { id: string; title: string }[] = scene === 'empty' ? [] : [{ id: 'trip', title: '부산 여행 준비' }, { id: 'report', title: '보고서 작성' }]
  let workId: string | null = scene === 'question' ? 'report' : works[0]?.id ?? null
  let archived: { id: string; title: string; at: string }[] = []
  const kinds = new Map<string, Category>()
  const completedAt = new Map<string, string>()
  if (scene === 'archive') {
    const today = new Date()
    ARCHIVE.forEach(([daysAgo, category, title, text, ...actions], index) => {
      const id = `archive-${index}`
      const time = (hour: number, minute: number) =>
        new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo, hour, minute).toISOString()
      const at = time(17, 30)
      archived.push({ id, title, at })
      if (category) kinds.set(id, category)
      const tasks = actions.map((action, order): Task => {
        const key = String(order)
        if (category) completedAt.set(`${id}:${key}`, time(10 + order, 15))
        return { key, action, status: 'done', evidenceHash: 'sample', userEdited: false }
      })
      saved.set(id, {
        ...empty(), updatedAt: at, briefingAt: at, mode: 'mock', tasks,
        briefing: { workId: id, revision: 0, tasksRevision: 0, summary: [{ text, sourceIds: [] }], suggestions: [], question: null }
      })
    })
  }
  const removed = new Set<string>()
  const changes = new Map<string, Partial<Data>>()
  // Main과 연결된 동안에는 Main만 버전을 올린다. 예시가 따로 올리면 Main의 미리보기와 어긋난다.
  let step = 1
  const previews = new Map<string, Payload>()
  let planned: { planId: string; run: () => void } | undefined
  const listeners = new Set<(state: WorkState) => void>()

  const read = (id: string) => {
    const data = saved.get(id)
    if (!data) throw new Error('작업을 찾을 수 없어요.')
    return data
  }
  const current = (): WorkState => ({ ...((workId && saved.get(workId)) || empty()), works: [...works], workId })
  const patch = (id: string, change: Partial<Data>) => {
    saved.set(id, { ...read(id), ...change })
    changes.set(id, { ...changes.get(id), ...change })
    return current()
  }
  const record = (id: string, change: Partial<Data>) =>
    patch(id, { ...change, revision: read(id).revision + step, updatedAt: new Date().toISOString() })
  const decide = (id: string, change: Partial<Data>) =>
    patch(id, { ...change, tasksRevision: read(id).tasksRevision + step })

  // 자동 정리 장면은 세 작업 중 마지막 하나가 실패한다.
  const activity = scene && PROGRESS_SCENES.includes(scene) ? (() => {
    const club = { id: 'club', title: '동아리 회비 정리' }
    works.push(club)
    saved.set(club.id, { ...read('report'), briefing: respond({ ...read('report'), workId: club.id, title: club.title }) })
    return createProgressExample(scene, works.map(({ id }) => id))
  })() : undefined

  const workOf = (id: string) => ({ id, title: works.find(work => work.id === id)?.title ?? '', data: read(id) })
  const plan = (kind: EditPlan['kind'], target: ReturnType<typeof workOf>, source: ReturnType<typeof workOf>, after: Data,
    result: Pick<EditPlan, 'duplicates' | 'dropped' | 'droppedTopics'>, run: () => void): EditPlan => {
    const planId = crypto.randomUUID()
    planned = { planId, run }
    return {
      planId, kind, target: { id: target.id, title: target.title }, source: { id: source.id, title: source.title },
      sources: after.sources.length, tasks: listTasks({ ...after, workId: target.id }).filter(({ status }) => status === 'open').length,
      duplicates: result.duplicates, dropped: result.dropped, droppedTopics: result.droppedTopics, paused: after.paused
    }
  }

  const api: IeoonApi = {
    async getState() {
      if (scene === 'loadfail') throw new Error('불러오지 못했어요.')
      return current()
    },
    async getAllStates() {
      return works.filter(({ id }) => saved.has(id)).map(({ id }) => ({ ...read(id), works: [...works], workId: id }))
    },
    async selectWork(id) {
      read(id)
      workId = id
      return current()
    },
    async createWork(title) {
      const id = crypto.randomUUID()
      works = [...works, { id, title: title.trim() }]
      saved.set(id, empty())
      workId = id
      return current()
    },
    async selectFiles(id) {
      const { sources } = read(id)
      const added = DRAFTS.filter(draft => !sources.some(source => source.id === draft.id))
      return added.length ? record(id, { sources: [...sources, ...added].slice(0, 20) }) : current()
    },
    async suggestFiles() { return [] },
    async addSuggested() { throw new Error('추천한 파일이 아니에요.') },
    async setPaused(id, paused) { return patch(id, { paused }) },
    async renewAccess() { scene = null },
    async skipQuestion(id, questionId) {
      const { briefing } = read(id)
      return briefing?.question?.id === questionId ? patch(id, { briefing: { ...briefing, question: null } }) : current()
    },
    async preview(id, sourceIds) {
      const { revision, tasksRevision, sources, tasks, answers } = read(id)
      const previewId = crypto.randomUUID()
      const payload: Payload = {
        workId: id, revision, tasksRevision, title: works.find(work => work.id === id)?.title ?? '',
        sources: sources.filter(source => sourceIds.includes(source.id)), tasks,
        answers: answers.filter(answer => sourceIds.includes(answer.sourceId))
      }
      previews.set(previewId, payload)
      return { previewId, payload }
    },
    async analyze(previewId) {
      const payload = previews.get(previewId)
      if (!payload) return { error: { code: 'INVALID_INPUT', message: '자료를 다시 선택해 주세요.' } }
      previews.delete(previewId)
      await wait(1100)
      if (scene && /^[A-Z_]+$/.test(scene)) return { error: { code: scene, message: '예시 오류예요.' } }
      const briefing = respond(payload)
      const now = saved.get(payload.workId)
      if (now?.revision === payload.revision && now.tasksRevision === payload.tasksRevision) {
        const state = patch(payload.workId, { briefing, briefingAt: new Date().toISOString(), mode: 'mock' })
        listeners.forEach(listener => listener(state))
      }
      return briefing
    },
    async updateTask(id, key, change) {
      const { tasks, briefing } = read(id)
      const item = listTasks({ workId: id, briefing, tasks }).find(task => task.key === key)
      if (!item) throw new Error('할 일을 찾을 수 없어요.')
      const action = change.action ?? item.action
      const next: Task = {
        key, action, evidenceHash: item.evidenceHash, status: change.status ?? item.status,
        userEdited: item.userEdited || action !== item.action
      }
      if (scene === 'archive' && next.status === 'done' && item.status !== 'done') {
        completedAt.set(`${id}:${key}`, new Date().toISOString())
      }
      return decide(id, { tasks: tasks.some(task => task.key === key) ? tasks.map(task => task.key === key ? next : task) : [...tasks, next] })
    },
    async answer(id, questionId, sourceId) {
      const others = read(id).answers.filter(answer => answer.questionId !== questionId)
      return decide(id, { answers: [...others, { questionId, sourceId }] })
    },
    async openSources(id, sourceIds) {
      const known = read(id).sources.map(source => source.id)
      const opens = (sourceId: string, index: number) => known.includes(sourceId) && !(scene === 'openfail' && index === 0)
      return { opened: sourceIds.filter(opens), failed: sourceIds.filter((sourceId, index) => !opens(sourceId, index)) }
    },
    async deleteWork(id) {
      read(id)
      removed.add(id)
      saved.delete(id)
      works = works.filter(work => work.id !== id)
      archived = archived.filter(work => work.id !== id)
      if (workId === id) workId = works[0]?.id ?? null
      return current()
    },
    async renameWork(id, title) {
      works = works.map(work => work.id === id ? { id, title: title.trim() } : work)
      return patch(id, { revision: read(id).revision + step })
    },
    async planMerge(keepId, removeId) {
      const [keep, remove] = [workOf(keepId), workOf(removeId)]
      const { data, ...result } = mergeWorks(keep, remove, { now: new Date().toISOString() })
      return plan('merge', keep, remove, data, result, () => {
        saved.set(keepId, data)
        saved.delete(removeId)
        removed.add(removeId)
        works = works.filter(work => work.id !== removeId)
        workId = keepId
      })
    },
    async planMove(fromId, sourceIds, toId) {
      const [from, to] = [workOf(fromId), workOf(toId)]
      const { from: rest, to: after, ...result } = moveSources(from, sourceIds, to, { now: new Date().toISOString() })
      return plan('move', to, from, after, result, () => {
        saved.set(fromId, rest)
        saved.set(toId, after)
      })
    },
    async applyEdit(planId) {
      if (planned?.planId !== planId) throw new Error('바뀔 내용을 다시 확인해 주세요.')
      planned.run()
      planned = undefined
      return current()
    },
    async archiveWork(id) {
      const work = works.find(item => item.id === id)
      if (work) archived = [...archived, { ...work, at: new Date().toISOString() }]
      works = works.filter(item => item.id !== id)
      if (workId === id) workId = works[0]?.id ?? null
      return current()
    },
    async restoreWork(id) {
      const work = archived.find(item => item.id === id)
      if (work) works = [...works, { id, title: work.title }]
      archived = archived.filter(item => item.id !== id)
      workId ??= works[0]?.id ?? null
      return current()
    },
    async setCategory(id, category) {
      if (category) kinds.set(id, category)
      else kinds.delete(id)
      return current()
    },
    async getArchive() {
      return [...works, ...archived].flatMap((work): ArchiveItem[] => {
        const { tasks, briefing } = read(work.id)
        const base = { workId: work.id, workTitle: work.title, category: kinds.get(work.id) ?? null }
        return [
          ...('at' in work ? [{ ...base, id: work.id, kind: 'work' as const, text: work.title, at: String(work.at),
            summary: briefing?.summary.map(({ text }) => text).join(' ') || null }] : []),
          ...tasks.filter(({ status }) => status === 'done').map(({ key, action }) => {
            const id = `${work.id}:${key}`
            return { ...base, id, kind: 'task' as const, text: action, summary: null, at: completedAt.get(id) ?? null }
          })
        ]
      })
    },
    onChange(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }

  // 예시로 바꾼 항목만 덧씌우고 버전은 Main 것을 쓴다.
  const overlay = (state: WorkState): WorkState => {
    const { revision, tasksRevision, workId: id } = state
    return { ...state, ...(id && changes.get(id)), revision, tasksRevision }
  }

  // Main이 준 상태를 받아들인다.
  function sync(state: WorkState) {
    const { works: nextWorks, workId: nextId, ...data } = overlay(state)
    step = 0
    works = nextWorks.filter(work => !removed.has(work.id))
    workId = nextId && !removed.has(nextId) ? nextId : works[0]?.id ?? null
    if (nextId && nextId === workId) saved.set(nextId, data)
    else if (workId && !saved.has(workId)) saved.set(workId, empty())
    return current()
  }
  return { api, sync, overlay, activity, forget: () => changes.clear() }
}
