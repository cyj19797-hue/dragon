from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


Identifier = Annotated[str, StringConstraints(min_length=1, max_length=128, strip_whitespace=True)]
Text = Annotated[str, StringConstraints(min_length=1, max_length=500, strip_whitespace=True)]
Evidence = Annotated[str, StringConstraints(max_length=500)]


class ContractModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Source(ContractModel):
    id: Identifier
    kind: Literal["file", "web"]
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


class BriefingContext(ContractModel):
    title: Text
    sources: list[Source] = Field(min_length=1, max_length=20)
    tasks: list[Task]
    answers: list[Answer]

    @model_validator(mode="after")
    def validate_references(self):
        source_ids = {source.id for source in self.sources}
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
    summary: list[Summary] = Field(min_length=1, max_length=3)
    suggestions: list[Suggestion] = Field(max_length=3)
    question: Question | None


class BriefingResponse(BriefingResult):
    workId: Identifier
    revision: int
    tasksRevision: int


class InvalidModelOutput(Exception):
    pass


class ProviderUnavailable(Exception):
    pass
