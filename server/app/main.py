import asyncio
import json
import os
import re
from collections.abc import Awaitable, Callable
from importlib import import_module
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Request, Response
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ValidationError
from starlette.requests import ClientDisconnect

from . import mock
from .auth import AccessControl
from .schemas import (
    BriefingContext,
    BriefingRequest,
    BriefingResponse,
    BriefingResult,
    CategoryRequest,
    CategoryResult,
    GroupRequest,
    GroupResult,
    InvalidModelOutput,
    ProviderUnavailable,
)


MAX_BODY_BYTES = 64 * 1024
BEARER_AUTH = HTTPBearer(auto_error=False)
Mode = Literal["mock", "live"]
Generator = Callable[[BriefingContext], Awaitable[BriefingResult | dict]]
Grouper = Callable[[GroupRequest], Awaitable[GroupResult]]
Categorizer = Callable[[CategoryRequest], Awaitable[CategoryResult]]

ERRORS = {
    401: ("UNAUTHORIZED", "인증을 갱신해 주세요."),
    422: ("INVALID_INPUT", "자료를 다시 선택해 주세요."),
    429: ("RATE_LIMITED", "잠시 기다린 뒤 다시 시도해 주세요."),
    502: ("INVALID_MODEL_OUTPUT", "다시 분석해 주세요."),
    503: ("AI_UNAVAILABLE", "AI를 사용할 수 없어요. 잠시 후 다시 시도해 주세요."),
    504: ("TIMEOUT", "분석 시간이 초과됐어요. 나중에 다시 시도해 주세요."),
}

# Reject recognizable locations and credentials before calling the generator.
PRIVATE_TEXT = re.compile(
    r"\b[a-z][a-z\d+.-]*://|\b(?:www\.|mailto:)|\b[a-z]:[\\/]|\\\\"
    r"""|(?:^|[\s="'([{,:;‘“「])/[\w./~@+-]"""
    r"|\bBearer\s+[^\s,;]+|-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----"
    r"|\b(?:sk-[\w-]{16,}|gh[pousr]_[\w]{16,}|github_pat_[\w]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b"
    r"|\beyJ[\w-]+\.[\w-]+\.[\w-]+\b"
    r"""|(?:\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|secret|password|passwd)|비밀번호|인증\s*토큰)["']?\s*[:=]\s*\S""",
    re.IGNORECASE,
)


def error(status: int, headers: dict[str, str] | None = None) -> JSONResponse:
    code, message = ERRORS[status]
    return JSONResponse({"error": {"code": code, "message": message}}, status, headers)


def unique_json_object(pairs: list[tuple[str, object]]) -> dict:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON field")
    return result


def contains_private_text(value, tokens: dict) -> bool:
    if isinstance(value, str):
        return bool(PRIVATE_TEXT.search(value)) or any(token in value for token in tokens)
    if isinstance(value, list):
        return any(contains_private_text(item, tokens) for item in value)
    if isinstance(value, dict):
        return any(contains_private_text(item, tokens) for item in value.values())
    return False


async def read_request(request: Request, model: type[BaseModel] = BriefingRequest):
    content_type = request.headers.get("content-type", "").partition(";")[0].strip().lower()
    if content_type != "application/json":
        raise ValueError("Expected application/json")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY_BYTES:
            raise ValueError("Payload limit exceeded")
        body.extend(chunk)
    payload = json.loads(body.decode("utf-8"), object_pairs_hook=unique_json_object)
    return model.model_validate(payload)


def checked_result(raw: BriefingResult | dict, context: BriefingContext) -> BriefingResult:
    if isinstance(raw, BriefingResult):
        raw = raw.model_dump(mode="python", warnings=False)
    result = BriefingResult.model_validate(raw)
    sources = {source.id for source in context.sources}
    for entry in [*result.summary, *result.suggestions]:
        if len(set(entry.sourceIds)) != len(entry.sourceIds) or not sources.issuperset(entry.sourceIds):
            raise InvalidModelOutput

    if len({suggestion.key for suggestion in result.suggestions}) != len(result.suggestions):
        raise InvalidModelOutput
    if result.question:
        option_ids = {option.sourceId for option in result.question.options}
        if (
            result.suggestions
            or len(option_ids) != len(result.question.options)
            or not sources.issuperset(option_ids)
            or any(answer.questionId == result.question.id for answer in context.answers)
        ):
            raise InvalidModelOutput

    tasks = {task.key: task for task in context.tasks}
    suggestions = []
    for suggestion in result.suggestions:
        previous = tasks.get(suggestion.key)
        if previous:
            if previous.evidenceHash == suggestion.evidenceHash and previous.status != "open":
                continue
            if previous.userEdited:
                suggestion = suggestion.model_copy(update={"action": previous.action})
        suggestions.append(suggestion)
    return result.model_copy(update={"suggestions": suggestions})


