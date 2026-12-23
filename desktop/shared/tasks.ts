import type { Task, WorkState } from './state'

export interface TaskItem extends Task {
  reason: string
  sourceIds: string[]
}

/**
 * 추천과 사용자가 바꾼 할 일을 합친다. 추천 순서를 지키고, 이전 요약에서 남은 할 일은 뒤에 둔다.
 * 근거가 달라진 추천은 예전에 완료·삭제했어도 새 할 일로 본다.
 */
export function listTasks({ briefing, tasks }: Pick<WorkState, 'briefing' | 'tasks'>): TaskItem[] {
  const suggestions = briefing?.suggestions ?? []
  const suggested = suggestions.map(({ key, action, evidenceHash, reason, sourceIds }): TaskItem => {
    const task = tasks.find(item => item.key === key && item.evidenceHash === evidenceHash)
    return { ...(task ?? { key, action, evidenceHash, status: 'open', userEdited: false }), reason, sourceIds }
  })
  const rest = tasks.filter(({ key }) => !suggestions.some(item => item.key === key))
  return [...suggested, ...rest.map(task => ({ ...task, reason: '', sourceIds: [] }))]
}
