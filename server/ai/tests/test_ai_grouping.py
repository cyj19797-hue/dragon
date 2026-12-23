import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from server.ai import grouping
from server.app.auth import AccessControl
from server.app.main import create_app
from server.app.schemas import ActivityGroup, GroupRequest, GroupResult

TOKEN = "t" * 32
BODY = {
    "activities": [
        {"id": "a", "app": "Chrome", "title": "부산 숙소", "minutes": 5},
        {"id": "b", "app": "메모", "title": "발표 대본", "minutes": 3},
    ],
    "works": [{"id": "w", "title": "부산 여행"}],
}


def group(monkeypatch, works):
    async def fake(system, text, schema):
        assert "A1 | Chrome | 부산 숙소 | 5분" in text and "W1 | 부산 여행" in text
        return {"works": works}

    monkeypatch.setattr(grouping, "call_model", fake)
    return asyncio.run(grouping.group_activities(GroupRequest.model_validate(BODY))).works


def item(activities, existing=None, title="제목"):
    return {"existing": existing, "title": title, "topics": [{"name": "주제", "activities": activities}]}


def test_maps_numbers_to_ids_and_keeps_known_titles(monkeypatch):
    works = group(monkeypatch, [item(["A1", "A9"], " W1 "), item(["A1", "A2"], "W9", "발표 준비")])
    assert [(w.workId, w.title, w.activityIds) for w in works] == [
        ("w", "부산 여행", ["a"]), (None, "발표 준비", ["b"]),
    ]


def test_merges_repeated_work_and_drops_empty_groups(monkeypatch):
    works = group(monkeypatch, [item(["A1"], "W1"), item(["A7"]), item(["A2"], "W1")])
    assert [(w.workId, w.activityIds) for w in works] == [("w", ["a", "b"])]


def test_splits_one_work_into_topics(monkeypatch):
    first = {**item([], "W1"), "topics": [{"name": "숙소", "activities": ["A1"]}, {"name": "빈 주제", "activities": ["A1", "A9"]}]}
    second = {**item([], "W1"), "topics": [{"name": "교통", "activities": ["A2"]}]}
    [work] = group(monkeypatch, [first, second])
    assert [(t.name, t.activityIds) for t in work.topics] == [("숙소", ["a"]), ("교통", ["b"])]
    assert work.activityIds == ["a", "b"]


def test_known_topics_and_archive_reach_the_model(monkeypatch):
    async def model(system, text, schema):
        assert "W1 | 운영체제 공부 | 주제: 스케줄링, 동시성 | 보관함" in text
        return {"works": [item(["A1"])]}

    monkeypatch.setattr(grouping, "call_model", model)
    known = [{"id": "w", "title": "운영체제 공부", "topics": ["스케줄링", "동시성"], "archived": True}]
    response = client(grouping.group_activities).post("/api/activity-groups", json={**BODY, "works": known})
    assert response.json()["works"][0]["topics"] == [{"name": "주제", "activityIds": ["a"]}]


def test_keeps_known_categories_only(monkeypatch):
    works = group(monkeypatch, [{**item(["A1"]), "category": "여행"}, {**item(["A2"]), "category": "이상함"}])
    assert [w.category for w in works] == ["여행", None]


def client(grouper=None):
    access = AccessControl({TOKEN: datetime.now(UTC) + timedelta(hours=1)})
    return TestClient(create_app(access=access, grouper=grouper, mode="mock"), headers={"Authorization": f"Bearer {TOKEN}"})


def test_all_distinct_works_survive_grouping_and_http(monkeypatch):
    activities = [{"id": str(i), "app": "Chrome", "title": f"자료 {i}", "minutes": 20} for i in range(5)]

    async def model(system, text, schema):
        assert "최대 3개" not in system
        return {"works": [item([f"A{i + 1}"], title=f"작업 {i}") for i in reversed(range(5))]}

    monkeypatch.setattr(grouping, "call_model", model)
    response = client(grouping.group_activities).post("/api/activity-groups", json={"activities": activities, "works": []})
    assert response.status_code == 200
    assert [w["activityIds"] for w in response.json()["works"]] == [["4"], ["3"], ["2"], ["1"], ["0"]]


