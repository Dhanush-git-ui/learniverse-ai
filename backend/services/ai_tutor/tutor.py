"""What the AI tutor does: answer, compare answers, trace a wrong answer, write topic material.

These functions hold no student data and touch no database. The core API calls
them through services/ai_tutor/client.py, in this process or on the tutor service.
"""
import json
import logging

from config import settings

logger = logging.getLogger("learniverse.ai_tutor")


def _parse_json_reply(response) -> object:
    raw_text = (response if isinstance(response, str) else getattr(response, "text", str(response))).strip()
    if raw_text.startswith("```"):
        raw_text = raw_text.split("```")[1]
        if raw_text.startswith("json"):
            raw_text = raw_text[4:]
    return json.loads(raw_text.strip())


async def _generate(prompt: str):
    from services.ai_tutor.rag import generator

    return await generator.get_model().generate_content(prompt)


async def chat(message: str, topic: str, category: str, history: list, mode: str) -> dict:
    """Grounded tutor answer. Raises rag_pipeline.TutorUnavailable when the provider cannot answer."""
    from services.ai_tutor.rag import rag_pipeline

    return await rag_pipeline.run_rag_pipeline(
        query=message, topic=topic, category=category, history=history, mode=mode,
    )


async def debate(teacher_answer: str, peer_answer: str, query: str, topic: str) -> dict:
    from services.ai_tutor.rag import generator

    return await generator.generate_disagreement(teacher_answer, peer_answer, query, topic)


async def genealogy(topic: str, expected: str, actual: str) -> dict:
    from services.ai_tutor.rag import generator

    return await generator.generate_genealogy(topic, expected, actual)


async def topic_overview(topic: str) -> str:
    from services.ai_tutor.rag.dsa_prompts import OVERVIEW_PROMPT

    response = await _generate(OVERVIEW_PROMPT.format(topic=topic))
    return response if isinstance(response, str) else str(response)


async def topic_mcqs(topic: str):
    from services.ai_tutor.rag.dsa_prompts import MCQ_PROMPT

    return _parse_json_reply(await _generate(MCQ_PROMPT.format(topic=topic)))


async def topic_coding(topic: str):
    from services.ai_tutor.rag.dsa_prompts import CODING_PROMPT

    return _parse_json_reply(await _generate(CODING_PROMPT.format(topic=topic)))


async def code_review(problem_id: str, code: str, language: str, passed: int, total: int) -> str:
    prompt = f"""
You are an expert technical interviewer. Review the following student code submission for accuracy, code quality, and efficiency.
Provide a constructive 2-3 sentence review of their approach.

Problem ID: {problem_id}
Submitted Code ({language}):
{code}

Test Cases Passed: {passed} / {total}

Write a direct, encouraging, and brief review.
"""
    response = await _generate(prompt)
    return response.strip() if isinstance(response, str) else str(response).strip()


def readiness() -> dict:
    """Credential-free status of the tutor's parts, as /health reports them."""
    checks = {}
    try:
        from services.ai_tutor.rag import retriever

        _, col = retriever.get_chroma_collection()
        col.count()
        checks["chromadb"] = "ok"
    except Exception as e:
        checks["chromadb"] = "not_configured"
        logger.debug("Tutor readiness: chromadb not available (%s)", type(e).__name__)
    checks["llm"] = "ok" if (settings.OPENROUTER_API_KEY or settings.GEMINI_API_KEY) else "unconfigured"
    checks["embeddings"] = "ok" if settings.GEMINI_API_KEY else "unconfigured"
    return checks
