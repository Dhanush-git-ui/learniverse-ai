"""AI tutor endpoints: chat, teacher/peer debate and concept genealogy."""
import asyncio
import logging
from typing import List, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from starlette.requests import Request

from config import settings
from modules.identity import decode_access_token, verify_api_key
from rate_limiter import limiter

logger = logging.getLogger("learniverse.backend")
router = APIRouter()

_ai_tutor_semaphore = None


def get_ai_tutor_semaphore():
    global _ai_tutor_semaphore
    if _ai_tutor_semaphore is None:
        limit = max(1, int(getattr(settings, "AI_TUTOR_SEMAPHORE_LIMIT", 40)))
        _ai_tutor_semaphore = asyncio.Semaphore(limit)
    return _ai_tutor_semaphore


def reset_ai_tutor_semaphore():
    """Create the semaphore inside the running event loop at startup."""
    global _ai_tutor_semaphore
    _ai_tutor_semaphore = None
    return get_ai_tutor_semaphore()

class ChatMessage(BaseModel):
    role: str = Field(max_length=20)
    content: str = Field(max_length=8000)

class ChatRequest(BaseModel):  
    message: str = Field(..., max_length=2000)
    topic: str = Field("General", max_length=160)
    category: str = Field("DSA", max_length=100)
    mode: Literal["socratic", "teacher", "peer"] = "teacher"
    history: List[ChatMessage] = Field(default_factory=list)

class SourceInfo(BaseModel):
    book: str
    chapter: str
    topic: str
    score: float = 0.0
    content_type: str = "general"

class ChatResponse(BaseModel):
    answer: str
    mode: Literal["socratic", "teacher", "peer"]
    teacher_answer: str
    peer_answer: str
    sources: List[SourceInfo]

@router.post("/api/chat", response_model=ChatResponse, dependencies=[Depends(verify_api_key)])
@limiter.limit("30/minute")
async def chat(request: Request, chat_req: ChatRequest):
    # Lazy imports keep the tutor provider off the application's startup path.
    from services.ai_tutor import client as tutor
    from services.ai_tutor.errors import TutorUnavailable

    sem = get_ai_tutor_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=2.0)
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=429,
            detail="AI tutor is temporarily busy. Please retry shortly.",
            headers={"Retry-After": "2"},
        )
    try:
        # Hand the payload over to our operational RAG orchestrator
        response_bundle = await tutor.chat(
            message=chat_req.message,
            topic=chat_req.topic,
            category=chat_req.category,
            history=chat_req.history[-12:],
            mode=chat_req.mode,
        )
        
        teacher_answer = str(response_bundle.get("teacher_answer", ""))
        peer_answer = str(response_bundle.get("peer_answer", ""))
        return ChatResponse(
            answer=str(response_bundle.get("answer", peer_answer if chat_req.mode == "peer" else teacher_answer)),
            mode=chat_req.mode,
            teacher_answer=teacher_answer,
            peer_answer=peer_answer,
            sources=[
                SourceInfo(
                    book=src.get("book", "Unknown"),
                    chapter=src.get("chapter", "Unknown"),
                    topic=src.get("topic", "Unknown"),
                    score=src.get("score", 0.0),
                    content_type=src.get("content_type", "general")
                )
                for src in response_bundle.get("sources", [])
            ]
        )
        
    except TutorUnavailable as e:
        raise HTTPException(status_code=503, detail="The tutor is temporarily unavailable. Please try again.") from e
    except Exception:
        logger.exception("Unexpected tutor endpoint error")
        # Shield internal traceback from being exposed
        raise HTTPException(
            status_code=500,
            detail="An internal server error occurred while processing your request. Please try again later."
        )
    finally:
        sem.release()

    
class DebateRequest(BaseModel):
    teacher_answer: str = Field(..., max_length=3000)
    peer_answer: str = Field(..., max_length=3000)
    query: str = Field(..., max_length=2000)
    topic: str = "General"

class DebateResponse(BaseModel):
    disagree_points: str
    canonical: str
    better_for_beginner: str
    reason: str

