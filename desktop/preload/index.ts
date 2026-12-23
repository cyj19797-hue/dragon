import { contextBridge, ipcRenderer } from 'electron'
import type { AnalysisError, Briefing, FileSuggestion, OpenResult, Preview, TaskPatch, WorkState } from '../shared/state'

const api = {
  platform: process.platform,
  getState: (): Promise<WorkState> => ipcRenderer.invoke('state:get'),
  createWork: (title: string): Promise<WorkState> => ipcRenderer.invoke('work:create', title),
  selectWork: (workId: string): Promise<WorkState> => ipcRenderer.invoke('work:select', workId),
  selectFiles: (workId: string): Promise<WorkState> => ipcRenderer.invoke('files:select', workId),
  suggestFiles: (workId: string): Promise<FileSuggestion[]> => ipcRenderer.invoke('files:suggest', workId),
  addSuggested: (workId: string, ids: string[]): Promise<WorkState> => ipcRenderer.invoke('files:add-suggested', workId, ids),
  openSources: (workId: string, sourceIds: string[]): Promise<OpenResult> => ipcRenderer.invoke('sources:open', workId, sourceIds),
  updateTask: (workId: string, key: string, patch: TaskPatch): Promise<WorkState> =>
    ipcRenderer.invoke('task:update', workId, key, patch),
  preview: (workId: string, sourceIds: string[]): Promise<Preview> => ipcRenderer.invoke('analysis:preview', workId, sourceIds),
  analyze: (previewId: string): Promise<Briefing | AnalysisError> => ipcRenderer.invoke('analysis:run', previewId),
  /** 자료가 바뀔 때마다 최신 상태를 받는다. 반환한 함수를 부르면 구독을 해제한다. */
  onChange: (listener: (state: WorkState) => void) => {
    const handle = (_event: unknown, state: WorkState) => listener(state)
    ipcRenderer.on('state:changed', handle)
    return () => { ipcRenderer.removeListener('state:changed', handle) }
  }
}
contextBridge.exposeInMainWorld('ieoon', api)
export type Ieoon = typeof api
