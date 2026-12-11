"""AI tutor service: chat, debate, genealogy, topic material and code reviews.

Start it from the backend folder:
    uvicorn services.ai_tutor.app:app --port 8200

It accepts calls only with AI_TUTOR_SERVICE_TOKEN, keeps no student data and has
no database access. The LLM keys (OPENROUTER_API_KEY, GEMINI_API_KEY) and the
vector index (backend/chroma_db) are configured on this service.
"""
import logging
from typing import List, Literal

from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel, Field

from services.ai_tutor import interviewer, tutor
from services.ai_tutor.errors import TutorUnavailable
from services.service_auth import service_token_dependency

logger = logging.getLogger("learniverse.ai_tutor.service")
require_token = service_token_dependency("AI_TUTOR_SERVICE_TOKEN")

app = FastAPI(title="Learniverse AI tutor", docs_url=None, redoc_url=None, openapi_url=None)


class Message(BaseModel):
    role: str = Field(max_length=20)
    content: str = Field(max_length=8000)


class ChatRequest(BaseModel):
    message: str = Field(max_length=2000)
    topic: str = Field("General", max_length=160)
    category: str = Field("DSA", max_length=100)
    mode: Literal["socratic", "teacher", "peer"] = "teacher"
    history: List[Message] = Field(default_factory=list, max_length=12)


class DebateRequest(BaseModel):
    teacher_answer: str = Field(max_length=3000)
    peer_answer: str = Field(max_length=3000)
    query: str = Field(max_length=2000)
    topic: str = Field("General", max_length=200)


class GenealogyRequest(BaseModel):
    topic: str = Field(max_length=200)
    expected: str = Field(max_length=2000)
    actual: str = Field(max_length=2000)


class TopicRequest(BaseModel):
    topic: str = Field(max_length=160)


class ReviewRequest(BaseModel):
    problem_id: str = Field(max_length=200)
    code: str = Field(max_length=80_000)
    language: str = Field(max_length=20)
    passed: int = Field(ge=0)
    total: int = Field(ge=0)


async def _answer(coro):
    try:
        return {"result": await coro}
    except TutorUnavailable as exc:
        raise HTTPException(status_code=503, detail="The tutor is temporarily unavailable.") from exc
    except Exception as exc:
        logger.error("Tutor request failed (%s)", type(exc).__name__)
        raise HTTPException(status_code=500, detail="The tutor could not answer.") from exc


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/v1/ready", dependencies=[Depends(require_token)])
def ready():
    return tutor.readiness()


@app.post("/v1/chat", dependencies=[Depends(require_token)])
async def chat(req: ChatRequest):
    history = [m.model_dump() for m in req.history]
    return await _answer(tutor.chat(req.message, req.topic, req.category, history, req.mode))


@app.post("/v1/debate", dependencies=[Depends(require_token)])
async def debate(req: DebateRequest):
    return await _answer(tutor.debate(req.teacher_answer, req.peer_answer, req.query, req.topic))


@app.post("/v1/genealogy", dependencies=[Depends(require_token)])
async def genealogy(req: GenealogyRequest):
    return await _answer(tutor.genealogy(req.topic, req.expected, req.actual))


@app.post("/v1/topic/{kind}", dependencies=[Depends(require_token)])
async def topic_material(kind: Literal["overview", "mcqs", "coding"], req: TopicRequest):
    generate = {"overview": tutor.topic_overview, "mcqs": tutor.topic_mcqs, "coding": tutor.topic_coding}[kind]
    return await _answer(generate(req.topic))


@app.post("/v1/code-review", dependencies=[Depends(require_token)])
async def code_review(req: ReviewRequest):
    return await _answer(tutor.code_review(req.problem_id, req.code, req.language, req.passed, req.total))


class InterviewRequest(BaseModel):
    config: dict
    transcript: List[dict] = Field(default_factory=list, max_length=120)


@app.post("/v1/interview/turn", dependencies=[Depends(require_token)])
async def interview_turn(req: InterviewRequest):
    return await _answer(interviewer.next_turn(req.config, req.transcript))


@app.post("/v1/interview/report", dependencies=[Depends(require_token)])
async def interview_report(req: InterviewRequest):
    return await _answer(interviewer.final_report(req.config, req.transcript))
