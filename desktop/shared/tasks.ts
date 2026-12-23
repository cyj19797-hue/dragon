import type { Task, WorkState } from './state'

export interface TaskItem extends Task {
  reason: string
  sourceIds: string[]
}

/**
 * 추천과 사용자가 바꾼 할 일을 합친다. 추천 순서를 지키고, 이전 요약에서 남은 할 일은 뒤에 둔다.
 * 근거가 달라진 추천은 예전에 완료·삭제했어도 다시 열되, 직접 고친 문구는 유지한다.
 * 다른 작업의 요약이 섞여 있으면 그 추천은 쓰지 않는다.
 */
export function listTasks({ workId, briefing, tasks }: Pick<WorkState, 'workId' | 'briefing' | 'tasks'>): TaskItem[] {
  const suggestions = briefing?.workId === workId ? briefing?.suggestions ?? [] : []
  const suggested = suggestions.map(({ key, action, evidenceHash, reason, sourceIds }): TaskItem => {
    const task = tasks.find(item => item.key === key)
    const same = task?.evidenceHash === evidenceHash
    return {
      key, evidenceHash, reason, sourceIds,
      // 같은 일을 AI가 다른 말로 추천해도 사용자가 처리한 문구를 그대로 보여 준다.
      action: task && (same || task.userEdited) ? task.action : action,
      status: task && same ? task.status : 'open',
      userEdited: !!task?.userEdited
    }
  })
  const rest = tasks.filter(({ key }) => !suggestions.some(item => item.key === key))
  return [...suggested, ...rest.map(task => ({ ...task, reason: '', sourceIds: [] }))]
}
