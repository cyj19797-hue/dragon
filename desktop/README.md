# 이어온 데스크톱

Node.js 22.20.0, npm 10.9.3으로 확인했다. desktop에서 처음에는 `npm ci`, 개발할 때는 `npm run dev`를 실행한다. 첫 실행은 Electron 바이너리 다운로드를 위해 인터넷이 필요하다.

- main/index.ts는 창을 만들고 개발 서버 또는 빌드된 HTML을 연다.
- preload/index.ts는 window.ieoon.platform만 전달한다.
- renderer/index.tsx는 React를 초기화하고 renderer/App.tsx가 시작 화면을 그린다.

`npm run lint`는 정적 규칙, `npm test`는 타입 검사와 빌드 후 실제 Electron 창에서 React 렌더링과 preload 연결, require 미노출을 검사한다. 개발 서버를 종료한 뒤 실행한다. 빌드 결과는 `npm start`로 연다.

현재 단계는 시작 화면까지다. 활동 수집, 외부 서버와 AI 연동은 포함하지 않는다.
