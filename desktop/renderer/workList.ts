import type { WorkState } from '../shared/state'

export const MAX_SECTIONS = 6
/** 전체 작업 보기와 연 작업이 쓸 두 자리는 남긴다. */
export const MAX_PINS = MAX_SECTIONS - 2

export const SORTS = { recent: '최신순', oldest: '오래된순', name: '이름순' }
export type Sort = keyof typeof SORTS

export interface WorkItem {
  id: string
  title: string
  /** 아직 받지 못했거나 저장 파일을 읽지 못했으면 없다. */
  data?: WorkState
  /** 자동 기록에서 마지막으로 한 시각, 없으면 마지막으로 바뀐 시각. 보여 주는 시각과 정렬이 함께 쓴다. */
  time: string | null
}

/** 작업 이름과 상태를 합친다. 연 작업은 all보다 새로운 state를 쓴다. */
export const itemsOf = (state: WorkState, all: WorkState[] | null): WorkItem[] => state.works.map(({ id, title }) => {
  const data = id === state.workId ? state : all?.find(({ workId }) => workId === id)
  return { id, title, data, time: data?.updatedAt ? data.lastActiveAt ?? data.updatedAt : null }
})

// 시각이 없는 작업은 어떤 정렬에서든 아래에, 읽지 못한 작업은 그보다 더 아래에 둔다.
const rank = ({ data, time }: WorkItem) => time ? 0 : data ? 1 : 2

export function sortWorks(items: WorkItem[], sort: Sort) {
  const compare = (a: WorkItem, b: WorkItem) => {
    if (sort === 'name') return a.title.localeCompare(b.title, 'ko')
    if (!a.time || !b.time) return 0
    const later = Date.parse(b.time) - Date.parse(a.time)
    return sort === 'recent' ? later : -later
  }
  return [...items].sort((a, b) => rank(a) - rank(b) || compare(a, b))
}

const pinnedOf = (items: WorkItem[], pins: string[]) =>
  pins.map(pin => items.find(({ id }) => id === pin)).filter(item => !!item).slice(0, MAX_PINS)

/** 고정한 작업을 고정한 순서대로 앞에 두고, 나머지는 원래 순서대로 둔다. */
export function pinFirst(items: WorkItem[], pins: string[]) {
  const pinned = pinnedOf(items, pins)
  return [...pinned, ...items.filter(item => !pinned.includes(item))]
}

/** 작업이 많을 때 섹션으로 보일 작업. 고정한 작업을 고정한 순서대로 앞에 두고 나머지를 최근 작업으로 채운다. 연 작업이 없으면 마지막 자리에 넣는다. 마지막 섹션 자리는 전체 작업 보기가 쓴다. */
export function recentWorks(items: WorkItem[], currentId: string | null, pins: string[] = []) {
  const sorted = pinFirst(sortWorks(items, 'recent'), pins)
  const shown = sorted.slice(0, MAX_SECTIONS - 1)
  const current = sorted.find(({ id }) => id === currentId)
  return !current || shown.includes(current) ? shown : [...shown.slice(0, -1), current]
}

const plain = (text: string) => text.normalize('NFC').trim().toLocaleLowerCase('ko')

export const searchWorks = (items: WorkItem[], query: string) =>
  items.filter(({ title }) => plain(title).includes(plain(query)))
