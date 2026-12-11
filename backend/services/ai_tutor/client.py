"""How the core API reaches the AI tutor.

With AI_TUTOR_URL empty (the default) the tutor runs in this process, as before.
With AI_TUTOR_URL set, calls go to the tutor service with AI_TUTOR_SERVICE_TOKEN
and a timeout. If the service is down the calls raise TutorUnavailable, which the
tutor endpoints turn into an error message; sign-in, practice and exams do not
depend on the tutor. Unset AI_TUTOR_URL to roll back.
"""
import logging

import httpx
import requests

from config import settings
from services.ai_tutor.errors import TutorUnavailable
from services.service_auth import SERVICE_TOKEN_HEADER

logger = logging.getLogger("learniverse.ai_tutor.client")

__all__ = ["TutorUnavailable", "chat", "debate", "genealogy", "topic_material", "code_review", "readiness", "is_remote",
           "interview_turn", "interview_report"]


def remote_url() -> str:
    return (settings.AI_TUTOR_URL or "").rstrip("/")


def is_remote() -> bool:
    return bool(remote_url())


def _headers() -> dict[str, str]:
    return {SERVICE_TOKEN_HEADER: settings.AI_TUTOR_SERVICE_TOKEN}


async def _post(path: str, payload: dict):
    try:
        async with httpx.AsyncClient(timeout=settings.AI_TUTOR_TIMEOUT_SECONDS) as http:
            resp = await http.post(f"{remote_url()}{path}", json=payload, headers=_headers())
    except httpx.HTTPError as exc:
        logger.warning("AI tutor service unreachable (%s)", type(exc).__name__)
        raise TutorUnavailable from exc
    if resp.status_code != 200:
        logger.warning("AI tutor service returned HTTP %s for %s", resp.status_code, path)
        raise TutorUnavailable
    try:
        return resp.json()["result"]
    except (ValueError, KeyError) as exc:
        raise TutorUnavailable from exc


async def chat(message: str, topic: str, category: str, history: list, mode: str) -> dict:
    history = [m if isinstance(m, dict) else {"role": m.role, "content": m.content} for m in history or []]
    if not is_remote():
        from services.ai_tutor import tutor
        return await tutor.chat(message, topic, category, history, mode)
    return await _post("/v1/chat", {"message": message, "topic": topic, "category": category,
                                    "history": history, "mode": mode})


async def debate(teacher_answer: str, peer_answer: str, query: str, topic: str) -> dict:
    if not is_remote():
        from services.ai_tutor import tutor
        return await tutor.debate(teacher_answer, peer_answer, query, topic)
    return await _post("/v1/debate", {"teacher_answer": teacher_answer, "peer_answer": peer_answer,
                                      "query": query, "topic": topic})


async def genealogy(topic: str, expected: str, actual: str) -> dict:
    if not is_remote():
        from services.ai_tutor import tutor
        return await tutor.genealogy(topic, expected, actual)
    return await _post("/v1/genealogy", {"topic": topic, "expected": expected, "actual": actual})


async def topic_material(kind: str, topic: str):
    """kind is overview (markdown text), mcqs (list) or coding (list)."""
    if not is_remote():
        from services.ai_tutor import tutor
        return await {"overview": tutor.topic_overview, "mcqs": tutor.topic_mcqs,
                      "coding": tutor.topic_coding}[kind](topic)
    return await _post(f"/v1/topic/{kind}", {"topic": topic})


async def code_review(problem_id: str, code: str, language: str, passed: int, total: int) -> str:
    if not is_remote():
        from services.ai_tutor import tutor
        return await tutor.code_review(problem_id, code, language, passed, total)
    return await _post("/v1/code-review", {"problem_id": problem_id, "code": code, "language": language,
                                           "passed": passed, "total": total})


def readiness() -> dict:
    """Status of the vector index, LLM and embeddings, for /health and readiness probes."""
    if not is_remote():
        from services.ai_tutor import tutor
        return tutor.readiness()
    try:
        resp = requests.get(f"{remote_url()}/v1/ready", headers=_headers(), timeout=3)
        if resp.status_code == 200:
            return resp.json()
    except (requests.RequestException, ValueError):
        pass
    return {"chromadb": "not_configured", "llm": "unconfigured", "embeddings": "unconfigured"}


async def interview_turn(config: dict, transcript: list) -> dict:
    """The AI interviewer's next message."""
    if not is_remote():
        from services.ai_tutor import interviewer
        return await interviewer.next_turn(config, transcript)
    from services.ai_tutor import interviewer
    return interviewer.clean_turn(await _post("/v1/interview/turn", {"config": config, "transcript": transcript}))


async def interview_report(config: dict, transcript: list) -> dict:
    """The feedback report for a finished interview."""
    if not is_remote():
        from services.ai_tutor import interviewer
        return await interviewer.final_report(config, transcript)
    from services.ai_tutor import interviewer
    return interviewer.clean_report(await _post("/v1/interview/report", {"config": config, "transcript": transcript}))
