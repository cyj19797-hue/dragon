import { contextBridge, ipcRenderer } from 'electron'
import type { WorkState } from '../shared/state'

const api = {
  platform: process.platform,
  getState: (): Promise<WorkState> => ipcRenderer.invoke('state:get'),
  createWork: (title: string): Promise<WorkState> => ipcRenderer.invoke('work:create', title)
}
contextBridge.exposeInMainWorld('ieoon', api)
export type Ieoon = typeof api
