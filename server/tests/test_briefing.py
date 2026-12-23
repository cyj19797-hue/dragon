import asyncio
import copy
import logging
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from server.app import mock
from server.app.auth import AccessControl
from server.app.main import create_app
from server.app.schemas import InvalidModelOutput, ProviderUnavailable

TOKEN = "test-only-token-" + "a" * 32
EXPIRED = "test-only-token-" + "b" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}

# 인계 문서 '공통 계약 v4'의 예시와 같은 값이다.
REQUEST = {
    "workId": "trip", "revision": 4, "tasksRevision": 0, "title": "부산 여행 준비",
    "sources": [
        {"id": "s1", "kind": "file", "title": "비교표", "evidence": "A와 B의 가격과 거리 입력 완료. B 취소 기한은 빈칸."},
        {"id": "s2", "kind": "web", "title": "B 숙소 예약 조건", "evidence": "무료 취소 기한은 객실별로 확인하세요."},
    ],
    "tasks": [], "answers": [],
}
RESULT = {
    "summary": [{"text": "두 곳의 가격과 거리를 채웠고 B의 취소 기한이 비어 있어요.", "sourceIds": ["s1"]}],
    "suggestions": [{
        "key": "s1:B:cancel", "evidenceHash": "sample-v1", "action": "B 숙소 무료 취소 기한을 비교표에 적기",
        "reason": "두 숙소의 취소 조건을 비교하려면 필요해요.", "sourceIds": ["s2", "s1"],
    }],
    "question": None,
}
QUESTION = {
    "id": "q1", "text": "어느 초안에서 이어갈까요?",
    "options": [{"sourceId": "s1", "label": "초안 A"}, {"sourceId": "s2", "label": "초안 B"}],
}
TASK = {"key": "s1:B:cancel", "action": "B 취소 기한 기록", "status": "done", "evidenceHash": "sample-v1", "userEdited": False}


def changed(base, **values):
    return {**copy.deepcopy(base), **values}


class FakeModel:
    """모델 대신 정해 둔 값을 돌려주고 불린 횟수를 센다."""

    def __init__(self, output=RESULT):
        self.output = output
        self.contexts = []

    async def __call__(self, context):
        self.contexts.append(context)
        if isinstance(self.output, Exception):
            raise self.output
        return copy.deepcopy(self.output)


def client_for(generator=None, mode="mock", **options):
    now = datetime.now(UTC)
    access = AccessControl({TOKEN: now + timedelta(hours=1), EXPIRED: now - timedelta(seconds=1)})
    return TestClient(create_app(access=access, generator=generator, mode=mode, **options))


def assert_error(response, status, code):
    assert response.status_code == status
    assert response.json()["error"]["code"] == code
    assert set(response.json()["error"]) == {"code", "message"}


# 모델 없이 왕복

def test_health_needs_no_token():
    response = client_for().get("/health")
    assert (response.status_code, response.json()) == (200, {"status": "ok"})


def test_contract_example_round_trip():
    response = client_for().post("/api/briefing", json=REQUEST, headers=AUTH)
    assert response.status_code == 200
    assert response.json() == {"workId": "trip", "revision": 4, "tasksRevision": 0, **RESULT}
    assert response.headers["X-Briefing-Mode"] == "mock"
    assert response.headers["Cache-Control"] == "no-store"


def test_live_mode_is_reported():
    response = client_for(FakeModel(), mode="live").post("/api/briefing", json=REQUEST, headers=AUTH)
    assert response.headers["X-Briefing-Mode"] == "live"


def test_model_gets_only_consented_fields():
    model = FakeModel()
    client_for(model).post("/api/briefing", json=REQUEST, headers=AUTH)
    assert set(model.contexts[0].model_dump()) == {"title", "sources", "tasks", "answers", "recent"}


# 모델을 부르기 전에 막는 요청

@pytest.mark.parametrize("headers", [
    {}, {"Authorization": "Bearer wrong"}, {"Authorization": f"Basic {TOKEN}"}, {"Authorization": f"Bearer {EXPIRED}"},
])
def test_unauthorized_never_calls_model(headers):
    model = FakeModel()
    assert_error(client_for(model).post("/api/briefing", json=REQUEST, headers=headers), 401, "UNAUTHORIZED")
    assert not model.contexts


