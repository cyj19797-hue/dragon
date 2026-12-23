from .schemas import (
    ActivityGroup,
    BriefingContext,
    BriefingResult,
    CategoryRequest,
    CategoryResult,
    GroupRequest,
    GroupResult,
    Option,
    Question,
    Suggestion,
    Summary,
)


async def group_activities(request: GroupRequest) -> GroupResult:
    return GroupResult(works=[ActivityGroup(
        workId=None, title="최근에 하던 일", activityIds=[activity.id for activity in request.activities],
    )])


async def generate_briefing(context: BriefingContext) -> BriefingResult:
    sources = {source.id: source for source in context.sources}
    csv = sources.get("s1")
    web = sources.get("s2")
    if (
        context.title == "부산 여행 준비"
        and csv and csv.kind == "file"
        and web and web.kind == "web"
        and " ".join(csv.evidence.split()) == "A와 B의 가격과 거리 입력 완료. B 취소 기한은 빈칸."
        and " ".join(web.evidence.split()) == "무료 취소 기한은 객실별로 확인하세요."
    ):
        return BriefingResult(
            summary=[Summary(
                text="두 곳의 가격과 거리를 채웠고 B의 취소 기한이 비어 있어요.",
                sourceIds=[csv.id],
            )],
            suggestions=[Suggestion(
                key="s1:B:cancel",
                evidenceHash="sample-v1",
                action="B 숙소 무료 취소 기한을 비교표에 적기",
                reason="두 숙소의 취소 조건을 비교하려면 필요해요.",
                sourceIds=[web.id, csv.id],
            )],
            question=None,
        )

    selected = next((sources[a.sourceId] for a in context.answers if a.questionId == "q1"), None)
    question = None
    if selected is None and len(sources) > 1:
        question = Question(
            id="q1",
            text="어느 자료에서 이어갈까요?",
            options=[Option(sourceId=source.id, label=source.title) for source in context.sources],
        )
    relevant = [selected] if selected else context.sources[:3]
    return BriefingResult(
        summary=[Summary(text="등록된 자료예요.", sourceIds=[source.id]) for source in relevant],
        suggestions=[],
        question=question,
    )


async def categorize_works(request: CategoryRequest) -> CategoryResult:
    """고정 응답으로는 분류를 정할 수 없어 비워 둔다."""
    return CategoryResult(works=[])
