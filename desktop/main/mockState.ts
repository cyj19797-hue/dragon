import type { WorkState } from '../shared/state'
import { mockWorks } from './mockWorks'

const version = { workId: 'trip', revision: 4, tasksRevision: 0 }

export const mockState: WorkState = {
  ...version,
  works: [{ id: version.workId, title: '부산 여행 준비' }, ...mockWorks.map(({ id, title }) => ({ id, title }))],
  paused: false,
  origins: ['https://example.org'],
  updatedAt: '2026-12-23T11:30:00+09:00',
  sources: [
    { id: 's1', kind: 'file', ext: 'xlsx', title: '비교표', evidence: 'A와 B의 가격과 거리 입력 완료. B 취소 기한은 빈칸.' },
    { id: 's2', kind: 'web', title: 'B 숙소 예약 조건', evidence: '무료 취소 기한은 객실별로 확인하세요.' }
  ],
  tasks: [],
  answers: [],
  mode: 'mock',
  briefingAt: '2026-12-23T11:31:00+09:00',
  briefing: {
    ...version,
    summary: [{ text: '두 곳의 가격과 거리를 채웠고 B의 취소 기한이 비어 있어요.', sourceIds: ['s1'] }],
    suggestions: [{
      key: 's1:B:cancel', evidenceHash: 'sample-v1', action: 'B 숙소 무료 취소 기한을 비교표에 적기',
      reason: '두 숙소의 취소 조건을 비교하려면 필요해요.', sourceIds: ['s2', 's1']
    }],
    question: null
  }
}
