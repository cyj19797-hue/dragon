import type { WorkData } from './workSchema'

const common = { paused: false, origins: [], answers: [], mode: 'mock' } satisfies Partial<WorkData>

/** 첫 실행에 ‘부산 여행 준비’와 함께 넣는 가상 작업. 작업마다 다른 화면 상태를 보여 준다. */
export const mockWorks: { id: string; title: string; data: WorkData }[] = [
  // 할 일이 여러 개이고 하나는 끝낸 작업
  {
    id: 'report', title: '1인 가구 보고서', data: {
      ...common, revision: 6, tasksRevision: 1,
      updatedAt: '2026-12-22T22:40:00+09:00', briefingAt: '2026-12-22T22:41:00+09:00',
      sources: [
        { id: 'r1', kind: 'file', ext: 'docx', title: '보고서 초안', evidence: '1장 배경 작성 완료. 2장 연도별 추이는 제목만 있음. 참고 문헌 비어 있음.' },
        { id: 'r2', kind: 'file', ext: 'xlsx', title: '연도별 수치', evidence: '연도, 가구 수, 비율. 최근 2년의 비율 칸이 비어 있음.' },
        { id: 'r3', kind: 'web', title: '1인 가구 통계 안내', evidence: '연도별 가구 수와 비율은 통계표에서 내려받을 수 있습니다.' }
      ],
      tasks: [{ key: 'r1:refs', evidenceHash: 'sample-v1', action: '참고 문헌에 통계 출처 적기', status: 'done', userEdited: false }],
      briefing: {
        workId: 'report', revision: 6, tasksRevision: 0, question: null,
        summary: [
          { text: '보고서 1장은 다 썼고 2장은 제목만 있어요.', sourceIds: ['r1'] },
          { text: '수치 표에서 최근 2년의 비율이 비어 있어요.', sourceIds: ['r2'] }
        ],
        suggestions: [
          { key: 'r2:ratio', evidenceHash: 'sample-v1', action: '최근 2년 비율을 수치 표에 채우기', reason: '2장의 추이를 쓰려면 이 수치가 필요해요.', sourceIds: ['r2', 'r3'] },
          { key: 'r1:chapter2', evidenceHash: 'sample-v1', action: '2장 연도별 추이 첫 문단 쓰기', reason: '초안에 제목만 적혀 있어요.', sourceIds: ['r1'] },
          { key: 'r1:refs', evidenceHash: 'sample-v1', action: '참고 문헌에 통계 출처 적기', reason: '참고 문헌이 비어 있어요.', sourceIds: ['r1', 'r3'] }
        ]
      }
    }
  },
  // 요약을 만든 뒤 자료가 바뀐 작업
  {
    id: 'laptop', title: '노트북 구매 비교', data: {
      ...common, revision: 5, tasksRevision: 0,
      updatedAt: '2026-12-23T09:20:00+09:00', briefingAt: '2026-12-21T20:15:00+09:00',
      sources: [
        { id: 'l1', kind: 'file', ext: 'xlsx', title: '노트북 후보', evidence: 'A 1.2kg 139만 원, B 1.4kg 119만 원, C 1.3kg 129만 원. C의 배터리 시간은 빈칸.' },
        { id: 'l2', kind: 'web', title: 'C 노트북 제품 정보', evidence: '배터리 사용 시간은 사용 환경에 따라 다를 수 있습니다.' }
      ],
      tasks: [],
      briefing: {
        workId: 'laptop', revision: 4, tasksRevision: 0, question: null,
        summary: [{ text: '후보 세 대의 무게와 가격을 적었고 C의 배터리 시간이 비어 있어요.', sourceIds: ['l1'] }],
        suggestions: [
          { key: 'l1:C:battery', evidenceHash: 'sample-v1', action: 'C 노트북 배터리 시간을 찾아 적기', reason: '세 대를 같은 기준으로 비교하려면 필요해요.', sourceIds: ['l2', 'l1'] }
        ]
      }
    }
  },
  // 어느 자료에서 이어 갈지 묻는 작업
  {
    id: 'talk', title: '팀 발표 준비', data: {
      ...common, revision: 3, tasksRevision: 0,
      updatedAt: '2026-12-22T18:05:00+09:00', briefingAt: '2026-12-22T18:06:00+09:00',
      sources: [
        { id: 't1', kind: 'file', ext: 'docx', title: '발표 대본 A', evidence: '문제 제시부터 시작. 도입과 마무리까지 작성함.' },
        { id: 't2', kind: 'file', ext: 'docx', title: '발표 대본 B', evidence: '시연부터 시작. 마무리 문장은 아직 없음.' }
      ],
      tasks: [],
      briefing: {
        workId: 'talk', revision: 3, tasksRevision: 0, suggestions: [],
        summary: [{ text: '시작 방식이 다른 대본 두 개를 쓰고 있어요.', sourceIds: ['t1', 't2'] }],
        question: {
          id: 'q1', text: '어느 대본에서 이어 갈까요?',
          options: [{ sourceId: 't1', label: '발표 대본 A' }, { sourceId: 't2', label: '발표 대본 B' }]
        }
      }
    }
  },
  // 문구를 고친 할 일과 삭제한 할 일이 있는 작업
  {
    id: 'club', title: '동아리 회비 정리', data: {
      ...common, revision: 4, tasksRevision: 2,
      updatedAt: '2026-12-20T16:30:00+09:00', briefingAt: '2026-12-20T16:32:00+09:00',
      sources: [
        { id: 'c1', kind: 'file', ext: 'xlsx', title: '12월 회비 내역', evidence: '회원 20명 중 17명 납부. 간식비 영수증 금액은 빈칸.' },
        { id: 'c2', kind: 'file', ext: 'hwp', title: '정산 공지 초안', evidence: '총수입까지 작성. 지출 합계와 남은 금액은 비어 있음.' }
      ],
      tasks: [
        { key: 'c1:snack', evidenceHash: 'sample-v1', action: '간식비 영수증 찾아서 금액 적기', status: 'open', userEdited: true },
        { key: 'c1:unpaid', evidenceHash: 'sample-v1', action: '미납 회원 3명에게 안내하기', status: 'dismissed', userEdited: false }
      ],
      briefing: {
        workId: 'club', revision: 4, tasksRevision: 0, question: null,
        summary: [
          { text: '회원 20명 중 17명의 납부를 확인했고 간식비가 비어 있어요.', sourceIds: ['c1'] },
          { text: '정산 공지는 총수입까지 썼어요.', sourceIds: ['c2'] }
        ],
        suggestions: [
          { key: 'c1:snack', evidenceHash: 'sample-v1', action: '간식비 금액을 회비 내역에 적기', reason: '지출 합계를 내려면 필요해요.', sourceIds: ['c1'] },
          { key: 'c2:total', evidenceHash: 'sample-v1', action: '공지에 지출 합계와 남은 금액 적기', reason: '공지 초안에 두 칸이 비어 있어요.', sourceIds: ['c2', 'c1'] },
          { key: 'c1:unpaid', evidenceHash: 'sample-v1', action: '미납 회원 3명에게 안내하기', reason: '3명의 납부 기록이 없어요.', sourceIds: ['c1'] }
        ]
      }
    }
  }
]
