# 이어온 화면

`App.tsx`는 화면 전환과 작업 생성, `Works.tsx`는 첫 화면의 작업 섹션, `AllWorks.tsx`는 작업이 많을 때의 전체 목록, `Archive.tsx`와 `ArchiveBox.tsx`는 끝낸 작업과 완료한 할 일을 카테고리별·주별 파일철로 보는 보관함, `Handover.tsx`는 연 작업의 두 탭(작업 요약, 체크리스트)과 왼쪽의 기록 토글, 이름 변경과 합치기(`EditWork.tsx`), 완료하고 보관, 작업 삭제를 그립니다. 작업 요약 탭에는 요약과 마지막으로 하던 작업(`Recap.tsx`), 등록한 자료 목록(`Sources.tsx`)이 이어집니다. 목록 아래 버튼은 ‘다른 작업으로 옮기기’, ‘파일 추가’, ‘요약 새로 만들기’입니다. 자주 쓴 파일 추천은 화면에서 뺐고 `suggestFiles()`와 `addSuggested()` API만 남아 있습니다. 먼저 할 일은 왼쪽에만 두고, 거기에 쓰는 자료의 카드에 별표로 표시합니다. 자료 카드는 발췌를 처음부터 보여 주고, 요약의 근거 이름은 어떤 자료를 썼는지 알려 주며, 웹 자료가 아니면 눌러서 바로 엽니다. 자료를 여는 주 동작은 왼쪽에 있는 이어하기 버튼이며, 버튼 중 가장 큽니다. 이어할 대상은 `resume.ts`의 `resumeTargetOf()` 한 곳에서 정하고 작업 섹션, 왼쪽 패널, 전체 작업 목록이 함께 씁니다. 먼저 할 일의 자료 중 열 수 있는 것, 없으면 최근 흐름에서 마지막으로 본 자료 하나를 열며, 둘 다 없으면 ‘자료 고르기’가 파일 추가로 옮깁니다. 사라진 자료가 있으면 버튼 아래에 개수를 알리고, 여는 데 실패하면 자료 이름과 ‘다시 고르기’를 보입니다. 섹션은 작업 수만큼 생겨 창을 여백 없이 똑같이 나눠 채우고, 가리킨 섹션만 넓어집니다. 마우스가 창 밖으로 나가면 다시 같은 크기가 됩니다. 넘치면 옆으로 넘깁니다. 작업이 6개보다 많으면 최근 작업 5개와 ‘전체 작업 보기’만 섹션으로 두고, 누르면 같은 자리에 전체 목록을 표(작업, 요약, 마지막 변경, 기록)로 보여 줍니다. 너비가 640px 이하면 요약과 기록은 작업과 시각 아래에 붙습니다. 작업이 2개 이상이면 섹션에 핀이 있고, 고정한 작업은 누른 순서대로 앞에 옵니다. 연 작업의 ‘← 전체 작업’ 옆에 있는 핀도 같은 상태(`Pin.tsx`의 `usePins()`)를 씁니다. 작업이 많을 때 연 작업의 자리를 남기려고 4개까지만 고정합니다. 목록에서 연 작업에서 돌아오면 다시 목록이 나오고, 작업을 지워 6개 이하가 되면 섹션으로 돌아갑니다. 화면은 `window.ieoon`만 사용하고 파일 경로, 웹 주소, 인증정보를 다루지 않습니다.

Electron에서는 창 전체가 패널인 위젯으로, 브라우저에서는 배경 위의 패널로 보입니다. 위젯에만 있는 모양은 `style.css`의 `.widget`에 있습니다. 화면은 창 크기를 따라가며, 너비가 640px 이하면 섹션과 연 작업을 세로로 쌓습니다. 글씨 크기와 간격은 `style.css`의 `:root`에 있는 변수만 씁니다. 위쪽 띠를 끌면 창이 움직이고, 띠와 겹치는 버튼은 `app-region: no-drag`가 필요합니다.

## Electron 연결

`bridge.ts`의 `IeoonApi`가 [프론트엔드 명세](../../docs/파트별-인계/프론트엔드.md) 3장의 약속에서 시작했습니다. 지금의 정확한 형태는 `bridge.ts`와 `desktop/shared/state.ts`를 봅니다. preload에 같은 이름의 함수가 생기면 화면이 바로 그 함수를 쓰고, 없는 함수만 `example.ts`의 예시가 대신합니다. `openSources()`가 예시이면 자료를 열 때 실제로 열지 않았다고 안내합니다. 지금 preload에 없는 함수는 `answer()`, `skipQuestion()`, `renewAccess()`이며, 앱에서도 예시로 동작해 저장되지 않습니다.

