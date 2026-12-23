import type { Briefing, Version, WorkState } from '../shared/state'
import { createExample } from './example'

export type Source = WorkState['sources'][number]
export type Task = WorkState['tasks'][number]
export type Payload = Version & Pick<WorkState, 'sources' | 'tasks' | 'answers'> & { title: string }
export type Failure = { error: { code: string; message: string } }

// docs/파트별-인계/프론트엔드.md 3장의 window.ieoon 약속
export interface IeoonApi {
  getState(): Promise<WorkState>
  selectWork(workId: string): Promise<WorkState>
  createWork(title: string): Promise<WorkState>
  selectFiles(workId: string): Promise<WorkState>
  setPaused(workId: string, paused: boolean): Promise<WorkState>
  setOrigins(workId: string, origins: string[]): Promise<WorkState>
  renewAccess(): Promise<unknown>
  skipQuestion(workId: string, questionId: string): Promise<WorkState>
  getPairCode(): Promise<{ code: string; expiresAt: string }>
  preview(workId: string, sourceIds: string[]): Promise<{ previewId: string; payload: Payload }>
  analyze(previewId: string): Promise<Briefing | Failure>
  updateTask(workId: string, key: string, patch: Partial<Pick<Task, 'action' | 'status'>>): Promise<WorkState>
  answer(workId: string, questionId: string, sourceId: string): Promise<WorkState>
  openSources(workId: string, sourceIds: string[]): Promise<{ opened: string[]; failed: string[] }>
  deleteWork(workId: string): Promise<WorkState>
  onChange(listener: (state: WorkState) => void): () => void
}

const isState = (value: unknown): value is WorkState =>
  typeof value === 'object' && value !== null && 'works' in value

// preload에 있는 함수는 그대로 쓰고, 아직 없는 함수만 예시로 채운다.
// 예시로 바꾼 할 일이나 답변은 Main이 모르므로, 작업을 오갈 때 사라지지 않게 예시 쪽 값을 덧씌운다.
export function connect(native: Partial<IeoonApi> = {}, scene: string | null = null) {
  const example = createExample(scene)
  const names = Object.keys(example.api) as (keyof IeoonApi)[]
  const missing = names.filter(name => typeof native[name] !== 'function')
  if (!missing.length) return { api: native as IeoonApi, missing }

  const switches = new Set<keyof IeoonApi>(['getState', 'selectWork', 'createWork'])
  const wrapped = names.filter(name => !missing.includes(name) && name !== 'onChange').map(name => {
    const call = native[name] as (...args: unknown[]) => Promise<unknown>
    return [name, async (...args: unknown[]) => {
      const result = await call(...args)
      return isState(result) ? example.sync(result, switches.has(name)) : result
    }]
  })
  const api: IeoonApi = {
    ...example.api,
    ...Object.fromEntries(wrapped),
    onChange(listener) {
      const stops = [
        example.api.onChange(listener),
        native.onChange?.(state => listener(example.sync(state, false)))
      ]
      return () => stops.forEach(stop => stop?.())
    }
  }
  return { api, missing }
}
