import { contextBridge, ipcRenderer } from 'electron'
import type { WorkState } from '../shared/state'

const api = {
  platform: process.platform,
  getState: (): Promise<WorkState> => ipcRenderer.invoke('state:get')
}
contextBridge.exposeInMainWorld('ieoon', api)
export type Ieoon = typeof api
