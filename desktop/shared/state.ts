export interface Version {
  workId: string
  revision: number
  tasksRevision: number
}

interface Task {
  key: string
  action: string
  evidenceHash: string
  status: 'open' | 'done' | 'dismissed'
  userEdited: boolean
}

export interface Briefing extends Version {
  summary: { text: string; sourceIds: string[] }[]
  suggestions: (Pick<Task, 'key' | 'action' | 'evidenceHash'> & {
    reason: string
    sourceIds: string[]
  })[]
  question: {
    id: string
    text: string
    options: { sourceId: string; label: string }[]
  } | null
}

export interface WorkState extends Omit<Version, 'workId'> {
  works: { id: string; title: string }[]
  workId: string | null
  paused: boolean
  origins: string[]
  updatedAt: string | null
  sources: { id: string; kind: 'file' | 'web'; title: string; evidence: string }[]
  tasks: Task[]
  answers: { questionId: string; sourceId: string }[]
  briefingAt: string | null
  mode: 'mock' | 'live' | null
  briefing: Briefing | null
}
