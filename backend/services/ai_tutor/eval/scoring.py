"""Scoring for the AI tutor quality check. Pure functions: no network, no API keys."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

QUESTIONS_FILE = Path(__file__).with_name("questions.json")


def load_questions(path: Path = QUESTIONS_FILE) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    questions = data["questions"]
    for item in questions:
        if not item.get("id") or not item.get("question") or not item.get("key_points"):
            raise ValueError(f"Malformed evaluation question: {item.get('id')!r}")
        if not all(isinstance(point, list) and point for point in item["key_points"]):
            raise ValueError(f"Key points must be non-empty lists of phrasings: {item['id']}")
    return questions


def _normalise(text: str) -> str:
    text = text.casefold().replace("‑", "-").replace("–", "-").replace("—", "-")
    return re.sub(r"\s+", " ", text)


def covered_points(answer: str, key_points: list[list[str]]) -> list[bool]:
    """For each key point, whether any of its phrasings appears in the answer."""
    text = _normalise(answer or "")
    return [any(_normalise(phrase) in text for phrase in point) for point in key_points]


def score_result(question: dict[str, Any], answer: str, sources: list, seconds: float, error: str | None = None) -> dict[str, Any]:
    hits = covered_points(answer, question["key_points"])
    return {
        "id": question["id"],
        "topic": question["topic"],
        "points_total": len(hits),
        "points_covered": sum(hits),
        "missing_points": [point[0] for point, hit in zip(question["key_points"], hits) if not hit],
        "coverage": round(sum(hits) / len(hits), 3) if hits else 0.0,
        "sources_returned": len(sources or []),
        "has_sources": bool(sources),
        "seconds": round(seconds, 2),
        "answer_chars": len(answer or ""),
        "error": error,
    }


def summarise(results: list[dict[str, Any]]) -> dict[str, Any]:
    answered = [r for r in results if not r["error"]]
    times = sorted(r["seconds"] for r in answered)
    total_points = sum(r["points_total"] for r in results)
    return {
        "questions": len(results),
        "errors": len(results) - len(answered),
        "points_covered": sum(r["points_covered"] for r in results),
        "points_total": total_points,
        "coverage": round(sum(r["points_covered"] for r in results) / total_points, 3) if total_points else 0.0,
        "with_sources": sum(1 for r in results if r["has_sources"]),
        "median_seconds": times[len(times) // 2] if times else None,
        "p90_seconds": times[min(len(times) - 1, int(len(times) * 0.9))] if times else None,
    }


def compare(old: dict[str, Any], new: dict[str, Any]) -> list[str]:
    """Readable lines comparing two saved reports, question by question."""
    lines = []
    for key in ("coverage", "with_sources", "errors", "median_seconds", "p90_seconds"):
        lines.append(f"{key}: {old['summary'].get(key)} -> {new['summary'].get(key)}")
    before = {r["id"]: r for r in old["results"]}
    for result in new["results"]:
        previous = before.get(result["id"])
        if previous is None:
            lines.append(f"{result['id']}: new question")
        elif previous["points_covered"] != result["points_covered"] or previous["has_sources"] != result["has_sources"]:
            lines.append(
                f"{result['id']}: points {previous['points_covered']}/{previous['points_total']} -> "
                f"{result['points_covered']}/{result['points_total']}, sources {previous['sources_returned']} -> {result['sources_returned']}"
            )
    return lines