@router.post("/api/debate", response_model=DebateResponse, dependencies=[Depends(verify_api_key)])
@limiter.limit("15/minute")
async def debate(request: Request, debate_req: DebateRequest):
    sem = get_ai_tutor_semaphore()
    try:
        await asyncio.wait_for(sem.acquire(), timeout=2.0)
    except asyncio.TimeoutError:
        raise HTTPException(
            status_code=429,
            detail="AI tutor is temporarily busy. Please retry shortly.",
            headers={"Retry-After": "2"},
        )
    try:
        from services.ai_tutor import client as tutor
        result = await tutor.debate(
            debate_req.teacher_answer,
            debate_req.peer_answer,
            debate_req.query,
            debate_req.topic
        )
        from starlette.concurrency import run_in_threadpool
        from modules.analytics import record_request_activity
        await run_in_threadpool(record_request_activity, request, "tutor_debate", {
            "topic": debate_req.topic, "query": debate_req.query,
            "better_for_beginner": result.get("better_for_beginner", ""),
            "canonical": result.get("canonical", ""),
        })
        return DebateResponse(
            disagree_points=result.get("disagree_points", ""),
            canonical=result.get("canonical", ""),
            better_for_beginner=result.get("better_for_beginner", "teacher"),
            reason=result.get("reason", "")
        )
    except Exception as e:
        logger.error("[DEBATE] %s", type(e).__name__)
        raise HTTPException(status_code=500, detail="Disagreement analysis failed.")
    finally:
        sem.release()

class GenealogyRequest(BaseModel):
    topic: str = Field(..., max_length=200)
    expected: str = Field(..., max_length=2000)
    actual: str = Field(..., max_length=2000)
    student_id: str = "anonymous"

class GenealogyResponse(BaseModel):
    core_concept: str
    missing_prereq: str
    link: str
    micro_lesson: str

def _failure_owner(request: Request, principal: str, requested: str) -> str:
    """Whose weakness record a genealogy failure belongs to.

    A signed-in student or admin is always recorded under their own record key
    (the roll number for students), whatever student_id the page sent. Only a
    trusted service caller with the API key may name the student.
    """
    if principal == "service":
        return requested
    token = request.headers.get("authorization", "").partition(" ")[2].strip()
    try:
        payload = decode_access_token(token)
    except Exception:
        return principal
    record_key = str(payload.get("student_record_key") or "").strip().upper()
    return record_key or str(payload.get("sub") or principal)


@router.post("/api/genealogy", response_model=GenealogyResponse)
@limiter.limit("10/minute")
async def genealogy(request: Request, req: GenealogyRequest, principal: str = Depends(verify_api_key)):
    owner = _failure_owner(request, principal, req.student_id)
    try:
        from services.ai_tutor import client as tutor
        from modules.practice.prereq_dag import PREREQ_DAG
        from modules.practice.weakness import record_failure, get_weakest_concept
        result = await tutor.genealogy(req.topic, req.expected, req.actual)
        # Record failure
        concept = result.get("core_concept") or req.topic
        record_failure(owner, concept)
        # Try prereq graph fallback for missing_prereq
        prereq = result.get("missing_prereq", "")
        if not prereq and concept in PREREQ_DAG:
            prereq = PREREQ_DAG[concept][0] if PREREQ_DAG[concept] else ""
        # If still empty, use tracked weakest concept
        if not prereq:
            weakest = get_weakest_concept(owner)
            if weakest:
                prereq = weakest
        result["missing_prereq"] = prereq or concept
        from starlette.concurrency import run_in_threadpool
        from modules.analytics import record_request_activity
        await run_in_threadpool(record_request_activity, request, "wrong_answer_genealogy", {
            "topic": req.topic, "expected": req.expected, "actual": req.actual,
            "core_concept": concept, "missing_prereq": result["missing_prereq"],
        })
        return GenealogyResponse(
            core_concept=result.get("core_concept", req.topic),
            missing_prereq=result.get("missing_prereq", ""),
            link=result.get("link", f"Your answer missed the connection to '{prereq or concept}'. Review that concept before retrying."),
            micro_lesson=result.get("micro_lesson", "Review the prerequisite concept and try a simpler version of this problem.")
        )
    except Exception as e:
        logger.error("[GENEALOGY] %s", e)
        raise HTTPException(status_code=500, detail="Genealogy analysis failed.")
