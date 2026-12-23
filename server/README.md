# 이어온 서버

Electron이 보낸 작업 한 건을 검증하고 인수인계를 돌려주는 API입니다. 처음 계약은 [백엔드 명세](../docs/파트별-인계/백엔드.md)에 있고, 지금의 정확한 형식은 `server/app/schemas.py`를 기준으로 합니다. Python 3.11 이상이 필요합니다.

`POST /api/activity-groups`는 창을 쓴 기록(앱, 제목, 시간, 선택 필드 `topicExcerpt` 최대 150자) 최대 60개를 과목이나 프로젝트처럼 큰 단위의 작업으로 묶고, 작업마다 세부 주제(`topics`)로 나눠 돌려줍니다. 기존 작업(`works`)에는 이미 쓰는 주제(`topics`)와 보관 여부(`archived`)를 함께 보낼 수 있습니다. 작업 수에는 상한이 없습니다. 인증, 요청 한도, 오류 형식은 `/api/briefing`과 같습니다. 작업마다 보관함에서 쓸 카테고리(`category`)를 하나씩 붙이며, 정하지 못하면 `null`입니다. 형식은 `server/app/schemas.py`의 `GroupRequest`, `GroupResult`를 봅니다.

`POST /api/categories`는 작업(`id`, `title`, 선택 `summary`) 최대 50개에 카테고리를 하나씩 붙여 `{ works: [{ id, category }] }`로 돌려줍니다. 정하지 못한 작업은 빠지며, mock 모드는 빈 목록을 줍니다. 인증, 한도, 오류 형식은 같습니다.

`POST /api/briefing`의 자료 종류는 `file`, `web`, `app`, `doc`입니다. 최근 자료 순서 `recent`(최대 3단계)를 함께 보내면 응답에 마지막 흐름 한 문장 `recentText`가 들어올 수 있습니다. 둘 다 선택 항목입니다. 예전 서버는 `doc`과 `recent`를 422로 거절하므로 앱과 서버를 같은 버전으로 실행합니다.

모든 명령은 저장소 최상위 폴더에서 실행합니다.

## 설치와 테스트

```powershell
py -3.12 -m venv server/.venv
server/.venv/Scripts/python -m pip install -r server/requirements-test.txt
server/.venv/Scripts/python -m pytest server/tests -q
```

macOS에서는 아래와 같습니다. AI 모듈까지 설치하고 테스트하는 방법은 [AI 모듈 README](./ai/README.md)에 있습니다.

```sh
python3 -m venv server/.venv
server/.venv/bin/pip install -r server/requirements-test.txt
server/.venv/bin/python -m pytest server/tests -q
```

## 실행

접근 토큰은 시연자마다 따로 만들고 만료 시각을 붙입니다. 토큰은 문서나 저장소에 적지 않습니다.

```powershell
$token = server/.venv/Scripts/python -c "import secrets; print(secrets.token_urlsafe(32))"
$env:IEOON_TOKENS = "{`"$token`":`"2026-12-24T09:00:00+09:00`"}"
server/.venv/Scripts/python -m uvicorn server.app.main:create_app --factory --port 8000
```

```sh
token=$(server/.venv/bin/python -c "import secrets; print(secrets.token_urlsafe(32))")
export IEOON_TOKENS="{\"$token\": \"2026-12-24T09:00:00+09:00\"}"
server/.venv/bin/python -m uvicorn server.app.main:create_app --factory --port 8000
```

만료 시각은 예시이므로 쓸 기간에 맞게 바꿉니다. 앱을 실행하는 터미널에는 같은 토큰을 `IEOON_ACCESS_TOKEN`으로 넣습니다. 실제 AI를 쓰려면 서버를 켜기 전에 `IEOON_BRIEFING_MODE`를 `live`로 정하고 [인증](./ai/README.md)을 준비합니다.

`http://127.0.0.1:8000/docs`에서 요청을 직접 보내 볼 수 있습니다.

| 환경 변수 | 값 |
| --- | --- |
| `IEOON_TOKENS` | `{"토큰": "만료 시각"}` 형태의 JSON. 토큰은 32자 이상, 만료 시각은 시간대 포함. 없으면 모든 요청이 401입니다. |
| `IEOON_BRIEFING_MODE` | `mock`(기본, 고정 응답) 또는 `live`(`server/ai/briefing.py` 호출) |

## 배포

아직 배포하지 않았습니다. 시작 명령은 아래와 같고, HTTPS는 배포 서비스가 처리합니다.

```sh
uvicorn server.app.main:create_app --factory --host 0.0.0.0 --port $PORT
```

호출 한도를 메모리에서 세므로 프로세스는 하나만 띄웁니다. 상태 확인 경로는 `/health`입니다.

## AI 모듈 연결

`server/ai/briefing.py`에 `async def generate_briefing(context)`를 두면 `live` 모드에서 요청마다 한 번 호출합니다. 입력은 `BriefingContext`, 반환은 `BriefingResult` 또는 같은 모양의 dict입니다. 형식 오류는 `InvalidModelOutput`, 제공자 장애는 `ProviderUnavailable`을 던집니다. 네 이름 모두 `server/app/schemas.py`에 있습니다.

## Electron에서 알아 둘 점

- 전체 URL, 절대 경로, 비밀번호나 키로 보이는 글자가 제목, 발췌, 할 일에 들어 있으면 422를 돌려줍니다. 웹 발췌에 주소가 섞이면 보내기 전에 지워야 합니다.
- 분류와 요약은 토큰마다 분당 10회 한도를 함께 씁니다. 형식이 틀린 요청도 포함됩니다. 429에는 `Retry-After`(초)가 붙습니다.
