"""What to practise next: weakest topics, the prerequisite to fix first, and problems to try.

GET /api/practice/next combines two kinds of evidence for one student:

- exam results: per-topic correct/total over their submitted exams
  (modules.assessment.student_topic_results);
- tutor genealogy failures: concepts they got wrong in topic practice (weakness.py).

Ranking (highest first, ties broken in this order):
  1. weakness = exam miss rate (wrong / total, 0 without exam data)
                + 0.25 per genealogy failure, counting at most 4 failures;
  2. more wrong answers plus failures;
  3. topic name, alphabetically.
Topics with no misses and no failures are not weak and are left out.

For each weak topic the prerequisite to fix first comes from prereq_dag.py: the
topic's prerequisites, deepest first, and the first of those the student is also
weak on; otherwise the most basic one. Suggestions are the topic's practice page
and up to three Top 100 problems from the matching category, easiest first.

Students see only their own data; admins pass roll_number for any student.
"""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException, Query

from modules.identity import User, get_current_user
from modules.practice.prereq_dag import PREREQ_DAG

router = APIRouter()

FAILURE_WEIGHT = 0.25
MAX_COUNTED_FAILURES = 4
PROBLEMS_PER_TOPIC = 3
_DIFFICULTY_ORDER = {"easy": 0, "medium": 1, "hard": 2}

# Practice pages (src/services/TopicService.ts slugs) and Top 100 categories, by keywords.
# The first guide whose keyword appears in the topic name wins.
TOPIC_GUIDES: list[dict] = [
    {"slug": "dynamic-programming", "title": "Dynamic Programming", "categories": ["Recursion"],
     "keywords": ["dynamic programming", "memoization", "memoisation", "optimal substructure", "knapsack", "dp"]},
    {"slug": "graph-algorithms", "title": "Graph Algorithms", "categories": ["Matrix"],
     "keywords": ["graph", "bfs", "dfs", "dijkstra", "spanning tree", "topological", "shortest path"]},
    {"slug": "binary-trees", "title": "Binary Trees", "categories": ["Recursion"],
     "keywords": ["tree", "bst", "avl", "heap", "trie"]},
    {"slug": "hash-tables", "title": "Hash Tables", "categories": ["Strings", "Arrays"],
     "keywords": ["hash", "collision", "hashing"]},
    {"slug": "linked-lists", "title": "Linked Lists", "categories": ["Arrays"],
     "keywords": ["linked list", "pointer", "dynamic memory"]},
    {"slug": "stack-queue", "title": "Stack & Queue", "categories": ["Strings"],
     "keywords": ["stack", "queue", "deque"]},
    {"slug": "searching-algorithms", "title": "Searching Algorithms", "categories": ["Advanced Arrays"],
     "keywords": ["binary search", "search", "sorted array"]},
    {"slug": "sorting-algorithms", "title": "Sorting Algorithms", "categories": ["Arrays"],
     "keywords": ["sort", "pivot", "comparison & swap", "swap"]},
    {"slug": "greedy-algorithms", "title": "Greedy Algorithms", "categories": ["Advanced Arrays"],
     "keywords": ["greedy"]},
    {"slug": "complexity-analysis", "title": "Complexity Analysis", "categories": ["Working with Numbers"],
     "keywords": ["big-o", "big o", "complexity", "amortized", "amortised", "average case"]},
    {"slug": None, "title": None, "categories": ["Recursion"], "keywords": ["recursion", "recursive"]},
    {"slug": None, "title": None, "categories": ["Strings"], "keywords": ["string"]},
    {"slug": None, "title": None, "categories": ["Matrix"], "keywords": ["matrix", "matrices", "grid"]},
    {"slug": None, "title": None, "categories": ["Arrays"], "keywords": ["array"]},
    {"slug": None, "title": None, "categories": ["Working with Numbers"],
     "keywords": ["number", "arithmetic", "percentage", "ratio", "profit", "interest", "average", "digit"]},
]