SOURCE = REQUEST["sources"][0]
INVALID = {
    "중복 자료 ID": changed(REQUEST, sources=[SOURCE, SOURCE]),
    "자료 없음": changed(REQUEST, sources=[]),
    "자료 21개": changed(REQUEST, sources=[{**SOURCE, "id": f"s{i}"} for i in range(21)]),
    "발췌 501자": changed(REQUEST, sources=[{**SOURCE, "evidence": "가" * 501}]),
    "없는 자료를 고른 답변": changed(REQUEST, answers=[{"questionId": "q1", "sourceId": "s9"}]),
    "같은 질문에 두 번 답변": changed(REQUEST, answers=[{"questionId": "q1", "sourceId": s} for s in ("s1", "s2")]),
    "알 수 없는 필드": changed(REQUEST, path="비교표.csv"),
    "자료의 알 수 없는 필드": changed(REQUEST, sources=[{**SOURCE, "url": "example"}]),
    "음수 revision": changed(REQUEST, revision=-1),
    "문자열 revision": changed(REQUEST, revision="4"),
    "모르는 상태": changed(REQUEST, tasks=[{**TASK, "status": "later"}]),
    "전체 URL": changed(REQUEST, sources=[{**SOURCE, "evidence": "https://example.org/hotel-b?id=1"}]),
    "윈도우 경로": changed(REQUEST, sources=[{**SOURCE, "evidence": r"C:\Users\me\비교표.csv"}]),
    "절대 경로": changed(REQUEST, sources=[{**SOURCE, "evidence": "파일: /home/me/a.csv"}]),
    "비밀번호": changed(REQUEST, sources=[{**SOURCE, "evidence": "비밀번호: hunter2"}]),
    "접근 토큰": changed(REQUEST, title=f"메모 {TOKEN}"),
}


@pytest.mark.parametrize("body", INVALID.values(), ids=INVALID.keys())
def test_invalid_input_never_calls_model(body):
    model = FakeModel()
    assert_error(client_for(model).post("/api/briefing", json=body, headers=AUTH), 422, "INVALID_INPUT")
    assert not model.contexts


@pytest.mark.parametrize("content, kind", [
    (b"{", "application/json"),
    (b"[" * 5000, "application/json"),
    (b'{"workId":"a","workId":"b"}', "application/json"),
    (b"\xff\xfe", "application/json"),
    (b"{}", "text/plain"),
    (b'{"title":"' + b"a" * (64 * 1024) + b'"}', "application/json"),
], ids=["깨진 JSON", "깊은 중첩", "중복 필드", "UTF-8 아님", "다른 형식", "64KiB 초과"])
def test_unreadable_body_is_422(content, kind):
    model = FakeModel()
    response = client_for(model).post("/api/briefing", content=content, headers={**AUTH, "Content-Type": kind})
    assert_error(response, 422, "INVALID_INPUT")
    assert not model.contexts


@pytest.mark.parametrize("evidence", ["1박 98,000원 / 도보 7분", "체크인 3일 전 18:00까지", "가격/거리 비교", ""])
def test_ordinary_evidence_is_accepted(evidence):
    body = changed(REQUEST, sources=[{**SOURCE, "evidence": evidence}, REQUEST["sources"][1]])
    assert client_for(FakeModel()).post("/api/briefing", json=body, headers=AUTH).status_code == 200


def test_eleventh_call_in_a_minute_is_limited():
    model = FakeModel()
    client = client_for(model)
    for _ in range(10):
        assert client.post("/api/briefing", json=REQUEST, headers=AUTH).status_code == 200
    response = client.post("/api/briefing", json=REQUEST, headers=AUTH)
    assert_error(response, 429, "RATE_LIMITED")
    assert 1 <= int(response.headers["Retry-After"]) <= 60
    assert len(model.contexts) == 10


# 모델 출력 재검증

SUGGESTION = RESULT["suggestions"][0]
BAD_OUTPUT = {
    "필드 누락": {"summary": RESULT["summary"], "suggestions": []},
    "요약 없음": changed(RESULT, summary=[]),
    "요약 네 개": changed(RESULT, summary=RESULT["summary"] * 4),
    "없는 근거 ID": changed(RESULT, summary=[{"text": "요약", "sourceIds": ["s9"]}]),
    "근거 없는 추천": changed(RESULT, suggestions=[{**SUGGESTION, "sourceIds": []}]),
    "네 번째 추천": changed(RESULT, suggestions=[{**SUGGESTION, "key": f"k{i}"} for i in range(4)]),
    "중복 추천": changed(RESULT, suggestions=[SUGGESTION, SUGGESTION]),
    "질문과 추천 동시": changed(RESULT, question=QUESTION),
    "없는 자료를 고르는 질문": changed(RESULT, suggestions=[], question={
        **QUESTION, "options": [{"sourceId": "s9", "label": "?"}]}),
    "추가 필드": changed(RESULT, command="rm"),
    "형식 오류 예외": InvalidModelOutput("원문 일부"),
}


