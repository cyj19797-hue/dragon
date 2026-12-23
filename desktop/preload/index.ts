import { contextBridge } from 'electron'

const api = { platform: process.platform }
contextBridge.exposeInMainWorld('ieoon', api)
export type Ieoon = typeof api