# Exam sections whose topics have no practice page still get number problems.
_SECTION_FALLBACK = {"aptitude": "Working with Numbers", "quantitative-aptitude": "Working with Numbers"}

# Exam topic names that mean a prereq_dag concept.
_DAG_ALIASES = {
    "sorting": "Quick Sort", "sorting algorithms": "Quick Sort", "searching": "Binary Search",
    "searching algorithms": "Binary Search", "bst": "BST Insert/Search", "binary search tree": "BST Insert/Search",
    "binary search trees": "BST Insert/Search", "graph": "Graph BFS", "graphs": "Graph BFS",
    "bfs": "Graph BFS", "breadth first search": "Graph BFS", "shortest path": "Dijkstra",
    "hashing": "Hash Table", "hash tables": "Hash Table", "linked lists": "Linked List", "dp": "Dynamic Programming",
}


def _key(name: str) -> str:
    return re.sub(r"\s+", " ", str(name or "").strip().casefold())


def dag_concept(topic: str) -> str | None:
    """The prereq_dag concept a topic name refers to, if any."""
    key = _key(topic)
    by_key = {_key(concept): concept for concept in PREREQ_DAG}
    return by_key.get(key) or _DAG_ALIASES.get(key)


def prerequisite_chain(concept: str) -> list[str]:
    """All prerequisites of a concept, deepest (most basic) first, without repeats."""
    ordered: list[str] = []

    def visit(name: str, trail: tuple[str, ...]) -> None:
        for prereq in PREREQ_DAG.get(name, []):
            if prereq in trail:  # guard against a cycle if the graph is ever edited badly
                continue
            visit(prereq, trail + (prereq,))
            if prereq not in ordered:
                ordered.append(prereq)

    visit(concept, (concept,))
    return ordered


def prerequisite_to_fix(topic: str, weak_keys: set[str]) -> dict | None:
    concept = dag_concept(topic)
    if not concept:
        return None
    chain = prerequisite_chain(concept)
    if not chain:
        return None
    for prereq in chain:
        if _key(prereq) in weak_keys or (dag_concept(prereq) and _key(dag_concept(prereq)) in weak_keys):
            return {"name": prereq, "reason": "You are also weak on this prerequisite."}
    return {"name": chain[0], "reason": f"The most basic idea {topic} builds on."}


def _guide_for(topic: str, section: str = "") -> dict | None:
    text = f" {_key(topic)} "
    for guide in TOPIC_GUIDES:
        for keyword in guide["keywords"]:
            if re.search(rf"(?<![a-z]){re.escape(keyword)}", text):
                return guide
    fallback = _SECTION_FALLBACK.get(_key(section))
    if fallback:
        return {"slug": None, "title": None, "categories": [fallback], "keywords": []}
    return None


def suggest_problems(categories: list[str], catalog: dict[str, dict], limit: int = PROBLEMS_PER_TOPIC) -> list[dict]:
    wanted = {_key(category) for category in categories}
    matches = [item for item in catalog.values() if _key(item.get("category")) in wanted]
    matches.sort(key=lambda item: (
        _DIFFICULTY_ORDER.get(_key(item.get("difficulty")), 3),
        int(item["id"]) if str(item.get("id", "")).isdigit() else 10**9,
        str(item.get("id")),
    ))
    return [
        {"id": str(item["id"]), "title": item.get("title") or f"Problem {item['id']}",
         "difficulty": item.get("difficulty") or "", "category": item.get("category") or "",
         "path": f"/top-100-codes?problem={item['id']}"}
        for item in matches[:limit]
    ]


