# 이어온 데스크톱

전체 기능과 검증 상태는 [개발 현황](../개발현황.md)에 있다. 이 문서는 앱 내부의 동작을 설명한다.

Node.js 22.20.0, npm 10.9.3으로 확인했다. desktop에서 처음에는 `npm ci`, 개발할 때는 `npm run dev`를 실행한다. 첫 실행은 Electron 바이너리 다운로드를 위해 인터넷이 필요하다.

- main/index.ts는 창을 만들고 개발 서버 또는 빌드된 HTML을 연다.
- main/widget.ts는 창을 제목 표시줄 없는 위젯으로 만든다. 화면 오른쪽 위에 다른 창보다 앞에 뜨고, 가장자리를 끌어 크기를 바꾸면(최소 360×320) 화면이 창을 따라간다. ‘작게 보기’를 누르면 작은 막대가 되고, 막대를 누르면 원래 크기로 돌아온다. 바꾼 크기는 앱을 종료하면 처음 크기로 돌아간다.
- preload/index.ts는 window.ieoon.platform, getState(), getAllStates(), createWork(title), selectWork(workId), setPaused(workId, paused), deleteWork(workId), archiveWork(workId), restoreWork(workId), setCategory(workId, category), getArchive(), selectFiles(workId), suggestFiles(workId), addSuggested(workId, ids), openSources(workId, sourceIds), updateTask(workId, key, patch), preview(workId, sourceIds), analyze(previewId), getActivity(), setActivity(action), onActivity(listener), closeWindow(), setFolded(folded), onChange(listener)를 제공한다. 화면이 약속한 answer(), skipQuestion(), renewAccess()는 아직 없어 화면의 예시가 대신하며 저장되지 않는다.
- getState()는 인자 없이 state:get 채널을 통해 Main에 요청하고 shared/state.ts의 Promise<WorkState>를 반환한다. Main은 main/workStore.ts가 디스크에서 읽어 둔 상태를 돌려주며, 첫 실행에는 main/mockState.ts와 main/mockWorks.ts의 예시 작업 5개를 저장하고 시작한다. 파일과 문서 자료에는 실제 경로에서 읽은 확장자를 sources[].ext로 붙여 화면이 PDF, Excel 같은 형식을 표시한다. ext는 서버에 보내지 않는다. 예시 자료는 실제 파일이 없어 가상의 형식을 표시한다.
- getAllStates()는 state:all 채널로 열 수 있는 모든 작업의 상태를 Promise<WorkState[]>로 반환한다. 선택은 바꾸지 않으며, 파일이 손상된 작업은 뺀다. 첫 화면의 섹션과 전체 작업 목록을 그릴 때 쓴다.
- createWork(title)은 work:create 채널로 요청한다. Main은 앞뒤 공백을 제거하고 문자열이 아니거나 빈 이름이면 거절한다. 성공하면 빈 작업을 만들어 선택하고 최신 Promise<WorkState>를 반환한다. 저장에 실패하면 거절하고 기존 파일과 상태를 유지한다.
- selectWork(workId)는 work:select 채널로 요청한다. Main은 목록에 있는 ID만 허용하고 그 작업의 최신 Promise<WorkState>를 반환한다. 없는 ID이거나 저장에 실패하면 거절하고 현재 작업을 유지한다. 화면은 생성과 전환을 한 번에 하나만 실행하고, 전환 중에는 이전 요약을 숨긴다.
- setPaused(workId, paused)는 work:pause 채널로 그 작업의 기록만 멈추거나 재개하고 최신 Promise<WorkState>를 반환한다. 멈춘 작업은 파일을 감시하지 않고 자동 기록도 넣지 않는다. 재개할 때의 파일 내용을 새 기준으로 삼으므로 멈춘 동안의 변경만으로는 자료를 갱신하지 않는다. 자동 정리는 멈춘 작업의 이름을 서버에 함께 보내고, 그 작업으로 묶인 활동은 버린다.
- deleteWork(workId)는 work:delete 채널로 작업의 자료 목록, 요약, 할 일과 그 작업으로 묶인 활동 기록을 지우고 최신 Promise<WorkState>를 반환한다. 지운 작업을 보고 있었으면 남은 첫 작업을 고르고, 없으면 workId가 null이다. 원본 파일은 그대로 둔다. 활동 기록은 문서의 경로와 자료에 남은 창 제목으로 찾으므로, 500자를 넘어 자료에서 빠진 오래된 제목은 7일이 지나야 지워진다.
- archiveWork(workId)와 restoreWork(workId)는 work:archive, work:restore 채널로 작업을 보관하거나 되돌리고 최신 Promise<WorkState>를 반환한다. index.json의 그 작업에 archivedAt을 적을 뿐 작업 파일은 옮기지 않는다. 보관한 작업은 works와 getAllStates()에서 빠지고 파일을 감시하지 않는다. 자동 정리는 보관한 작업의 이름도 서버에 보내, 보관하기 전의 활동은 버리고 보관한 뒤의 활동은 새 작업으로 만든다.
- setCategory(workId, category)는 work:category 채널로 shared/archive.ts의 categories 중 하나나 null(미분류)을 저장한다. 자동 정리가 준 카테고리는 아직 정하지 않은 작업에만 저장한다. main/categorize.ts는 앱을 켤 때, 자동 정리가 끝났을 때, 보관할 때 카테고리를 정한 적이 없는 작업의 이름과 요약을 `/api/categories`로 보내 채운다. 자동 기록에 동의하고 멈추지 않았을 때만 보내며, 사용자가 고른 미분류(null)는 바꾸지 않는다.
- getArchive()는 archive:get 채널로 보관한 작업과 모든 작업의 완료한 할 일을 Promise<ArchiveItem[]>로 반환한다. 완료 시각은 작업 파일의 done에 남기며 서버와 WorkState에는 보내지 않는다. 이 기능 전에 완료한 할 일은 시각이 null이다. 카테고리별·주별 묶음은 화면이 shared/archive.ts의 groupArchive()로 만든다.
- selectFiles(workId)는 files:select 채널로 요청한다. Main이 파일 선택창을 열고 고른 .md, .txt, .csv를 그 작업의 자료로 등록한 뒤 최신 Promise<WorkState>를 반환한다. 취소하면 상태를 그대로 반환한다. 없는 작업, 일시정지한 작업, 읽을 수 없는 파일, 자료 20개 초과, 저장 실패는 거절하며 함께 고른 파일도 등록하지 않는다.
- suggestFiles(workId)는 files:suggest 채널로 최근 7일 안에 열거나 수정한 .md, .txt, .csv 중 최대 5개를 Promise<FileSuggestion[]>로 반환한다. main/recentFiles.ts가 macOS Spotlight(mdfind, mdls)에서 연 횟수, 마지막으로 연 시각, 수정 시각만 조회하며 파일은 열지 않는다. 숨김 폴더, Library, node_modules와 이미 등록한 파일은 뺀다. Windows에서는 main/windows.ts가 최근 문서 바로가기와 Windows 검색 색인을 조회하고 AppData를 뺀다. Windows는 파일별로 연 횟수를 남기지 않아 최근에 쓴 순서로만 추천한다. 그 밖의 운영체제에서는 빈 배열을 반환한다. 추천은 화면에서 뺐고, 나중에 다시 쓸 수 있게 이 API와 addSuggested()만 남겨 두었다.
- addSuggested(workId, ids)는 files:add-suggested 채널로 사용자가 고른 추천을 등록한다. Main이 추천한 적 있는 ID만 받으며 이후 처리는 selectFiles와 같다. 앱을 다시 실행하면 추천 ID가 바뀌므로 다시 조회한다.
- openSources(workId, sourceIds)는 sources:open 채널로 그 작업에 등록된 파일을 기본 앱에서 열고 Promise<{ opened, failed }>에 자료 ID를 나눠 반환한다. 중복 ID는 한 번만 연다. 등록되지 않은 ID, 없어진 파일, 허용하지 않는 종류로 바뀐 파일은 열지 않고 failed에 넣는다. 모두 열었으면 앱 창을 숨기고 미니 팝업을 띄우고, 하나라도 실패하면 안내를 볼 수 있게 앱 창을 그대로 둔다. 웹 자료는 아직 주소를 저장하지 않아 failed로 반환한다. 문서 자료(`kind: 'doc'`)는 macOS와 Windows에서 쓰던 앱으로 열고, 지원하는 앱이면 마지막 위치로 옮긴다. 옮기지 못해도 파일이 열렸으면 opened에 넣는다.
- updateTask(workId, key, patch)는 task:update 채널로 할 일의 action이나 status(open, done, dismissed)를 바꿔 저장하고 최신 Promise<WorkState>를 반환한다. 바뀔 때마다 tasksRevision을 올리고, 문구를 고치면 userEdited를 true로 둔다. 문구는 1~500자다. shared/tasks.ts의 listTasks()가 추천과 저장된 할 일을 합친다. key와 evidenceHash가 모두 같으면 사용자의 상태를 유지하고, 근거가 달라지면 할 일을 다시 열되 직접 고친 문구는 유지한다. 다른 작업의 요약은 쓰지 않는다.
- 화면은 할 일을 바꾸거나 자료가 바뀌어도 이전 요약을 작성 시각과 함께 계속 보여 주고, 자료가 바뀌었으면 이전 요약임을 알린다.
- preview(workId, sourceIds)는 analysis:preview 채널로 서버에 보낼 내용을 만들어 Promise<{ previewId, payload }>를 반환한다. 아직 아무것도 보내지 않는다. main/redact.ts가 주소, 경로, 비밀번호나 키로 보이는 글자를 [가림]으로 바꾸므로 화면에는 실제로 보낼 내용이 그대로 보인다.
- analyze(previewId)는 analysis:run 채널로 마지막 미리보기를 한 번만 POST /api/briefing에 보낸다. 성공하면 요약을 저장하고 Briefing을, 실패하면 { error: { code, message } }를 반환하며 이전 요약을 유지한다. 백엔드 명세의 코드 외에 OUTDATED는 미리보기가 오래됐거나 기다리는 동안 기록이 바뀐 경우, SAVE_FAILED는 저장하지 못한 경우다. 25초까지 기다린다.
- 서버 주소와 토큰은 지금은 개발용 환경 변수 IEOON_SERVER_URL(기본 http://127.0.0.1:8000)과 IEOON_ACCESS_TOKEN으로만 정한다. 이 PC의 서버가 아니면 HTTPS여야 한다. 토큰이 없으면 보내지 않고 UNAUTHORIZED를 반환한다. 토큰은 저장소와 문서에 적지 않는다.
- onChange(listener)는 등록한 파일이 저장돼 자료가 바뀔 때마다 state:changed 채널로 최신 WorkState를 전달하고, 구독 해제 함수를 반환한다. main/watchFiles.ts가 파일이 있는 폴더를 감시하고 0.3초 동안 잠잠해지면 등록한 파일만 읽는다. 앱을 시작할 때와 창으로 돌아올 때도 다시 확인한다. 일시정지한 작업은 읽지 않고, 지우거나 옮긴 파일은 마지막 발췌를 유지한다. 앱을 완전히 종료하면 감지하지 않는다.
- main/sourceFile.ts는 파일 앞부분 256 KiB만 읽어 최대 500자를 발췌한다. 500자를 넘는 파일의 뒤쪽이 바뀌면 첫 줄과 바뀐 곳 주변을 발췌한다. UTF-8이 아니면 EUC-KR로 읽는다. 같은 파일을 다시 고르면 자료 ID를 유지하고, 내용이 달라졌을 때만 발췌와 revision을 갱신한다. 바뀐 줄은 원문 대신 저장한 줄별 지문으로 찾는다.
- main/background.ts는 창을 닫아도 메뉴 막대에 남아 계속 기록하게 하고, PC 잠금을 풀면 기존 창 하나를 앞으로 가져온다. 잠긴 동안에는 창을 숨기고 어떤 방법으로도 열지 않는다. 절전 해제만으로는 창을 띄우지 않고 파일만 다시 확인한다. 메뉴 막대 아이콘에서 ‘이어온 열기’와 ‘완전히 종료’를 고를 수 있다. Windows에서는 작업 표시줄의 아이콘을 왼쪽 클릭하면 창이 열리고 오른쪽 클릭하면 메뉴가 열린다. 완전히 종료하면 잠금 해제를 감지하지 않는다.
- main/popup.ts의 `showPopup({ title, summary, stoppedAt, next })`는 앱 창을 숨기고 화면 오른쪽 아래에 미니 팝업을 하나만 띄운다. title만 필수이고 없는 항목은 빼고 보여 준다. 포커스를 가져가지 않으며, 끌어서 옮길 수 있고 × 버튼을 누르거나 앱을 다시 열거나 PC를 잠그면 사라진다. openSources()가 자료를 모두 열면 popupOf()가 만든 작업 이름, 저장된 요약(최대 3문장), 남은 첫 할 일로 띄운다. 마지막으로 하던 작업(recent)이 있으면 요약은 첫 문장만 쓰고 최근 흐름을 함께 보여 준다. stoppedAt은 방금 연 문서의 저장된 마지막 위치이며, 위치를 모르면 뺀다. 팝업을 띄울 때 AI를 부르지 않는다.
- shared/recent.ts는 작업을 마친 시점 앞 10분의 자료 순서를 최대 3단계로 다룬다. 한 자료만 봤거나 두 항목을 오간 흐름은 로컬에서 문장을 만들고, 서로 다른 세 항목을 오갔고 자료가 둘 이상일 때만 기존 요약 요청에 `recent`로 함께 보낸다. AI를 따로 부르지 않는다.
- renderer/index.tsx는 React를 초기화하고 renderer/App.tsx가 시작 화면을 그린다.

## 로컬 저장

Main만 `app.getPath('userData')/ieoon-data`에 저장한다. macOS에서는 `~/Library/Application Support/이어온/ieoon-data`다.

- index.json은 작업 목록과 마지막 선택 ID, works/<작업 ID>.json은 작업별 데이터다. 등록한 파일의 실제 경로는 작업별 JSON의 files에만 저장하고 화면에는 보내지 않는다. 읽을 때 main/workSchema.ts로 형식과 ID를 검사한다.
- 매번 새 이름의 임시 파일에 쓴 뒤 rename으로 교체하고, 성공한 뒤에만 메모리 상태를 바꾼다.
- index.json이 손상됐거나, 작업 파일이 하나라도 있는데 index.json이 없으면 덮어쓰지 않고 모든 IPC 호출을 거절하며, 화면에 오류를 표시한다. 새로 시작하려면 ieoon-data 폴더를 다른 곳으로 옮기고 다시 실행한다.
- 작업 파일 하나만 손상됐으면 나머지 작업을 연다. 손상된 작업은 목록과 파일에 남지만 선택하면 거절하고 화면에 안내한다. 자동 복구는 없다.
- 앱은 한 번에 하나만 실행된다. 다시 실행하면 이미 열린 창을 앞으로 가져온다.

`npm run lint`는 정적 규칙, `npm test`는 타입 검사와 빌드 후 실제 Electron 창에서 React 렌더링과 preload 연결, getState() 응답, createWork()의 생성·거절과 입력 화면, selectWork()의 왕복 전환·거절과 작업 섹션, getAllStates(), selectFiles()의 등록·갱신·거절과 자료 목록(선택창은 결과를 대신 넣음), suggestFiles()와 addSuggested()의 순위·등록·거절(화면 없이 API로 확인, 사용 기록은 대신 넣음), openSources()의 열기 결과와 이어하기 버튼(기본 앱은 실행하지 않음), 실제 파일 저장 후 onChange()와 화면 갱신, 잠금·해제·창 닫기·트레이(잠금은 OS 이벤트를 대신 보냄), 창 크기 조절과 접기, 미니 팝업의 표시와 닫기, setPaused()의 중지·재개와 자동 정리 제외, deleteWork()의 삭제와 실패 처리, 보관함의 저장·되돌리기·카테고리와 카테고리별·주별 화면, updateTask()의 완료·수정·삭제·되돌리기와 재실행 후 유지, 작업이 6개·7개·15개일 때의 섹션과 고정, 전체 작업 목록·정렬·검색(작업은 테스트 안에서만 만들고 지움), 할 일이 없을 때 마지막으로 본 자료로 이어하기와 일부 열기 실패, 예시 장면으로 본 자동 정리의 진행 표시와 다시 시도, preview()와 analyze()의 가림·전송·실패·늦은 응답(이 PC의 가짜 서버 사용), 저장 후 복원, 저장 실패와 손상 파일 처리, require 미노출을 검사한다. 테스트 데이터는 매번 새 임시 폴더에 두므로 실제 저장 데이터를 건드리지 않는다. 개발 서버를 종료한 뒤 실행한다. 빌드 결과는 `npm start`로 연다.

시작 화면에는 작업마다 섹션이 하나씩 가로로 놓인다. 작업이 7개 이상이면 최근 작업 5개와 ‘전체 작업 보기’ 섹션만 보이고, 이 섹션을 누르면 모든 작업을 표로 펼쳐 이름으로 찾거나 최신순, 오래된순, 이름순으로 볼 수 있다. 할 일이 없어도 이어하기 버튼이 마지막으로 본 자료를 열고, 본 자료도 없으면 ‘자료 고르기’가 나온다. 마지막으로 연 작업은 최근 5개에 들지 않아도 섹션으로 보인다. 작업이 2개 이상이면 섹션을 가리킬 때 핀이 나오고, 누른 순서대로 4개까지 맨 앞에 고정된다. 연 작업의 ‘← 전체 작업’ 옆에도 같은 핀이 있다. 섹션에서 요약과 먼저 할 일을 확인하고, 눌러서 연 작업은 작업 요약, 체크리스트 두 탭으로 나뉜다. 왼쪽에서 먼저 할 일을, 작업 요약 탭에서 요약과 자료별 발췌를 함께 보고, ‘파일 추가’로 자료를 등록할 수 있다. 웹 기록, 토큰 입력 창은 포함하지 않는다.

## 활동 자동 기록 (macOS, Windows)

처음 켤 때 뜨는 안내나 첫 화면 ‘새 작업’ 옆의 ‘자동 기록 켜기’에서 한 번 동의하면 그 뒤로는 누를 것이 없다. 동의한 뒤 앞에 있는 창의 앱 이름, 제목, 열린 파일 위치를 5초마다 읽어 `ieoon-data/activity.json`에 최근 7일치만 둔다. 앱을 시작하거나 닫은 창을 다시 열거나 PC 잠금을 풀면 `main/handover.ts`가 지난 기록을 `/api/activity-groups`로 보내 작업별로 묶고, 작업마다 `/api/briefing`으로 요약과 다음 할 일을 만든다. 자동 정리는 미처리 활동이 합계 1분 이상일 때 실행한다. 한 번에 사용 시간이 긴 창 최대 60개를 분류하며 작업 수를 세 개로 제한하지 않는다. 서버 요청 한도에 걸리면 안내받은 시간 뒤 한 번 다시 시도한다. 그래도 실패하면 아래 ‘실패한 요약 다시 받기’를 따른다. 열어 둔 .md·.txt·.csv 파일은 자료로 자동 등록한다. 자동 정리는 확인 화면 없이 보내며, 가리는 규칙은 직접 분석할 때와 같다.

- 열어 둔 PPT, PDF, 엑셀, 워드, 한글 등은 문서마다 자료로 등록한다. 실제 경로와 마지막 위치는 작업 JSON의 `docs`에 두고, 화면과 서버에는 파일 이름과 위치 글만 보낸다. PDF 본문은 아래 본문 분석을 켰을 때만 읽는다.
- 마지막 위치는 `main/places.ts`가 읽고 옮긴다. PowerPoint와 Keynote는 슬라이드, 미리보기는 쪽, Numbers는 시트다. 미리보기는 창 제목에서 쪽을 읽고, 나머지 앱은 처음 읽을 때 macOS가 제어 권한을 묻는다. 거절하면 파일만 연다. Numbers, Keynote, Pages는 오피스 파일을 새 문서로 바꿔 열어 원본 위치를 알려 주지 않으므로 검색 색인에서 이름이 같은 파일을 찾고, 하나일 때만 기록한다. macOS의 Excel, Word, 한글, Acrobat과 브라우저에서 연 PDF는 위치를 다루지 않는다. Windows는 아래에 따로 적는다.
- 화면 캡처와 키 입력은 읽지 않는다. 메신저, 메일, 비밀번호 앱, 시크릿 창, 로그인·결제·은행 제목은 저장하기 전에 버린다(`main/activity.ts`). 제목으로 거르므로 모든 민감한 창을 막지는 못한다.
- macOS는 시스템 설정 > 개인정보 보호 및 보안 > 손쉬운 사용에서 Electron을 허용해야 한다. 터미널에서 띄운 앱은 터미널의 권한을 따르므로 `npm run build` 뒤 `npm run start:mac`으로 연다.
- Windows는 따로 권한이 필요 없다. `main/windows.ts`가 PowerShell 프로세스 하나를 숨긴 채 띄워 두고 창을 읽으며, 앱이 꺼지면 함께 끝난다. 앱은 실행 파일 이름(`win.chrome`)으로 구분한다.
- Windows의 Chromium 계열 브라우저는 시크릿 창인지 확인하지 못하면 기록하지 않는다. Firefox는 제목으로만 거른다.
- Windows는 창이 연 파일의 위치를 알려 주지 않는다. 창 제목의 파일 이름을 최근 문서, 검색 색인, 앱의 실행 인자에서 찾아 하나로 정해질 때만 기록한다. 이름이 같은 파일이 여럿이면 창 제목만 남긴다.
- Windows의 마지막 위치는 `main/windows.ts`가 다룬다. PowerPoint(슬라이드)와 Excel(시트)은 앱에 물어 읽고 그 위치로 옮긴다. Edge·Chrome 같은 Chromium 브라우저로 연 이 PC의 PDF는 쪽 번호 칸을 읽고 `#page=`로 연다. 한쇼와 한컴 PDF는 읽기만 하고, 다시 열 때는 미니 팝업에 글로 알린다. Acrobat, 워드, 한글은 파일만 연다.
- 브라우저가 이 PC의 PDF를 열었는지 알기 위해 주소창을 확인한다. 웹 주소는 PowerShell 프로세스 밖으로 넘기지 않고 저장하지 않는다. 한 화면에 여러 쪽이 보이면 브라우저가 다음 쪽 번호를 알려 줄 수 있다.
- Windows에서 앱 자료를 열면 실행 중인 창을 앞으로 가져오고, 없으면 설치된 앱을 찾아 연다. 설정·계산기처럼 ApplicationFrameHost로 뜨는 스토어 앱은 기록하지 않는다.
- 파일 링크를 만들 권한이 없는 Windows에서는 `npm test`가 링크를 쓰는 항목만 건너뛰고 SKIP을 출력한다.
- 설치한 앱은 동의하면 PC 로그인 때 자동으로 켜진다. 개발용 실행(`npm run start:mac`)은 자동으로 켜지지 않는다. 창을 닫아도 트레이(메뉴 막대)에서 계속 기록한다.

### 날짜별 기록

작업 상세의 ‘날짜별 기록’은 하루마다 쓴 시간, 다룬 주제, 마지막으로 본 자료와 위치를 보여 준다. 분류할 때 이미 가진 활동 구간을 `main/days.ts`가 기기의 현지 자정에서 나눠 작업 JSON의 `days`에 더한다. AI를 따로 부르지 않고 `days`를 서버로 보내지도 않는다. 이 기능 전에 쌓인 시간은 날짜를 알 수 없어 나누지 않는다. 위치는 그날 읽은 것만 적는다. 웹페이지는 마지막 위치만 알고 있어 마지막으로 본 날에만 적는다.

`countedUntil`은 쓴 시간에 이미 더한 마지막 시각이다. 저장 직후 앱이 꺼져 같은 활동을 다시 분류해도 그 전의 시간은 더하지 않는다. 작업을 합칠 때는 `mergeDays(남는 작업의 days, 합칠 작업의 days)`를 한 번만 쓰고 `countedUntil`은 둘 중 늦은 값으로 둔다. 자료만 옮길 때는 옮긴 자료가 쓴 시간을 따로 알 수 없으므로 이력을 나누지 않는다.

### 실패한 요약 다시 받기

분류를 저장할 때 작업 파일에 `summaryPending: true`를 함께 적고, 요약을 저장할 때 지운다. 앱을 다시 켜면 새 활동이 없어도 이 표시가 남은 작업만 요약한다. 연결 오류, 시간 초과, 요청 제한, 잘못된 AI 응답, 기다리는 동안 바뀐 기록은 30초, 2분, 10분 뒤에 스스로 다시 시도한다. 그 뒤에는 앱으로 돌아오거나 ‘지금 정리’를 누를 때 다시 시도한다. 인증, 입력, 저장 오류는 ‘지금 정리’를 누르거나 앱을 다시 켤 때만 다시 보낸다. 분류 요청이 실패해도 같은 간격을 쓴다.

다시 보낼 때는 이전 요청을 쓰지 않고 최신 자료로 새로 만든다. 지우거나 멈추거나 보관한 작업은 뺀다. 기록을 멈추면 보내지 않고 다시 켜면 이어서 받는다. 본문 분석을 끄면 전에 저장한 발췌도 요청에서 뺀다. 새 결과를 저장할 때까지 이전 요약을 유지한다. 작업을 합치거나 자료를 옮긴 뒤 요약을 다시 받게 하려면 남은 작업의 `summaryPending`을 true로 저장한다.

진행 상황은 `ActivityStatus.progress`로 온다. 타입은 `shared/state.ts`의 `OrganizeProgress`다.

| stage | 뜻 |
| --- | --- |
| `idle` | 정리할 기록이 없었다 |
| `grouping` | 작업 분류 중 |
| `summarizing` | 요약 중. `done`/`total`을 함께 보여 준다 |
| `done` | 모두 끝남 |
| `waiting` | 일부가 실패했거나 남았고 곧 스스로 다시 시도한다 |
| `failed` | 실패했고 사용자가 다시 시도해야 한다 |

세 작업 중 하나가 실패해 재시도를 기다리는 예시다. 분류가 실패하면 `failed` 대신 `grouping`에 같은 형식의 값이 들어간다. `retryable`이 false면 인증이나 자료부터 바로잡아야 하고, `retryAt`이 null이면 자동으로 다시 시도하지 않는다.

```json
{
  "stage": "waiting", "done": 2, "total": 3, "grouping": null,
  "failed": [{ "workId": "작업 ID", "code": "TIMEOUT", "retryable": true, "retryAt": "2026-12-23T10:00:30.000Z" }]
}
```

### 본문 분석 (따로 동의)

앱을 켤 때 뜨는 안내나 ‘기록 중’ → ‘본문 분석 켜기’로 동의한다. 기본은 꺼짐이고, 끄면 읽어 둔 글을 활동 기록과 작업 자료에서 모두 지운다. 발췌는 7일 뒤에도 지운다.

- `main/pdfText.ts`는 정리할 때 사용자 폴더와 iCloud의 PDF에서 첫 쪽과 마지막으로 본 쪽만 읽는다. 분석은 `main/pdfWorker.ts`(pdf.js)가 별도 프로세스에서 하고 8초 안에 답이 없으면 포기한다. 암호, 손상, 스캔본, 100MB 초과면 이름과 위치만 쓴다.
- `main/webReceiver.ts`는 `127.0.0.1:43127`에서 고정된 확장 ID의 요청만 받는다. ‘크롬 연결’로 만든 6자리 코드는 60초 동안 한 번만 쓸 수 있다. 연결과 진행 중이던 기록은 `ieoon-data/web.json`에 남아 앱과 Chrome을 다시 켜도 이어진다. 토큰은 지문만 저장하고, 본문 분석을 끄면 연결도 지운다.
- `main/excerpts.ts`가 연락처, 번호, 주소, 인증정보를 가리고 길이를 줄인다. 경로와 웹 주소는 작업 JSON의 `docs`, `web`에만 두고 화면과 서버에 보내지 않는다.
- `removeSite(origin)`은 사이트 허용을 거두고 그 사이트에서 읽은 글을 지운다. `setActivity`에 `read`, `unread`, `pair`가 추가됐다.
- 새 앱은 `topicExcerpt`를 아는 새 서버가 필요하다. 예전 서버는 본문이 든 분류 요청을 422로 거절한다.
- 처음 받은 뒤 `npm install`을 다시 실행한다(pdfjs-dist 추가). `--omit=optional`은 빌드 도구까지 빠지므로 쓰지 않는다.

### 웹 주소 (macOS Chrome)

`main/webAddress.ts`가 맨 앞 Chrome 창의 주소를 읽어 활동 기록과 작업 JSON의 `apps`, `web`에 둔다. 자료를 다시 열 때만 쓰고 화면과 서버에는 보내지 않는다. 시크릿 창은 기록하지 않고, 로그인 주소와 토큰 같은 값이 든 주소는 저장하지 않는다. 처음에는 macOS가 Chrome을 제어해도 되는지 묻는다. 거절하면 Chrome만 앞으로 가져온다.
