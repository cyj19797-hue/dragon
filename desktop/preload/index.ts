import { contextBridge, ipcRenderer } from 'electron'
import type { ArchiveItem, Category } from '../shared/archive'
import type { ActivityStatus, AnalysisError, Briefing, EditPlan, EraseScope, ExclusionKind, FileSuggestion, OpenResult, Preview, TaskPatch, WorkState } from '../shared/state'

const api = {
  platform: process.platform,
  getState: (): Promise<WorkState> => ipcRenderer.invoke('state:get'),
  /** 선택을 바꾸지 않고 열 수 있는 모든 작업의 상태를 읽는다. */
  getAllStates: (): Promise<WorkState[]> => ipcRenderer.invoke('state:all'),
  createWork: (title: string): Promise<WorkState> => ipcRenderer.invoke('work:create', title),
  selectWork: (workId: string): Promise<WorkState> => ipcRenderer.invoke('work:select', workId),
  /** 이 작업의 기록만 멈추거나 재개한다. */
  setPaused: (workId: string, paused: boolean): Promise<WorkState> => ipcRenderer.invoke('work:pause', workId, paused),
  /** 작업과 그 활동 기록을 지운다. 원본 파일은 그대로 둔다. */
  deleteWork: (workId: string): Promise<WorkState> => ipcRenderer.invoke('work:delete', workId),
  renameWork: (workId: string, title: string): Promise<WorkState> => ipcRenderer.invoke('work:rename', workId, title),
  /** 합치거나 옮긴 결과를 미리 본다. applyEdit에 planId를 줘야 실제로 바뀐다. */
  planMerge: (keepId: string, removeId: string): Promise<EditPlan> => ipcRenderer.invoke('work:plan-merge', keepId, removeId),
  planMove: (fromId: string, sourceIds: string[], toId: string): Promise<EditPlan> => ipcRenderer.invoke('work:plan-move', fromId, sourceIds, toId),
  applyEdit: (planId: string): Promise<WorkState> => ipcRenderer.invoke('work:apply-edit', planId),
  /** 끝낸 작업을 보관함으로 옮기거나 되돌린다. 요약과 할 일은 남는다. */
  archiveWork: (workId: string): Promise<WorkState> => ipcRenderer.invoke('work:archive', workId),
  restoreWork: (workId: string): Promise<WorkState> => ipcRenderer.invoke('work:restore', workId),
  setCategory: (workId: string, category: Category | null): Promise<WorkState> => ipcRenderer.invoke('work:category', workId, category),
  /** 보관한 작업과 완료한 할 일. */
  getArchive: (): Promise<ArchiveItem[]> => ipcRenderer.invoke('archive:get'),
  selectFiles: (workId: string): Promise<WorkState> => ipcRenderer.invoke('files:select', workId),
  suggestFiles: (workId: string): Promise<FileSuggestion[]> => ipcRenderer.invoke('files:suggest', workId),
  addSuggested: (workId: string, ids: string[]): Promise<WorkState> => ipcRenderer.invoke('files:add-suggested', workId, ids),
  openSources: (workId: string, sourceIds: string[]): Promise<OpenResult> => ipcRenderer.invoke('sources:open', workId, sourceIds),
  updateTask: (workId: string, key: string, patch: TaskPatch): Promise<WorkState> =>
    ipcRenderer.invoke('task:update', workId, key, patch),
  preview: (workId: string, sourceIds: string[]): Promise<Preview> => ipcRenderer.invoke('analysis:preview', workId, sourceIds),
  analyze: (previewId: string): Promise<Briefing | AnalysisError> => ipcRenderer.invoke('analysis:run', previewId),
  /** 활동 자동 기록의 상태를 읽고 바꾼다. */
  getActivity: (): Promise<ActivityStatus> => ipcRenderer.invoke('activity:get'),
  setActivity: (action: 'consent' | 'allow' | 'pause' | 'resume' | 'clear' | 'summarize' | 'read' | 'unread' | 'pair'): Promise<ActivityStatus> =>
    ipcRenderer.invoke('activity:do', action),
  /** 정한 시간(분)만 멈추고 저절로 다시 시작한다. */
  pauseFor: (minutes: number): Promise<ActivityStatus> => ipcRenderer.invoke('activity:pause-for', minutes),
  /** 기록에서 뺄 앱, 사이트, 폴더를 정한다. 폴더는 Main이 선택창을 연다. */
  exclude: (kind: ExclusionKind, value?: string): Promise<ActivityStatus> => ipcRenderer.invoke('privacy:exclude', kind, value),
  include: (kind: ExclusionKind, id: string): Promise<ActivityStatus> => ipcRenderer.invoke('privacy:include', kind, id),
  /** 고른 정보만 지운다. 원본 파일과 기록 설정은 그대로 둔다. */
  erase: (scopes: EraseScope[]): Promise<ActivityStatus> => ipcRenderer.invoke('privacy:erase', scopes),
  /** '*'은 모든 사이트 허용을 거둔다. 이 사이트의 본문을 더 읽지 않고, 읽어 둔 글도 지운다. */
  removeSite: (origin: string): Promise<ActivityStatus> => ipcRenderer.invoke('site:remove', origin),
  onActivity: (listener: (status: ActivityStatus) => void) => {
    const handle = (_event: unknown, status: ActivityStatus) => listener(status)
    ipcRenderer.on('activity:changed', handle)
    return () => { ipcRenderer.removeListener('activity:changed', handle) }
  },
  /** 창만 숨긴다. 앱은 트레이에 남아 계속 기록한다. */
  closeWindow: (): Promise<void> => ipcRenderer.invoke('window:close'),
  /** 창을 작은 막대로 접거나 접기 전 크기로 펼친다. */
  setFolded: (folded: boolean): Promise<void> => ipcRenderer.invoke('window:fold', folded),
  /** 자료가 바뀔 때마다 최신 상태를 받는다. 반환한 함수를 부르면 구독을 해제한다. */
  onChange: (listener: (state: WorkState) => void) => {
    const handle = (_event: unknown, state: WorkState) => listener(state)
    ipcRenderer.on('state:changed', handle)
    return () => { ipcRenderer.removeListener('state:changed', handle) }
  }
}
contextBridge.exposeInMainWorld('ieoon', api)
export type Ieoon = typeof api
