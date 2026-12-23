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
  /** 주별 기간이나 분류. 미분류는 빈 글이다. */
  key: string
  items: ArchiveItem[]
}

const weeks = ['1주 전', '2주 전', '3주 전', '4주 전', '5주 전']

/** 주별 파일철은 비어 있어도 여섯 개를 유지한다. 각 파일철 안에서는 최신 기록이 먼저 온다. */
export function groupArchive(items: ArchiveItem[], by: 'date' | 'category', today = new Date()): ArchiveGroup[] {
  // 7일 전 자정부터 오늘까지 첫 파일철에 넣는다. 일광 절약 시간과 관계없이 현지 날짜로 끊는다.
  const cutoffs = weeks.map((_, i) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7 * (i + 1)).getTime())
  const sorted = items.map(item => {
    const at = Date.parse(item.at ?? '')
    return { item, time: Number.isFinite(at) ? at : -Infinity }
  }).sort((a, b) => b.time - a.time)
  const groups = new Map<string, ArchiveItem[]>()
  for (const { item, time } of sorted) {
    const key = by === 'date' ? weeks[cutoffs.findIndex(start => time >= start)] ?? '오래전' : item.category ?? ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(item)
  }
  const keys = by === 'date' ? [...weeks, '오래전'] : [...categories, ''].filter(key => groups.has(key))
  return keys.map(key => ({ key, items: groups.get(key) ?? [] }))
}
