export const categories = ['학업', '업무', '여행', '쇼핑', '생활', '기타'] as const
export type Category = typeof categories[number]

export const isCategory = (value: unknown): value is Category => categories.includes(value as Category)

/** 보관함의 한 줄. 완료해서 보관한 작업이나 완료한 할 일이다. */
export interface ArchiveItem {
  id: string
  kind: 'work' | 'task'
  workId: string
  workTitle: string
  /** 작업 이름이나 할 일. */
  text: string
  summary: string | null
  /** 할 일은 속한 작업의 분류를 따른다. 정하지 않았으면 null이다. */
  category: Category | null
  /** 보관하거나 완료한 시각. 시각을 남기기 전에 완료한 할 일은 null이다. */
  at: string | null
}

export interface ArchiveGroup {
  /** 현지 연월(2026-12)이나 분류. 정해지지 않았으면 빈 글이다. */
  key: string
  items: ArchiveItem[]
}

function monthOf(at: string | null) {
  if (!at) return ''
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** 월은 최근 것부터, 분류는 정해 둔 순서로 묶는다. 날짜나 분류가 없는 묶음은 마지막에 둔다. */
export function groupArchive(items: ArchiveItem[], by: 'date' | 'category'): ArchiveGroup[] {
  const time = (item: ArchiveItem) => item.at ? Date.parse(item.at) : -Infinity
  const sorted = [...items].sort((a, b) => time(b) - time(a))
  const groups = new Map<string, ArchiveItem[]>()
  for (const item of sorted) {
    const key = by === 'date' ? monthOf(item.at) : item.category ?? ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(item)
  }
  const keys = by === 'date' ? [...groups.keys()] : [...categories, '']
  return keys.filter(key => groups.has(key)).map(key => ({ key, items: groups.get(key)! }))
}
