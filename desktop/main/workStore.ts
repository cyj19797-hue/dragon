import { randomUUID } from 'node:crypto'
import type { WorkState } from '../shared/state'
import { mockState } from './mockState'

type WorkData = Omit<WorkState, 'works' | 'workId'>

// 앱이 켜져 있는 동안만 유지된다. 디스크 저장은 아직 없다.
const { works: mockWorks, workId: mockWorkId, ...mockData } = mockState
const works = [...mockWorks]
const dataById = new Map<string, WorkData>()
if (mockWorkId) dataById.set(mockWorkId, mockData)
let workId = mockWorkId

function emptyData(): WorkData {
  return {
    revision: 0, tasksRevision: 0, paused: false, origins: [], updatedAt: null,
    sources: [], tasks: [], answers: [], briefingAt: null, mode: null, briefing: null
  }
}

export function getState(): WorkState {
  const data = (workId && dataById.get(workId)) || emptyData()
  return { ...data, works: [...works], workId }
}

export function createWork(input: unknown): WorkState {
  const title = typeof input === 'string' ? input.trim() : ''
  if (!title) throw new Error('작업명을 입력해 주세요.')
  const id = randomUUID()
  works.push({ id, title })
  dataById.set(id, emptyData())
  workId = id
  return getState()
}

export function selectWork(id: unknown): WorkState {
  if (typeof id !== 'string' || !dataById.has(id)) throw new Error('작업을 찾을 수 없어요.')
  workId = id
  return getState()
}