def checked_groups(result: GroupResult, request: GroupRequest) -> GroupResult:
    result = GroupResult.model_validate(result.model_dump())
    used = [activity for work in result.works for activity in work.activityIds]
    known = [work.workId for work in result.works if work.workId is not None]
    if (
        len(set(used)) != len(used)
        or not {activity.id for activity in request.activities}.issuperset(used)
        or len(set(known)) != len(known)
        or not {work.id for work in request.works}.issuperset(known)
        or any(
            sorted(activity for topic in work.topics for activity in topic.activityIds) != sorted(work.activityIds)
            for work in result.works if work.topics
        )
    ):
        raise InvalidModelOutput
    return result


def create_app(
    *,
    access: AccessControl | None = None,
    generator: Generator | None = None,
    grouper: Grouper | None = None,
    categorizer: Categorizer | None = None,
    mode: Mode | None = None,
    analysis_timeout: float = 20.0,
) -> FastAPI:
    mode = mode or os.environ.get("IEOON_BRIEFING_MODE", "mock")
    if mode not in {"mock", "live"}:
        raise RuntimeError("IEOON_BRIEFING_MODE must be mock or live")
    access = access or AccessControl.from_env()
    if generator is None:
        if mode == "live":
            generator = import_module("server.ai.briefing").generate_briefing
        else:
            generator = mock.generate_briefing

    if grouper is None:
        grouper = import_module("server.ai.grouping").group_activities if mode == "live" else mock.group_activities

    if categorizer is None:
        categorizer = import_module("server.ai.grouping").categorize_works if mode == "live" else mock.categorize_works

    app = FastAPI(title="이어온 브리핑 API", version="4", redoc_url=None)

    @app.get("/health")
    async def health():
        return {"status": "ok"}

    @app.post(
        "/api/briefing",
        response_model=BriefingResponse,
        response_model_exclude_unset=True,
        responses={
            200: {"headers": {"X-Briefing-Mode": {"schema": {"enum": ["mock", "live"], "type": "string"}}}},
            **{status: {"description": code} for status, (code, _) in ERRORS.items()},
        },
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {"application/json": {"schema": {"$ref": "#/components/schemas/BriefingRequest"}}},
            }
        },
    )
    async def briefing(
        request: Request,
        response: Response,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER_AUTH)],
    ):
        token = access.authenticate(credentials.credentials) if credentials else None
        if token is None:
            return error(401, {"WWW-Authenticate": "Bearer"})
        retry_after = access.retry_after(token)
        if retry_after is not None:
            return error(429, {"Retry-After": str(retry_after)})

        try:
            body = await read_request(request)
            if contains_private_text(body.model_dump(), access.expirations):
                return error(422)
        except (ValueError, RecursionError, ClientDisconnect):
            return error(422)

        context = BriefingContext(title=body.title, sources=body.sources, tasks=body.tasks, answers=body.answers, recent=body.recent)
        try:
            async with asyncio.timeout(analysis_timeout):
                raw = await generator(context)
                result = checked_result(raw, context)
        except TimeoutError:
            return error(504)
        except (ValidationError, InvalidModelOutput):
            return error(502)
        except ProviderUnavailable:
            return error(503)
        except Exception:
            # Exception messages from an integration can include request or provider data.
            return error(503)

        response.headers["X-Briefing-Mode"] = mode
        response.headers["Cache-Control"] = "no-store"
        return BriefingResponse(
            **result.model_dump(exclude=set() if context.recent and result.recentText else {"recentText"}),
            workId=body.workId,
            revision=body.revision,
            tasksRevision=body.tasksRevision,
        )

    async def respond(request, response, credentials, model, run):
        token = access.authenticate(credentials.credentials) if credentials else None
        if token is None:
            return error(401, {"WWW-Authenticate": "Bearer"})
        retry_after = access.retry_after(token)
        if retry_after is not None:
            return error(429, {"Retry-After": str(retry_after)})
        try:
            body = await read_request(request, model)
            if contains_private_text(body.model_dump(), access.expirations):
                return error(422)
        except (ValueError, RecursionError, ClientDisconnect):
            return error(422)
        try:
            async with asyncio.timeout(analysis_timeout):
                result = await run(body)
        except TimeoutError:
            return error(504)
        except (ValidationError, InvalidModelOutput):
            return error(502)
        except Exception:
            return error(503)
        response.headers["X-Briefing-Mode"] = mode
        response.headers["Cache-Control"] = "no-store"
        return result

    @app.post("/api/activity-groups", response_model=GroupResult)
    async def activity_groups(
        request: Request,
        response: Response,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER_AUTH)],
    ):
        async def run(body: GroupRequest):
            return checked_groups(await grouper(body), body)

        return await respond(request, response, credentials, GroupRequest, run)

    @app.post("/api/categories", response_model=CategoryResult)
    async def categories(
        request: Request,
        response: Response,
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(BEARER_AUTH)],
    ):
        return await respond(request, response, credentials, CategoryRequest, categorizer)

    default_openapi = app.openapi

    def openapi():
        document = default_openapi()
        schemas = document["components"]["schemas"]
        if "BriefingRequest" not in schemas:
            request_schema = BriefingRequest.model_json_schema(ref_template="#/components/schemas/{model}")
            schemas.update(request_schema.pop("$defs", {}))
            schemas["BriefingRequest"] = request_schema
        return document

    app.openapi = openapi
    return app
