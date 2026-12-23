import { contextBridge, ipcRenderer } from 'electron'
import type { FileSuggestion, WorkState } from '../shared/state'

const api = {
  platform: process.platform,
  getState: (): Promise<WorkState> => ipcRenderer.invoke('state:get'),
  createWork: (title: string): Promise<WorkState> => ipcRenderer.invoke('work:create', title),
  selectWork: (workId: string): Promise<WorkState> => ipcRenderer.invoke('work:select', workId),
  selectFiles: (workId: string): Promise<WorkState> => ipcRenderer.invoke('files:select', workId),
  suggestFiles: (workId: string): Promise<FileSuggestion[]> => ipcRenderer.invoke('files:suggest', workId),
  addSuggested: (workId: string, ids: string[]): Promise<WorkState> => ipcRenderer.invoke('files:add-suggested', workId, ids)
}
contextBridge.exposeInMainWorld('ieoon', api)
export type Ieoon = typeof api
