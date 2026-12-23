from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


Identifier = Annotated[str, StringConstraints(min_length=1, max_length=128, strip_whitespace=True)]
Text = Annotated[str, StringConstraints(min_length=1, max_length=500, strip_whitespace=True)]
Evidence = Annotated[str, StringConstraints(max_length=500)]


class ContractModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Source(ContractModel):
    id: Identifier
    kind: Literal["file", "web", "app", "doc"]
    title: Text
    evidence: Evidence


class Task(ContractModel):
    key: Identifier
    action: Text
    status: Literal["open", "done", "dismissed"]
    evidenceHash: Identifier
    userEdited: bool


class Answer(ContractModel):
    questionId: Identifier
    sourceId: Identifier


class RecentStep(ContractModel):
    sourceId: Identifier
    line: int = Field(ge=1, le=500)


class BriefingContext(ContractModel):
    recent: list[RecentStep] = Field(default_factory=list, max_length=3)
    title: Text
    sources: list[Source] = Field(min_length=1, max_length=20)
    tasks: list[Task]
    answers: list[Answer]

    @model_validator(mode="after")
    def validate_references(self):
        source_ids = {source.id for source in self.sources}
        sources = {source.id: source for source in self.sources}
        for step in self.recent:
            source = sources.get(step.sourceId)
            if not source or source.kind not in ("app", "doc"):
                raise ValueError("Unknown recent activity")
            lines = source.evidence.split("\n")
            if step.line > len(lines) or not lines[step.line - 1].strip() or (source.kind == "doc" and step.line != 1):
                raise ValueError("Unknown activity line")
        if len(source_ids) != len(self.sources):
            raise ValueError("Duplicate source ID")
        if len({task.key for task in self.tasks}) != len(self.tasks):
            raise ValueError("Duplicate task key")
        if len({answer.questionId for answer in self.answers}) != len(self.answers):
            raise ValueError("Duplicate question answer")
        if any(answer.sourceId not in source_ids for answer in self.answers):
            raise ValueError("Answer refers to an unknown source")
        return self


class BriefingRequest(BriefingContext):
    workId: Identifier
    revision: int = Field(ge=0)
    tasksRevision: int = Field(ge=0)


class GroundedText(ContractModel):
    sourceIds: list[Identifier] = Field(min_length=1, max_length=20)


class Summary(GroundedText):
    text: Text


class Suggestion(GroundedText):
    key: Identifier
    evidenceHash: Identifier
    action: Text
    reason: Text


class Option(ContractModel):
    sourceId: Identifier
    label: Text


class Question(ContractModel):
    id: Identifier
    text: Text
    options: list[Option] = Field(min_length=1, max_length=20)


class BriefingResult(ContractModel):
    recentText: Annotated[str, StringConstraints(min_length=1, max_length=80, strip_whitespace=True)] | None = None
    summary: list[Summary] = Field(min_length=1, max_length=3)
    suggestions: list[Suggestion] = Field(max_length=3)
    question: Question | None


class BriefingResponse(BriefingResult):
    workId: Identifier
    revision: int
    tasksRevision: int


class Activity(ContractModel):
    """같은 앱에서 같은 제목의 창을 쓴 기록. 경로와 주소는 받지 않는다."""

    id: Identifier
    app: Text
    title: Text
    minutes: int = Field(ge=0)


class KnownWork(ContractModel):
    id: Identifier
    title: Text


class GroupRequest(ContractModel):
    # 오래된 기록부터 최근 기록 순서다.
    activities: list[Activity] = Field(min_length=1, max_length=60)
    works: list[KnownWork] = Field(max_length=50)

    @model_validator(mode="after")
    def validate_ids(self):
        for items in (self.activities, self.works):
            if len({item.id for item in items}) != len(items):
                raise ValueError("Duplicate ID")
        return self


# 앱의 desktop/shared/archive.ts와 같은 목록이다.
Category = Literal["학업", "업무", "여행", "쇼핑", "생활", "기타"]


class ActivityGroup(ContractModel):
    workId: Identifier | None
    title: Text
    activityIds: list[Identifier] = Field(min_length=1, max_length=60)
    category: Category | None = None


class GroupResult(ContractModel):
    works: list[ActivityGroup]


class InvalidModelOutput(Exception):
    pass


class ProviderUnavailable(Exception):
    pass
