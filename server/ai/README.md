# AI 분석 모듈

`server/app`이 `live` 모드에서 `briefing.py`의 `generate_briefing(context)`를 요청마다 한 번 호출합니다. 활동 기록을 작업별로 묶는 요청은 `grouping.py`의 `group_activities(request)`가 처리합니다. 입력과 출력 형식은 `server/app/schemas.py`를 따릅니다.

모든 명령은 저장소 최상위 폴더에서 실행합니다. `server/app`이 같은 브랜치에 있어야 합니다.

```sh
python3 -m venv server/.venv
server/.venv/bin/pip install -r server/requirements-test.txt -r server/ai/requirements.txt
server/.venv/bin/python -m pytest server -q       # 모델을 호출하지 않음
server/.venv/bin/python -m server.ai.evaluate 2   # 상황마다 2번씩 실제 모델 호출, 약 $0.31
```

평가 비용은 21개 상황을 2번씩 돌린 2026-12-23의 값입니다. 그 뒤 분류와 요약 지시문이 바뀌어 지금은 다를 수 있습니다. 비용과 속도 비교는 [개발 현황 7절](../../개발현황.md#7-ai-비용과-속도)에 있습니다.

서버는 `IEOON_BRIEFING_MODE=live`로 실행합니다.

인증은 둘 중 하나면 됩니다. 개인 PC에서는 `ant auth login`으로 로그인하면 키 없이 동작합니다([설치 안내](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)). 배포 서버에는 `ANTHROPIC_API_KEY`를 설정합니다.

| 환경 변수 | 값 |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API 키. 로그인했다면 없어도 됩니다. 서버에만 두고 저장소나 문서에 적지 않습니다. |
| `IEOON_AI_MODEL` | 기본 `claude-sonnet-5-6`. 연결 확인만 할 때는 더 싼 `claude-haiku-5-5` |
| `IEOON_AI_EFFORT` | 추론 강도. 기본 `low` |

`ANTHROPIC_LOG=debug`는 켜지 않습니다. SDK가 자료 본문을 로그에 남길 수 있습니다.

## 동작

1. 발췌를 줄과 문장으로 나눠 `S1.2` 같은 번호를 붙입니다. 실제 자료 ID는 모델에 보내지 않습니다.
2. 모델은 요약과 추천마다 근거 줄 번호를 적습니다. 없는 줄을 가리킨 항목은 버리고, 남은 요약이 없으면 502가 됩니다.
3. `key`와 `evidenceHash`는 첫 번째 근거 줄로 코드가 만듭니다. 기존 할 일과 같은 일이면 `key`를 다시 쓰고, 처음 근거 줄이 남아 있으면 `evidenceHash`도 유지합니다. 그래서 다른 줄이 바뀌어도 완료한 일을 다시 추천하지 않습니다.
4. 확인 질문에 답하면 고르지 않은 초안은 다음 분석에서 빠집니다.

18초 안에 답이 없으면 504, 제공자 오류와 키 누락은 503입니다. 자동 재시도는 하지 않습니다. 로그에는 모델 이름, 종료 이유, 토큰 수만 남습니다.

## 문장 규칙

- `summary`의 첫 문장은 작업 전체의 흐름, 마지막 문장은 멈춘 곳입니다. 한 문장이면 둘을 함께 담습니다. 이어서 붙이면 미니 팝업에 그대로 쓸 수 있습니다.
- 창 제목과 문서 이름, 위치만 있는 작업(PPT, PDF, 엑셀 등)은 만들던 문서와 찾아보던 자료까지만 말하고, 작성했거나 끝냈다고 말하지 않습니다.
- 구체적인 할 일을 만들 수 없으면 제안하지 않습니다.
- 최근 자료 순서(`recent`)를 받으면 같은 호출에서 `recentText` 한 문장을 함께 만듭니다. 단순한 흐름은 앱이 직접 만들므로 보내지 않습니다.