def rank_weak_topics(exam_results: list[dict], failures: list[tuple[str, int]]) -> list[dict]:
    """Merge exam topic results and genealogy failures into ranked weak topics."""
    topics: dict[str, dict] = {}
    for row in exam_results:
        key = _key(row["topic"])
        entry = topics.setdefault(key, {"topic": row["topic"], "section": row.get("section") or "",
                                        "exam_total": 0, "exam_correct": 0, "practice_failures": 0})
        entry["exam_total"] += int(row.get("total") or 0)
        entry["exam_correct"] += int(row.get("correct") or 0)
    for concept, count in failures:
        key = _key(concept)
        if not key or key == "anonymous":
            continue
        entry = topics.setdefault(key, {"topic": concept, "section": "", "exam_total": 0,
                                        "exam_correct": 0, "practice_failures": 0})
        entry["practice_failures"] += int(count)

    ranked = []
    for entry in topics.values():
        wrong = max(0, entry["exam_total"] - entry["exam_correct"])
        miss_rate = wrong / entry["exam_total"] if entry["exam_total"] else 0.0
        weakness = miss_rate + FAILURE_WEIGHT * min(entry["practice_failures"], MAX_COUNTED_FAILURES)
        if weakness <= 0:
            continue
        ranked.append({
            **entry,
            "exam_wrong": wrong,
            "accuracy": round(entry["exam_correct"] / entry["exam_total"], 3) if entry["exam_total"] else None,
            "weakness": round(weakness, 3),
        })
    ranked.sort(key=lambda item: (-item["weakness"], -(item["exam_wrong"] + item["practice_failures"]), _key(item["topic"])))
    return ranked


def build_practise_next(exam_results: list[dict], failures: list[tuple[str, int]],
                        catalog: dict[str, dict], limit: int = 3) -> dict:
    ranked = rank_weak_topics(exam_results, failures)
    weak_keys = {_key(item["topic"]) for item in ranked}
    weak_keys |= {_key(dag_concept(item["topic"])) for item in ranked if dag_concept(item["topic"])}
    items = []
    for entry in ranked[:limit]:
        guide = _guide_for(entry["topic"], entry["section"])
        prereq = prerequisite_to_fix(entry["topic"], weak_keys)
        categories = list(guide["categories"]) if guide else []
        if prereq:
            prereq_guide = _guide_for(prereq["name"])
            prereq["practice_path"] = f"/topics/{prereq_guide['slug']}" if prereq_guide and prereq_guide["slug"] else None
            if prereq_guide:
                categories = list(dict.fromkeys(prereq_guide["categories"] + categories))
        items.append({
            "topic": entry["topic"],
            "section": entry["section"],
            "weakness": entry["weakness"],
            "accuracy": entry["accuracy"],
            "exam_total": entry["exam_total"],
            "exam_wrong": entry["exam_wrong"],
            "practice_failures": entry["practice_failures"],
            "prerequisite": prereq,
            "practice_path": f"/topics/{guide['slug']}" if guide and guide["slug"] else None,
            "problems": suggest_problems(categories, catalog) if categories else [],
        })
    return {"weak_topics": items, "has_evidence": bool(exam_results or failures)}


@router.get("/api/practice/next")
def practise_next(
    roll_number: str | None = Query(None, max_length=64),
    limit: int = Query(3, ge=1, le=10),
    current_user: User = Depends(get_current_user),
):
    if current_user.role == "admin":
        if not (roll_number or "").strip():
            raise HTTPException(status_code=422, detail="roll_number is required for admins.")
        student = roll_number.strip().upper()
    else:
        student = current_user.record_key.strip().upper()
        if roll_number and roll_number.strip().upper() != student:
            raise HTTPException(status_code=403, detail="You can only see your own practice plan.")

    from modules.assessment import student_topic_results
    from modules.practice import load_top100_catalog
    from modules.practice.weakness import get_concept_failures

    exam_results = student_topic_results(student, include_withheld=current_user.role == "admin")
    failures = get_concept_failures(student)
    return {"roll_number": student, **build_practise_next(exam_results, failures, load_top100_catalog(), limit)}