def test_endpoint_in_mock_mode():
    response = client().post("/api/activity-groups", json=BODY)
    assert response.status_code == 200 and response.headers["X-Briefing-Mode"] == "mock"
    assert response.json()["works"][0]["activityIds"] == ["a", "b"]


@pytest.mark.parametrize("change", [
    {"activities": []},
    {"activities": BODY["activities"] * 2},
    {"path": "x"},
    {"activities": [{"id": "a", "app": "Chrome", "title": "https://example.org/a", "minutes": 1}]},
])
def test_endpoint_rejects_bad_input_without_calling_the_model(change):
    async def never(_):
        raise AssertionError

    assert client(never).post("/api/activity-groups", json={**BODY, **change}).status_code == 422


@pytest.mark.parametrize("bad", [("x", None), ("a", "unknown")])
def test_endpoint_rejects_unknown_ids(bad):
    async def grouper(_):
        return GroupResult(works=[ActivityGroup(workId=bad[1], title="제목", activityIds=[bad[0]])])

    assert client(grouper).post("/api/activity-groups", json=BODY).status_code == 502


def test_endpoint_needs_a_token():
    assert client().post("/api/activity-groups", json=BODY, headers={"Authorization": "Bearer no"}).status_code == 401


def test_topic_excerpt_is_optional_and_reaches_the_model(monkeypatch):
    seen = []

    async def model(system, text, schema):
        seen.append((system, text))
        return {"works": [item(["A1"]), item(["A2"])]}

    monkeypatch.setattr(grouping, "call_model", model)
    lectures = [{"id": i, "app": "미리보기", "title": "Lect1.pdf", "minutes": 5} for i in ("a", "b")]
    lectures[0]["topicExcerpt"] = "운영체제\n프로세스"
    api = client(grouping.group_activities)
    assert api.post("/api/activity-groups", json=BODY).status_code == 200
    assert api.post("/api/activity-groups", json={"activities": lectures, "works": []}).status_code == 200
    assert seen[0][0] == grouping.SYSTEM and "내용:" not in seen[0][1]
    assert seen[1][0] == grouping.SYSTEM + grouping.TOPIC_RULE
    assert "A1 | 미리보기 | Lect1.pdf | 5분 | 내용: 운영체제 프로세스\nA2 | 미리보기 | Lect1.pdf | 5분\n" in seen[1][1]
    for bad in ("", "가" * 151, "https://example.org/a", "/Users/me/a.pdf"):
        lectures[0]["topicExcerpt"] = bad
        assert api.post("/api/activity-groups", json={"activities": lectures, "works": []}).status_code == 422
    assert len(seen) == 2


def test_categorizes_works_and_drops_unknown_items(monkeypatch):
    seen = {}

    async def fake(system, text, schema):
        seen["text"] = text
        return {"works": [
            {"id": "W1", "category": "학업"}, {"id": "W1", "category": "쇼핑"},
            {"id": "W9", "category": "여행"}, {"id": "W2", "category": "이상함"},
        ]}

    monkeypatch.setattr(grouping, "call_model", fake)
    api = TestClient(
        create_app(access=AccessControl({TOKEN: datetime.now(UTC) + timedelta(hours=1)}),
                   categorizer=grouping.categorize_works, mode="mock"),
        headers={"Authorization": f"Bearer {TOKEN}"},
    )
    works = [{"id": "a", "title": "운영체제\n공부", "summary": "스케줄링을 봤어요."}, {"id": "b", "title": "모름"}]
    response = api.post("/api/categories", json={"works": works})
    assert response.status_code == 200
    assert response.json() == {"works": [{"id": "a", "category": "학업"}]}
    assert seen["text"] == "W1 | 운영체제 공부 | 요약: 스케줄링을 봤어요.\nW2 | 모름"
    assert api.post("/api/categories", json={"works": [works[0], works[0]]}).status_code == 422
    assert api.post("/api/categories", json={"works": works}, headers={"Authorization": "Bearer x"}).status_code == 401
