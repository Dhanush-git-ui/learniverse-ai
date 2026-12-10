# backend/services/ai_tutor/rag/rag_pipeline.py
import os
import json
import logging
import re
import sys

logger = logging.getLogger("rag_pipeline")

# Force backend_dir to be in sys.path
backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from config import settings

if not settings.GEMINI_API_KEY:
    print(f"[ERROR] CRITICAL: GEMINI_API_KEY could not be read")
else:
    print("[SUCCESS] GEMINI_API_KEY found and loaded successfully.")

from services.ai_tutor.rag.generator import generate_tutor_answer
import asyncio


from services.ai_tutor.errors import TutorUnavailable  # noqa: E402  (re-exported)

def get_topic_questions(topic_name: str) -> list:
    from utils.cache_manager import topic_cache
    cache_key = f"rag_questions_{topic_name}"
    cached = topic_cache.get(cache_key)
    if cached is not None:
        return cached

    try:
        rag_dir = os.path.dirname(os.path.abspath(__file__))
        backend_dir = os.path.abspath(os.path.join(rag_dir, "..", "..", ".."))
        topics_dir = os.path.join(backend_dir, "data", "topics")
        
        # Merge Stack & Queue special case if topic is "Stack & Queue"
        if topic_name == "Stack & Queue":
            stack_path = os.path.join(topics_dir, "stack.json")
            queue_path = os.path.join(topics_dir, "queue.json")
            questions = []
            if os.path.exists(stack_path):
                with open(stack_path, "r", encoding="utf-8") as f:
                    d = json.load(f)
                    questions.extend(d.get("questions") or d.get("mcqs") or [])
            if os.path.exists(queue_path):
                with open(queue_path, "r", encoding="utf-8") as f:
                    d = json.load(f)
                    questions.extend(d.get("questions") or d.get("mcqs") or [])
            topic_cache.set(cache_key, questions, 3600*24)
            return questions
            
        topic_file_map = {
            "Linked Lists": "linked_lists.json",
            "Sorting Algorithms": "sorting_algorithms.json",
            "Sorting": "sorting_algorithms.json",
            "Searching Algorithms": "searching_algorithms.json",
            "Searching": "searching_algorithms.json",
            "Binary Trees": "binary_trees.json",
            "Graph Algorithms": "graph_algorithms.json",
            "Graph": "graph_algorithms.json",
            "Arrays": "array.json",
            "Trees": "tree.json",
        }
        
        safe_name = re.sub(r"[^a-z0-9]+", "_", topic_name.casefold()).strip("_")
        file_name = topic_file_map.get(topic_name, f"{safe_name}.json")
        file_path = os.path.join(topics_dir, file_name)
        if os.path.exists(file_path):
            with open(file_path, "r", encoding="utf-8") as f:
                data = json.load(f)
                q = data.get("questions") or data.get("mcqs") or []
                topic_cache.set(cache_key, q, 3600*24)
                return q
    except Exception as e:
        print(f"Error loading topic questions for {topic_name}: {e}")
    
    topic_cache.set(cache_key, [], 3600*24)
    return []


def select_retrieval_context(retrieved: list, max_chars: int = 12000, threshold: float | None = None):
    """Validate, deduplicate, cap, and attribute retrieved textbook chunks."""
    if threshold is None:
        threshold = settings.SIMILARITY_THRESHOLD
    context_parts = []
    sources = []
    seen = set()
    remaining_chars = max(0, max_chars)
    for chunk in retrieved:
        text = str(chunk.get("text") or "").strip()
        score = chunk.get("score")
        if not text or not isinstance(score, (int, float)) or score < 0 or score > threshold:
            continue
        fingerprint = text.casefold()
        if fingerprint in seen:
            continue
        seen.add(fingerprint)
        selected_text = text[:remaining_chars]
        if selected_text:
            context_parts.append(selected_text)
            remaining_chars -= len(selected_text)
        metadata = chunk.get("metadata") or {}
        sources.append({
            "book": str(metadata.get("book") or "Unknown"),
            "chapter": str(metadata.get("chapter") or "Unknown"),
            "topic": str(metadata.get("topic") or "Unknown"),
            "score": float(score),
            "content_type": str(metadata.get("content_type") or "general"),
        })
        if remaining_chars <= 0:
            break
    return "\n\n---\n\n".join(context_parts), sources

async def run_rag_pipeline(query: str, topic: str, category: str, history: list = None, mode: str = "teacher"):
    """Retrieve sources once and generate the selected teaching mode."""
    # 1. Retrieve grounded textbook material off the event loop. Retrieval errors
    # are treated as no evidence and never silently produce textbook citations.
    try:
        from services.ai_tutor.rag.retriever import retrieve_context
        retrieved = await asyncio.to_thread(retrieve_context, query, category, settings.RAG_NUM_RESULTS)
    except Exception:
        logger.exception("Textbook retrieval failed")
        retrieved = []

    retrieved_context, sources = select_retrieval_context(retrieved)

    questions = [
        str(question.get("prompt") or question.get("question") or "")[:500]
        for question in get_topic_questions(topic)[:6]
    ]
    try:
        answer = await generate_tutor_answer(
            mode=mode, query=query, topic=topic, topic_questions=questions,
            history=history, context=retrieved_context,
        )
    except (ValueError, RuntimeError) as error:
        logger.warning("Tutor provider could not answer in %s mode", mode)
        raise TutorUnavailable from error
    if not answer or not answer.strip():
        raise TutorUnavailable
    return {
        "answer": answer,
        "teacher_answer": answer if mode in {"teacher", "socratic"} else "",
        "peer_answer": answer if mode == "peer" else "",
        "sources": sources,
    }
