# 이어온 서버

Electron이 보낸 작업 한 건을 검증하고 인수인계를 돌려주는 API입니다. 계약은 [백엔드 명세](../docs/파트별-인계/백엔드.md)를 따릅니다. Python 3.11 이상이 필요합니다.

`POST /api/activity-groups`는 창을 쓴 기록(앱, 제목, 시간)을 최대 3개 작업으로 묶어 돌려줍니다. 인증, 요청 한도, 오류 형식은 `/api/briefing`과 같습니다. 작업마다 보관함에서 쓸 카테고리(`category`)를 하나씩 붙이며, 정하지 못하면 `null`입니다. 형식은 `server/app/schemas.py`의 `GroupRequest`, `GroupResult`를 봅니다.

모든 명령은 저장소 최상위 폴더에서 실행합니다.

## 설치와 테스트

```powershell
py -3.12 -m venv server/.venv
server/.venv/Scripts/python -m pip install -r server/requirements-test.txt
server/.venv/Scripts/python -m pytest server/tests -q
```

## 실행

접근 토큰은 시연자마다 따로 만들고 만료 시각을 붙입니다. 토큰은 문서나 저장소에 적지 않습니다.

```powershell
$token = server/.venv/Scripts/python -c "import secrets; print(secrets.token_urlsafe(32))"
$env:IEOON_TOKENS = "{`"$token`":`"2026-12-24T09:00:00+09:00`"}"
server/.venv/Scripts/python -m uvicorn server.app.main:create_app --factory --port 8000
```

`http://127.0.0.1:8000/docs`에서 요청을 직접 보내 볼 수 있습니다.

| 환경 변수 | 값 |
| --- | --- |
| `IEOON_TOKENS` | `{"토큰": "만료 시각"}` 형태의 JSON. 토큰은 32자 이상, 만료 시각은 시간대 포함. 없으면 모든 요청이 401입니다. |
| `IEOON_BRIEFING_MODE` | `mock`(기본, 고정 응답) 또는 `live`(`server/ai/briefing.py` 호출) |

## 배포

시작 명령은 아래와 같고, HTTPS는 배포 서비스가 처리합니다.

```sh
uvicorn server.app.main:create_app --factory --host 0.0.0.0 --port $PORT
```

호출 한도를 메모리에서 세므로 프로세스는 하나만 띄웁니다. 상태 확인 경로는 `/health`입니다.

## AI 모듈 연결

`server/ai/briefing.py`에 `async def generate_briefing(context)`를 두면 `live` 모드에서 요청마다 한 번 호출합니다. 입력은 `BriefingContext`, 반환은 `BriefingResult` 또는 같은 모양의 dict입니다. 형식 오류는 `InvalidModelOutput`, 제공자 장애는 `ProviderUnavailable`을 던집니다. 네 이름 모두 `server/app/schemas.py`에 있습니다.

## Electron에서 알아 둘 점

- 전체 URL, 절대 경로, 비밀번호나 키로 보이는 글자가 제목, 발췌, 할 일에 들어 있으면 422를 돌려줍니다. 웹 발췌에 주소가 섞이면 보내기 전에 지워야 합니다.
- 형식이 틀린 요청도 분당 10회 한도에 포함됩니다. 429에는 `Retry-After`(초)가 붙습니다.
