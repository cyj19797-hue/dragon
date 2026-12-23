import type { WorkState } from '../shared/state'
import { lastPlace } from '../shared/recent.ts'
import { listItems } from './briefing.ts'

type Source = WorkState['sources'][number]

/** 열기 버튼을 보일 수 있는 자료인지. 주소를 모르는 웹 자료만 열 수 없다. */
export const canOpen = ({ kind, canOpen }: Pick<Source, 'kind' | 'canOpen'>) => kind !== 'web' || !!canOpen

/** 같은 앱이 주제마다 있으면 이름만으로는 구별되지 않는다. */
export const nameOf = ({ kind, title, topic }: Pick<Source, 'kind' | 'title' | 'topic'>) =>
  kind === 'app' && topic ? `${title} · ${topic}` : title

/** 연결된 자료 중 지금 열 수 있는 것과, 목록에서 사라진 자료 수. 남아 있지만 열 수 없는 웹 자료는 사라진 것으로 세지 않는다. */
export function linkedOf(sources: Source[], ids: string[]) {
  const wanted = [...new Set(ids)]
  const left = wanted.map(id => sources.find(source => source.id === id)).filter(source => !!source)
  return { sourceIds: left.filter(canOpen).map(({ id }) => id), missing: wanted.length - left.length }
}

/** 이어하기로 열 대상. missing은 먼저 할 일에 연결됐지만 사라진 자료 수다. */
export type ResumeTarget =
  | { kind: 'task'; sourceIds: string[]; missing: number }
  | { kind: 'recent'; sourceIds: string[]; title: string; /** 예: 12쪽. 모르면 null이다. */ place: string | null; missing: number }
  | { kind: 'none'; sourceIds: string[]; missing: number }

/**
 * 이어할 대상을 정하는 유일한 곳. 작업 섹션, 왼쪽 패널, 전체 작업 목록, 이어하기 자동 열기가 모두 이 결과를 쓴다.
 * 먼저 할 일의 자료 → 마지막으로 본 자료 → 없음 순서로 찾는다. AI에 할 일을 더 요청하지 않는다.
 */
// TODO(백엔드 ②): 작업을 합치거나 자료를 옮긴 뒤 남는 작업 ID와 자료 ID가 정해지면 옛 ID를 새 ID로 바꿔 찾는다.
// 지금은 이 작업의 sources에 없는 ID를 모두 사라진 자료로 센다.
export function resumeTargetOf(state: WorkState): ResumeTarget {
  const { sourceIds, missing } = linkedOf(state.sources, listItems(state).open[0]?.sourceIds ?? [])
  if (sourceIds.length) return { kind: 'task', sourceIds, missing }
  const last = [...state.recent ?? []].reverse()
    .map(step => state.sources.find(({ id }) => id === step.sourceId)).find(source => source && canOpen(source))
  return last
    ? { kind: 'recent', sourceIds: [last.id], title: nameOf(last), place: last.kind === 'doc' ? lastPlace(last.evidence) : null, missing }
    : { kind: 'none', sourceIds: [], missing }
}

/** 먼저 할 일 자리에 보일 라벨과 글. 할 일이 없으면 마지막으로 본 자료를 보인다. */
export function headingOf(state: WorkState, target: ResumeTarget) {
  const [first] = listItems(state).open
  if (first) return { label: '먼저 할 일', text: first.action }
  return target.kind === 'recent'
    ? { label: '마지막으로 본 자료', text: target.place ? `${target.title} · ${target.place}` : target.title }
    : null
}

/** 버튼과 목록에 똑같이 쓰는 대상의 이름. */
export const targetName = (target: ResumeTarget) =>
  target.kind === 'task' ? `자료 ${target.sourceIds.length}개` : target.kind === 'recent' ? target.title : ''

/** 이름에 받침이 있으면 앞의 조사를, 없으면 뒤의 조사를 붙인다. 읽는 법을 모르는 이름은 둘 다 적는다. */
function withMark(name: string, closed: string, open: string) {
  const code = name.normalize('NFC').charCodeAt(name.normalize('NFC').length - 1) - 0xac00
  return code >= 0 && code < 11172 ? code % 28 ? closed : open : `${closed}(${open})`
}

/** 자료를 연 뒤의 안내. names는 열지 못한 자료의 이름이다. */
export function openedText(opened: number, failed: number, names: string[]) {
  if (!failed) return `자료 ${opened}개를 열었어요.`
  const lost = names.map(name => `‘${name}’`).join(', ') || `자료 ${failed}개`
  const last = names.at(-1) ?? '개'
  return opened
    ? `${opened}개를 열었어요. ${lost}${withMark(last, '은', '는')} 찾을 수 없어요.`
    // 하나도 열지 못했으면 여는 앱이 없는 등 다른 까닭일 수 있어 사라졌다고 하지 않는다.
    : `${lost}${withMark(last, '을', '를')} 열지 못했어요.`
}
