# 이어온 데스크톱

Node.js 22.20.0, npm 10.9.3으로 확인했다. desktop에서 처음에는 `npm ci`, 개발할 때는 `npm run dev`를 실행한다. 첫 실행은 Electron 바이너리 다운로드를 위해 인터넷이 필요하다.

- main/index.ts는 창을 만들고 개발 서버 또는 빌드된 HTML을 연다.
- preload/index.ts는 window.ieoon.platform, getState(), createWork(title), selectWork(workId)를 제공한다.
- getState()는 인자 없이 state:get 채널을 통해 Main에 요청하고 shared/state.ts의 Promise<WorkState>를 반환한다. Main은 main/workStore.ts의 메모리 상태를 돌려주며, 처음에는 main/mockState.ts의 예시 작업이 들어 있다.
- createWork(title)은 work:create 채널로 요청한다. Main은 앞뒤 공백을 제거하고 문자열이 아니거나 빈 이름이면 거절한다. 성공하면 빈 작업을 만들어 선택하고 최신 Promise<WorkState>를 반환한다. 기존 작업의 데이터는 메모리에 남으며 앱을 종료하면 새 작업은 사라진다.
- selectWork(workId)는 work:select 채널로 요청한다. Main은 목록에 있는 ID만 허용하고 그 작업의 최신 Promise<WorkState>를 반환한다. 없는 ID면 거절하고 현재 작업을 유지한다. 화면은 생성과 전환을 한 번에 하나만 실행하고, 전환 중에는 이전 요약을 숨긴다.
- renderer/index.tsx는 React를 초기화하고 renderer/App.tsx가 시작 화면을 그린다.

`npm run lint`는 정적 규칙, `npm test`는 타입 검사와 빌드 후 실제 Electron 창에서 React 렌더링과 preload 연결, getState() 응답, createWork()의 생성·거절과 입력 화면, selectWork()의 왕복 전환·거절과 선택 화면, require 미노출을 검사한다. 개발 서버를 종료한 뒤 실행한다. 빌드 결과는 `npm start`로 연다.

시작 화면에서 부산 여행 준비의 예시 표시, 요약, 먼저 할 일을 확인하고, 상단에서 작업을 바꿀 수 있다. 활동 수집, 외부 서버와 AI 연동은 포함하지 않는다.