- `flows/Activity.tsx`는 첫 화면의 ‘새 작업’ 옆에 기록 상태를 표시하고, 누르면 활동 자동 기록의 동의, 권한, 멈추기를 다룹니다. 기록 제외와 저장된 정보 지우기는 `flows/Privacy.tsx`가 그립니다. 모든 작업에 함께 적용되며, 지원하지 않는 운영체제에서는 보이지 않고, 브라우저에서는 아래의 자동 정리 장면에서만 보입니다.
- 자동 정리의 진행 상태는 Main이 `ActivityStatus.progress`(`OrganizeProgress`)로 보냅니다. `useActivity.ts`가 이 상태를 화면 전체에 나눠 주고 `progress.ts`가 버튼 글을 정합니다. `flows/Progress.tsx`는 상세 창의 ‘정리 상태’, `flows/Retry.tsx`는 작업별 ‘요약 실패’와 다시 시도를 그립니다. `retryAt`이 있으면 자동 재시도 안내만, 없으면 ‘다시 시도’ 버튼을 보입니다. 이 버튼은 ‘지금 정리’와 같아 실패한 작업을 모두 다시 받습니다. 성공하면 Main이 `failed`에서 빼므로 표시가 바로 사라집니다.
- 상태를 돌려주는 함수는 항상 `WorkState` 전체를 반환합니다. 화면은 같은 작업에서 `revision`이나 `tasksRevision`이 더 작은 응답을 버립니다.
- `preview()`의 payload는 화면이 받은 상태와 `revision`, `tasksRevision`, 자료 ID가 모두 같아야 합니다. 다르면 화면이 상태를 다시 읽고 미리보기를 새로 요청합니다.
- 할 일을 합치는 규칙은 Main과 화면이 `shared/tasks.ts`의 `listTasks()`를 함께 씁니다.
- 두 탭은 모두 그려 두고 보이지 않는 탭만 숨깁니다. 탭을 옮겨도 쓰던 내용이 남고, `npm test`가 화면 내용을 찾을 수 있습니다.
- `analyze()`가 성공하면 화면이 `getState()`를 다시 불러 요약과 작성 시각을 반영합니다. 실패는 `{ error: { code, message } }`를 반환하거나 예외를 던지면 됩니다.

## 화면 확인

`npm run dev`를 실행한 뒤 Vite가 알려 주는 주소를 Chrome에서 열면 Electron 없이 예시로 볼 수 있습니다. 주소 뒤에 아래 값을 붙여 상황을 바꿉니다.

| 주소 | 화면 |
| --- | --- |
| `?scene=empty` | 작업 없음 |
| `?scene=archive` | 보관함을 열면 작업 10개와 완료한 할 일 14개가 보입니다. 예시에서 바꾼 내용은 새로고침하면 초기화됩니다. |
| `?scene=classifying` | 자동 정리: 분류 중 |
| `?scene=summarizing` | 자동 정리: 요약 중 2/3 |
| `?scene=done` | 자동 정리: 정리 완료. 4초 뒤 ‘기록 중’으로 돌아갑니다. |
| `?scene=partial` | 자동 정리: 일부 실패. 다시 시도하면 성공합니다. |
| `?scene=partial-auto` | 자동 정리: 일부 실패. 30초 뒤 자동으로 다시 시도합니다. |
| `?scene=norecord` | 자동 정리: 정리할 기록 없음 |
| `?scene=question` | 확인 질문 |
| `?scene=loadfail` | 불러오기 실패 |
| `?scene=openfail` | 자료 하나 열기 실패 |
| `?scene=TIMEOUT` 등 오류 코드 | 분석 실패. `UNAUTHORIZED`는 권한 갱신까지 확인 |

할 일 나누기, 시각 표시 같은 계산은 `briefing.ts`에, 이어할 자료 고르기는 `resume.ts`에, 최근 작업 고르기와 정렬, 검색은 `workList.ts`에 있습니다. 작업의 시각은 `lastActiveAt`, 없으면 `updatedAt`이고, 시각이 없거나 읽지 못한 작업은 항상 맨 아래에 둡니다. 고른 정렬과 고정한 작업의 ID는 `localStorage`의 `ieoon.sort`, `ieoon.pins`에 남습니다. 계산과 예시 연결은 desktop 폴더에서 다음 명령으로 검사합니다.

```powershell
node --experimental-strip-types --test renderer/briefing.test.mjs renderer/example.test.mjs renderer/recent.test.mjs renderer/resume.test.mjs renderer/progress.test.mjs renderer/archive.test.mjs renderer/sourceType.test.mjs renderer/workList.test.mjs renderer/topics.test.mjs renderer/workEdit.test.mjs
```

색은 `style.css`의 `:root` 변수만 씁니다. 기본은 다크모드이고, 라이트모드 값은 `:root[data-theme="light"]`에 있습니다. 오른쪽 위의 해·달 버튼(`Theme.tsx`)이 `<html data-theme>`을 바꾸고 선택을 이 기기에 저장합니다. 미니 팝업은 `main/popup.ts`가 이 값을 읽어 따라가며, 색은 그 파일에 따로 적으므로 함께 고칩니다.