@pytest.mark.parametrize("output", BAD_OUTPUT.values(), ids=BAD_OUTPUT.keys())
def test_bad_model_output_is_502(output):
    model = FakeModel(output)
    assert_error(client_for(model).post("/api/briefing", json=REQUEST, headers=AUTH), 502, "INVALID_MODEL_OUTPUT")
    assert len(model.contexts) == 1


@pytest.mark.parametrize("failure", [ProviderUnavailable("키 정보"), RuntimeError("비교표 원문")])
def test_provider_failure_is_503_without_details(failure):
    response = client_for(FakeModel(failure)).post("/api/briefing", json=REQUEST, headers=AUTH)
    assert_error(response, 503, "AI_UNAVAILABLE")
    assert str(failure) not in response.text


def test_slow_model_is_504():
    async def slow(context):
        await asyncio.sleep(5)

    response = client_for(slow, analysis_timeout=0.05).post("/api/briefing", json=REQUEST, headers=AUTH)
    assert_error(response, 504, "TIMEOUT")


# 체크 상태와 확인 질문

@pytest.mark.parametrize("status", ["done", "dismissed"])
def test_closed_task_does_not_return_on_same_evidence(status):
    body = changed(REQUEST, tasks=[{**TASK, "status": status}])
    response = client_for(FakeModel()).post("/api/briefing", json=body, headers=AUTH)
    assert response.json()["suggestions"] == []


def test_closed_task_returns_when_evidence_changed():
    body = changed(REQUEST, tasks=[{**TASK, "evidenceHash": "older"}])
    response = client_for(FakeModel()).post("/api/briefing", json=body, headers=AUTH)
    assert [s["key"] for s in response.json()["suggestions"]] == ["s1:B:cancel"]


def test_user_edited_wording_is_kept():
    body = changed(REQUEST, tasks=[{**TASK, "status": "open", "userEdited": True}])
    response = client_for(FakeModel()).post("/api/briefing", json=body, headers=AUTH)
    assert response.json()["suggestions"][0]["action"] == "B 취소 기한 기록"


def test_question_when_evidence_is_not_enough_then_answer():
    body = changed(REQUEST, workId="report", title="보고서 작성", sources=[
        {"id": "a", "kind": "file", "title": "초안 A", "evidence": "제목과 목차"},
        {"id": "b", "kind": "file", "title": "초안 B", "evidence": "본문 일부"},
    ])
    client = client_for()
    asked = client.post("/api/briefing", json=body, headers=AUTH).json()
    assert asked["suggestions"] == []
    assert [option["sourceId"] for option in asked["question"]["options"]] == ["a", "b"]

    body["answers"] = [{"questionId": asked["question"]["id"], "sourceId": "b"}]
    answered = client.post("/api/briefing", json=body, headers=AUTH).json()
    assert answered["question"] is None
    assert answered["summary"][0]["sourceIds"] == ["b"]


# 기록과 설정

def test_logs_have_no_evidence_or_token(caplog, capfd):
    caplog.set_level(logging.DEBUG)
    client = client_for(FakeModel(RuntimeError("모델 응답 원문")))
    client.post("/api/briefing", json=REQUEST, headers=AUTH)
    client.post("/api/briefing", json=changed(REQUEST, path="x"), headers=AUTH)
    written = caplog.text + "".join(capfd.readouterr())
    for secret in (TOKEN, SOURCE["evidence"], "모델 응답 원문"):
        assert secret not in written


@pytest.mark.parametrize("value", ["[]", "{", '{"short":"2099-01-01T00:00:00+09:00"}', '{"%s":"2099-01-01"}' % TOKEN])
def test_bad_token_setting_stops_startup(monkeypatch, value):
    monkeypatch.setenv("IEOON_TOKENS", value)
    with pytest.raises(RuntimeError, match="IEOON_TOKENS"):
        create_app(generator=mock.generate_briefing, mode="mock")


def test_recent_activity_contract():
    step = {"sourceId": "app", "line": 2}
    app = {"id": "app", "kind": "app", "title": "브라우저", "evidence": "가격표\n예약 조건"}
    body = changed(REQUEST, sources=[*REQUEST["sources"], app], recent=[step])
    model = FakeModel(changed(RESULT, recentText="예약 조건을 보고 있었어요."))
    client = client_for(model)
    response = client.post("/api/briefing", json=body, headers=AUTH)
    assert response.json()["recentText"] == model.output["recentText"]
    assert model.contexts[0].recent[0].model_dump() == step
    for invalid in ([step] * 4, [changed(step, sourceId="missing")], [changed(step, line=3)]):
        assert client.post("/api/briefing", json=changed(body, recent=invalid), headers=AUTH).status_code == 422
    assert len(model.contexts) == 1
