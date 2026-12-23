import type { ArchiveItem, Category } from '../shared/archive'
import type { Briefing, EditPlan, FileSuggestion, OpenResult, TaskPatch, AnalysisPayload, WorkState } from '../shared/state'
import { createExample } from './example'
import type { ActivitySource } from './progress'

export type Source = WorkState['sources'][number]
export type Payload = AnalysisPayload
export type Failure = { error: { code: string; message: string } }

// docs/파트별-인계/프론트엔드.md 3장의 window.ieoon 약속
export interface IeoonApi {
  getState(): Promise<WorkState>
  /** 선택을 바꾸지 않고 열 수 있는 모든 작업의 상태를 읽는다. 첫 화면의 섹션에 쓴다. */
  getAllStates(): Promise<WorkState[]>
  selectWork(workId: string): Promise<WorkState>
  createWork(title: string): Promise<WorkState>
  selectFiles(workId: string): Promise<WorkState>
  suggestFiles(workId: string): Promise<FileSuggestion[]>
  addSuggested(workId: string, ids: string[]): Promise<WorkState>
  setPaused(workId: string, paused: boolean): Promise<WorkState>
  renewAccess(): Promise<unknown>
  skipQuestion(workId: string, questionId: string): Promise<WorkState>
  preview(workId: string, sourceIds: string[]): Promise<{ previewId: string; payload: Payload }>
  analyze(previewId: string): Promise<Briefing | Failure>
  updateTask(workId: string, key: string, patch: TaskPatch): Promise<WorkState>
  answer(workId: string, questionId: string, sourceId: string): Promise<WorkState>
  openSources(workId: string, sourceIds: string[]): Promise<OpenResult>
  deleteWork(workId: string): Promise<WorkState>
  renameWork(workId: string, title: string): Promise<WorkState>
  planMerge(keepId: string, removeId: string): Promise<EditPlan>
  planMove(fromId: string, sourceIds: string[], toId: string): Promise<EditPlan>
  applyEdit(planId: string): Promise<WorkState>
  archiveWork(workId: string): Promise<WorkState>
  restoreWork(workId: string): Promise<WorkState>
  setCategory(workId: string, category: Category | null): Promise<WorkState>
  getArchive(): Promise<ArchiveItem[]>
  onChange(listener: (state: WorkState) => void): () => void
}

const isState = (value: unknown): value is WorkState =>
  typeof value === 'object' && value !== null && 'works' in value

// preload에 있는 함수는 그대로 쓰고, 아직 없는 함수만 예시로 채운다.
// 예시로 바꾼 할 일이나 요약은 Main이 모르므로, Main이 준 상태 위에 예시로 바꾼 항목만 덧씌운다.
export function connect(native: Partial<IeoonApi & ActivitySource> = {}, scene: string | null = null) {
  const example = createExample(scene)
  const names = Object.keys(example.api) as (keyof IeoonApi)[]
  const missing = names.filter(name => typeof native[name] !== 'function')
  // 자동 정리의 예시 장면은 자동 기록 연결이 없는 브라우저 미리보기에서만 쓴다.
  const activity = native.getActivity ? native as ActivitySource : example.activity
  if (!missing.length) return { api: native as IeoonApi, missing, activity }

  const wrapped = names.filter(name => !missing.includes(name) && name !== 'onChange').map(name => {
    const call = native[name] as (...args: unknown[]) => Promise<unknown>
    return [name, async (...args: unknown[]) => {
      const result = await call(...args)
      // 합치거나 옮긴 뒤에는 옛 자료를 가리키는 예시 변경을 덧씌우지 않는다.
      if (name === 'applyEdit') example.forget()
      if (Array.isArray(result) && result.every(isState)) return result.map(example.overlay)
      return isState(result) ? example.sync(result) : result
    }]
  })
  const api: IeoonApi = {
    ...example.api,
    ...Object.fromEntries(wrapped),
    onChange(listener) {
      const stops = [
        example.api.onChange(listener),
        native.onChange?.(state => listener(example.sync(state)))
      ]
      return () => stops.forEach(stop => stop?.())
    }
  }
  return { api, missing, activity }
}
