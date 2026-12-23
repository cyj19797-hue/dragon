export interface Version {
  workId: string
  revision: number
  tasksRevision: number
}

export interface Task {
  key: string
  action: string
  evidenceHash: string
  status: 'open' | 'done' | 'dismissed'
  userEdited: boolean
}

/** 사용자가 바꿀 수 있는 값. */
export type TaskPatch = Partial<Pick<Task, 'action' | 'status'>>

/** 최근 활동을 기존 자료의 근거 줄(1부터 시작)로 가리킨다. */
export interface RecentStep {
  sourceId: string
  line: number
}

export interface Briefing extends Version {
  recentText?: string | null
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

/** 하루 동안 이 작업에서 한 일. */
export interface DayRecord {
  /** 기기의 현지 날짜. 예: 2026-12-23 */
  date: string
  ms: number
  /** 최근에 한 주제가 앞이다. 주제를 모르는 시간은 ms에만 들어간다. */
  topics: { name: string; ms: number }[]
  /** 그날 마지막으로 본 자료의 이름과 위치. 위치를 확인하지 못했으면 없다. */
  last: { title: string; place?: string; at: number }
}

export interface WorkState extends Omit<Version, 'workId'> {
  works: { id: string; title: string }[]
  workId: string | null
  paused: boolean
  origins: string[]
  updatedAt: string | null
  /** ext는 실제 파일의 확장자(점 없는 소문자)다. Main이 경로에서 읽어 화면에만 보내고 서버에는 보내지 않는다. 예시 자료는 가상의 형식을 쓴다. */
  sources: { id: string; kind: 'file' | 'web' | 'app' | 'doc'; title: string; evidence: string; ext?: string; /** 다시 열 수 있는 웹페이지인지. */ canOpen?: boolean; /** 작업 안의 세부 주제. 자동 기록에만 있다. */ topic?: string }[]
  /** 세부 주제와 그 주제에 쓴 시간. 최근에 한 것이 앞이다. */
  topics?: { name: string; minutes: number }[]
  /** 날짜별 기록. 최근 날짜가 앞이다. 이 기능 전에 쌓인 시간은 날짜를 알 수 없어 넣지 않는다. */
  days?: DayRecord[]
  tasks: Task[]
  answers: { questionId: string; sourceId: string }[]
  briefingAt: string | null
  mode: 'mock' | 'live' | null
  briefing: Briefing | null
  /** 자동 기록에서 이 작업을 마지막으로 한 시각. */
  lastActiveAt?: string
  recent?: RecentStep[]
}

/** 요약을 받지 못한 이유와 다음 시도. */
export interface Failure {
  code: string
  /** 다시 시도하면 될 수 있는 오류인지. false면 인증이나 자료부터 바로잡아야 한다. */
  retryable: boolean
  /** 앱이 알아서 다시 시도할 시각. null이면 사용자가 ‘지금 정리’를 눌러야 한다. */
  retryAt: string | null
}

/**
 * 자동 정리의 진행 상황.
 * idle 정리할 것이 없었다 · grouping 작업 분류 중 · summarizing 요약 중 · done 모두 끝남
 * waiting 실패했지만 곧 자동으로 다시 시도한다 · failed 실패했고 사용자가 다시 시도해야 한다
 */
export interface OrganizeProgress {
  stage: 'idle' | 'grouping' | 'summarizing' | 'done' | 'waiting' | 'failed'
  /** 요약까지 끝난 작업 수와 이번에 요약할 전체 작업 수. 분류 중에는 0이다. */
  done: number
  total: number
  /** 요약에 실패한 작업. 다른 작업은 그대로 열 수 있다. */
  failed: ({ workId: string } & Failure)[]
  /** 분류 자체가 실패했을 때만 있다. */
  grouping: Failure | null
}

/** 활동 자동 기록의 상태. */
export interface ActivityStatus {
  /** 창 제목을 읽을 수 있는 운영체제인지. macOS와 Windows에서 된다. */
  supported: boolean
  consented: boolean
  /** macOS 손쉬운 사용 권한이 있는지. Windows는 권한이 필요 없어 항상 true다. */
  allowed: boolean
  paused: boolean
  count: number
  /** 정리를 마친 기록의 마지막 시각. */
  handledUntil: string | null
  running: boolean
  error: string | null
  progress: OrganizeProgress
  /** PDF와 웹 본문의 일부를 읽어도 된다고 따로 동의했는지. */
  content: boolean
  web: WebStatus
}

/** Chrome 확장 연결 상태. */
export interface WebStatus {
  /** 확장에 입력할 연결 코드. 60초가 지나면 없다. */
  code: string | null
  connected: boolean
  recording: boolean
  /** 다른 프로그램이 연결 주소를 쓰고 있어 받지 못한다. */
  failed: boolean
  /** 본문을 읽어도 되는 사이트. */
  origins: string[]
  /** 메일, 은행 등을 뺀 모든 사이트를 읽는지. */
  all: boolean
}

/** 최근에 자주 쓴 파일. 전체 경로는 Main에만 두고 바로 위 폴더 이름만 보낸다. */
export interface FileSuggestion {
  id: string
  name: string
  folder: string
  useCount: number
  lastUsedAt: string | null
  modifiedAt: string
}

/** 자료 ID별 열기 결과. */
export interface OpenResult {
  opened: string[]
  failed: string[]
}

/** 외부 서버로 보내는 내용 전체. 경로, 주소, 인증정보는 넣지 않는다. */
export interface AnalysisPayload extends Version, Pick<WorkState, 'sources' | 'tasks' | 'answers'> {
  title: string
  recent?: RecentStep[]
}

export interface Preview {
  previewId: string
  payload: AnalysisPayload
}

export interface AnalysisError {
  error: { code: string; message: string; retryAfter?: number }
}
