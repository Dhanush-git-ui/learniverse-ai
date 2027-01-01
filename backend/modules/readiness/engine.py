"""Scoring rules of the Placement Readiness Index. Pure functions, no database.

Three different numbers:
  Skill PRI    how good the evidence says a student is at one skill (score_skill)
  Overall PRI  the weighted parameters of the whole index (overall)
  Company PRI  how close the student is to one company's benchmarks (company_readiness)

Missing evidence is never a zero and never a guess. A skill without enough evidence has score None
("Not evaluated"), its weight is left out, and the result says how much of the index was evaluated.
"""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional

SKILLS: dict[str, str] = {
    "aptitude": "Aptitude",
    "reasoning": "Logical reasoning",
    "verbal": "Verbal ability",
    "dsa": "DSA",
    "programming": "Programming",
    "technical": "Technical fundamentals",
    "ai": "AI and emerging tech",
    "communication": "Communication",
    "interview": "Interview performance",
    "projects": "Projects and development",
    "experience": "Practical experience",
    "consistency": "Learning consistency",
    "profile": "Resume and profile",
}
# Skills a company benchmark may name.
BENCHMARK_SKILLS = ("aptitude", "reasoning", "verbal", "dsa", "programming", "technical",
                    "communication", "interview", "projects")
# The ten parameters of the overall index and the skills each one averages.
PARAMETERS: dict[str, tuple[str, tuple[str, ...]]] = {
    "dsa": ("DSA and problem solving", ("dsa", "programming")),
    "technical": ("Technical knowledge", ("technical",)),
    "aptitude": ("Aptitude and logical reasoning", ("aptitude", "reasoning")),
    "projects": ("Development skills and projects", ("projects",)),
    "ai": ("AI and emerging technologies", ("ai",)),
    "communication": ("Communication skills", ("communication", "verbal")),
    "interview": ("Interview readiness", ("interview",)),
    "experience": ("Practical experience", ("experience",)),
    "consistency": ("Learning consistency", ("consistency",)),
    "profile": ("Resume and professional profile", ("profile",)),
}

# How much each kind of evidence counts when a skill has more than one.
SOURCE_WEIGHTS: dict[str, dict[str, int]] = {
    "aptitude": {"tests": 80, "quizzes": 20},
    "reasoning": {"tests": 80, "quizzes": 20},
    "verbal": {"tests": 80, "quizzes": 20},
    "technical": {"tests": 80, "quizzes": 20},
    "dsa": {"tests": 40, "coding": 40, "quizzes": 20},
    "programming": {"tests": 60, "coding": 40},
    "ai": {"tests": 100},
    "communication": {"staff": 60, "ai_interview": 40},
    "interview": {"staff": 60, "ai_interview": 40},
    "projects": {"staff": 70, "tests": 30},
    "experience": {"staff": 100},
    "consistency": {"activity": 100},
    "profile": {"staff": 100},
}
# The browser marks topic quizzes, so on their own they cannot show high proficiency.
QUIZ_ONLY_CAP = 70
MIN_QUESTIONS = 5
RECENT_QUESTIONS = 60
MIN_COVERAGE = 40  # percent of the overall weights that must be evaluated before there is a score
CODING_POINTS = {"easy": 1, "medium": 2, "hard": 3}
CODING_TARGET = 60
ACTIVE_DAYS_TARGET = 12
CLOSE_GAP = 10  # a benchmark missed by this much or less is "close"

CLASSES = [(90, "Excellent"), (75, "Strong"), (60, "Developing"), (40, "Below average"), (0, "Critical")]
COMPANY_STATUSES = [(80, "Strong"), (65, "Good"), (50, "Developing"), (0, "Needs preparation")]

INTERVIEW_CRITERIA: dict[str, str] = {
    "technical_accuracy": "Technical accuracy",
    "problem_solving": "Problem-solving approach",
    "communication": "Communication clarity",
    "projects": "Ability to explain projects",
    "behavioural": "Behavioural responses",
    "confidence": "Confidence and articulation",
}

# First match wins, on the topic and then on the section.
_RULES: list[tuple[Optional[str], str]] = [
    ("reasoning", r"non.?verbal|coding.{0,7}decoding"),
    ("verbal", r"verbal|synonym|antonym|sentence|reading comp|cloze|jumble|grammar|spotting error|error ident|"
               r"english|vocabulary|preposition|reported speech|passive voice"),
    ("reasoning", r"logical|reasoning|syllogism|blood relation|direction|\bseries\b|analog|puzzle|seating|odd one|"
                  r"(number|shape|matrix|letter) pattern|number sequence|statement|data sufficiency"),
    ("aptitude", r"aptitude|quantitative|numerical|percentage|profit|interest|\bratio|proportion|\baverages?\b(?! case)|"
                 r"\bages\b|mixture|alligation|time and|time & |speed|number system|probability|permutation|"
                 r"(graph|chart|table|caselet)-based|mensuration|arithmetic"),
    ("ai", r"\bai\b|\bai/|\bml\b|machine learning|artificial|\bllms?\b|language model|prompt|deep learning|neural|"
           r"data (science|analy)|pandas|numpy|matplotlib|power bi|dimensionality|cloud|\baws\b|docker|kubernetes|devops|\biot\b"),
    ("technical", r"\boops?\b|object.oriented|dbms|sql|database|mongodb|normali[sz]ation|transaction|operating system|"
                  r"cpu scheduling|memory management|deadlock|computer network|networking|ipv4|subnet|tcp|"
                  r"computer fundamental|technical"),
    ("projects", r"\bhtml|\bcss\b|javascript|\breact|node\.?js|web|rest api|http|full.?stack|mobile|software engineering|\bgit\b"),
    ("dsa", r"data structure|algorithm|array|string|linked list|stack|queue|tree|graph|hash|sort|search|"
            r"dynamic programming|greedy|recursion|complexity|heap|sliding window|two.pointer|kadane|prefix|\bdsa\b"),
    ("programming", r"programming|python|java\b|c\+\+|\bcoding\b|pseudo.?code|list comprehension|dictionar|slicing|generator"),
]
QUIZ_SKILLS = {
    **dict.fromkeys(("complexity-analysis", "searching-algorithms", "sorting-algorithms", "hash-tables", "linked-lists",
                     "stack-queue", "binary-trees", "graph-algorithms", "greedy-algorithms", "dynamic-programming"), "dsa"),
    **dict.fromkeys(("sql-queries", "dbms-fundamentals", "operating-systems", "computer-networks", "oop-concepts"), "technical"),
    "quantitative-aptitude": "aptitude", "logical-reasoning": "reasoning", "verbal-ability": "verbal",
}


def skill_for(section: Any, topic: Any) -> Optional[str]:
    """The skill a test question is evidence of, or None when it is not one of them (SolidWorks, Verilog...)."""
    for text in (topic, section):
        clean = re.sub(r"[_\s]+", " ", str(text or "")).strip().lower()
        if clean in ("", "general", "uploaded questions"):
            continue
        for skill, pattern in _RULES:
            if re.search(pattern, clean):
                return skill
    return None


def _clamp(value: float) -> float:
    return max(0.0, min(100.0, float(value)))


def _mean(values: Iterable[float]) -> Optional[float]:
    values = list(values)
    return sum(values) / len(values) if values else None


def _plural(number: int, noun: str) -> str:
    return f"{number} {noun}" if number == 1 else f"{number} {noun}s"


def band(bands: list[tuple[int, str]], score: int) -> str:
    return next(label for lowest, label in bands if score >= lowest)


def _source(kind: str, label: str, score: float, detail: str, checked_by: str) -> dict:
    return {"kind": kind, "label": label, "score": round(_clamp(score)), "detail": detail, "checked_by": checked_by}


# ── Evidence to sources ─────────────────────────────────────────────────────

def test_sources(rows: list[dict]) -> tuple[dict[str, dict], dict[str, list[dict]]]:
    """Per skill, the latest RECENT_QUESTIONS test questions as a source, and its weakest topics.

    rows: {ended_at, test_id, section, topic, total, credit}, any order; credit is questions' worth of marks.
    """
    by_skill: dict[str, dict[str, list[dict]]] = {}
    for row in sorted(rows, key=lambda r: str(r["ended_at"] or ""), reverse=True):
        skill = skill_for(row["section"], row["topic"])
        if skill:
            by_skill.setdefault(skill, {}).setdefault(row["test_id"], []).append(row)
    sources, weakest = {}, {}
    for skill, tests in by_skill.items():
        total = credit = 0.0
        used = 0
        topics: dict[str, list[float]] = {}
        for test_rows in tests.values():
            if total >= RECENT_QUESTIONS:
                break
            used += 1
            for row in test_rows:
                total += row["total"]
                credit += row["credit"]
                entry = topics.setdefault(str(row["topic"] or row["section"]), [0, 0])
                entry[0] += row["total"]
                entry[1] += row["credit"]
        if total < MIN_QUESTIONS:
            continue
        sources[skill] = _source("tests", "Tests", 100 * credit / total,
                                 f"{round(100 * credit / total)}% over {int(total)} questions in {_plural(used, 'test')}", "server")
        weak = [{"topic": name, "accuracy": round(100 * got / asked), "questions": int(asked)}
                for name, (asked, got) in topics.items() if asked >= 2 and got / asked < 0.6]
        weakest[skill] = sorted(weak, key=lambda t: (t["accuracy"], -t["questions"], t["topic"]))[:3]
    return sources, weakest


def quiz_sources(rows: list[dict]) -> dict[str, dict]:
    """rows: {topic (one of the 18 topic slugs), answered, correct}, latest answer per question."""
    totals: dict[str, list[int]] = {}
    for row in rows:
        skill = QUIZ_SKILLS.get(row["topic"])
        if skill:
            entry = totals.setdefault(skill, [0, 0])
            entry[0] += row["answered"]
            entry[1] += row["correct"]
    return {skill: _source("quizzes", "Topic quizzes", 100 * correct / answered,
                           f"{correct} of {answered} quiz questions right", "practice")
            for skill, (answered, correct) in totals.items() if answered >= MIN_QUESTIONS}


def coding_source(solved: dict[str, int]) -> Optional[dict]:
    """Coding practice passed on the server. Nothing solved is no evidence, not a zero."""
    count = sum(int(solved.get(level) or 0) for level in CODING_POINTS)
    if not count:
        return None
    points = sum(worth * int(solved.get(level) or 0) for level, worth in CODING_POINTS.items())
    return _source("coding", "Coding practice", 100 * points / CODING_TARGET, f"{_plural(count, 'problem')} solved", "server")


def ai_interview(interviews: list[dict]) -> dict[str, Any]:
    """{overall, communication, criteria} from the latest AI-marked interviews (newest first).

    Confidence is never scored here: the AI reads a transcript, so only a person can judge it.
    """
    interviews = [i for i in interviews if i.get("overall") is not None][:3]
    marks: dict[str, list[float]] = {}

    def add(criterion: str, score: float, out_of: float):
        entry = marks.setdefault(criterion, [0, 0])
        entry[0] += score
        entry[1] += out_of

    for interview in interviews:
        for question in interview.get("questions") or []:
            for mark in question.get("marks") or []:
                name, score, out_of = mark.get("name"), float(mark.get("score") or 0), float(mark.get("out_of") or 0)
                if name == "Correctness":
                    add("technical_accuracy", score, out_of)
                elif name in ("Depth", "Efficiency and edge cases", "Code quality"):
                    add("problem_solving", score, out_of)
                elif name == "Clear explanation":
                    add("communication", score, out_of)
                elif name in ("Relevance", "Structure (STAR)"):
                    add("behavioural", score, out_of)
            if interview.get("type") == "resume" and question.get("marks"):
                add("projects", float(question.get("score") or 0), 10)
    criteria = {name: round(100 * got / most) for name, (got, most) in marks.items() if most}
    spoken = [criteria[name] for name in ("communication", "behavioural") if name in criteria]
    return {"count": len(interviews), "overall": _mean([float(i["overall"]) for i in interviews]),
            "communication": _mean(spoken), "criteria": criteria}


def staff_interview(reviews: list[dict]) -> dict[str, Any]:
    """The same shape from interviews marked by a person (criteria out of 100, newest first)."""
    reviews = reviews[:3]
    criteria = {}
    for name in INTERVIEW_CRITERIA:
        value = _mean([float(r["criteria"][name]) for r in reviews if r["criteria"].get(name) is not None])
        if value is not None:
            criteria[name] = round(value)
    spoken = [criteria[name] for name in ("communication", "confidence") if name in criteria]
    return {"count": len(reviews), "overall": _mean(criteria.values()), "communication": _mean(spoken), "criteria": criteria}


def reviewed_source(items: list[dict], noun: str) -> Optional[dict]:
    """The best two staff-scored entries. Entries waiting for review are not evidence yet."""
    scores = sorted((float(i["score"]) for i in items if i["status"] == "verified" and i["score"] is not None), reverse=True)
    if not scores:
        return None
    return _source("staff", "Staff review", _mean(scores[:2]), f"{_plural(len(scores), noun)} scored by staff", "staff")


def score_skills(evidence: dict[str, Any]) -> dict[str, dict]:
    """{skill: {score, sources, weak_topics, pending}} for every skill, from one student's evidence."""
    sources: dict[str, dict[str, dict]] = {skill: {} for skill in SKILLS}

    def put(skill: str, source: Optional[dict]):
        if source:
            sources[skill][source["kind"]] = source

    tests, weakest = test_sources(evidence["tests"])
    for skill, source in tests.items():
        put(skill, source)
    for skill, source in quiz_sources(evidence["quizzes"]).items():
        put(skill, source)
    for skill in ("dsa", "programming"):
        put(skill, coding_source(evidence["solved"]))

    for kind, label, checked_by, result in (
        ("ai_interview", "AI interviews", "ai", ai_interview(evidence["ai_interviews"])),
        ("staff", "Staff interviews", "staff", staff_interview(evidence["staff_interviews"])),
    ):
        for skill, key in (("interview", "overall"), ("communication", "communication")):
            if result[key] is not None:
                put(skill, _source(kind, label, result[key], f"Average of {_plural(result['count'], 'interview')}", checked_by))

    items = evidence["submitted"]
    kinds = (("projects", "project", "project"), ("experience", "experience", "entry"), ("profile", "resume", "resume"))
    for skill, kind, noun in kinds:
        put(skill, reviewed_source([i for i in items if i["kind"] == kind], noun))
    if evidence["ever_active"]:
        days = evidence["active_days"]
        put("consistency", _source("activity", "Activity", 100 * days / ACTIVE_DAYS_TARGET,
                                   f"Practised on {_plural(days, 'day')} in the last 30", "server"))

    result = {}
    for skill in SKILLS:
        found, weights = sources[skill], SOURCE_WEIGHTS[skill]
        score = None
        if found:
            score = sum(weights[k] * s["score"] for k, s in found.items()) / sum(weights[k] for k in found)
            if set(found) == {"quizzes"}:
                score = min(score, QUIZ_ONLY_CAP)
            score = round(score)
        result[skill] = {"score": score, "sources": [found[k] for k in weights if k in found],
                         "weak_topics": weakest.get(skill, []),
                         "pending": sum(1 for s, kind, _ in kinds if s == skill
                                        for i in items if i["kind"] == kind and i["status"] == "pending")}
    return result


# ── Overall and company scores ──────────────────────────────────────────────

def overall(skills: dict[str, dict], weights: dict[str, int]) -> dict[str, Any]:
    """The overall index over the evaluated parameters, and how much of the index they cover."""
    parameters, points, covered = [], 0.0, 0
    for key, (label, parts) in PARAMETERS.items():
        score = _mean([skills[s]["score"] for s in parts if skills[s]["score"] is not None])
        parameters.append({"key": key, "label": label, "weight": weights[key], "skills": list(parts),
                           "score": None if score is None else round(score)})
        if score is not None:
            points += score * weights[key]
            covered += weights[key]
    coverage = round(100 * covered / sum(weights.values()))
    score = round(points / covered) if covered and coverage >= MIN_COVERAGE else None
    return {"score": score, "classification": None if score is None else band(CLASSES, score),
            "coverage": coverage, "parameters": parameters}


def company_readiness(skills: dict[str, dict], company: dict) -> dict[str, Any]:
    """One student against one company.

    A skill earns all of its weight at the benchmark and none of it at half the benchmark or lower, so strength
    in one skill cannot hide a shortfall in another. 100 means every benchmark is met, and a skill that is
    clearly below its benchmark keeps the status at "Developing" or lower. While a required skill has not been
    evaluated the status is "Insufficient data" and the score covers only the evaluated skills.
    """
    criteria, points, covered = [], 0.0, 0
    for skill in BENCHMARK_SKILLS:
        rule = company["benchmarks"].get(skill)
        if not rule:
            continue
        score, required = skills[skill]["score"], rule["required"]
        gap = None if score is None else score - required
        level = "not_evaluated" if gap is None else "above" if gap >= 0 else "close" if gap >= -CLOSE_GAP else "below"
        criteria.append({"skill": skill, "label": SKILLS[skill], "required": required, "weight": rule["weight"],
                         "score": score, "gap": gap, "level": level})
        if score is not None:
            points += rule["weight"] * max(0.0, min(1.0, 2 * score / required - 1))
            covered += rule["weight"]
    missing = [c["label"] for c in criteria if c["score"] is None]
    score = round(100 * points / covered) if covered else None
    if score == 100 and any(c["gap"] is not None and c["gap"] < 0 for c in criteria):
        score = 99  # 100 is kept for meeting every benchmark
    clearly_below = any(c["level"] == "below" for c in criteria)
    status = "Insufficient data" if missing else band(COMPANY_STATUSES, min(score, 64) if clearly_below else score)
    return {"score": score, "complete": not missing, "missing": missing, "status": status,
            "meets_all": not missing and all(c["gap"] >= 0 for c in criteria), "criteria": criteria}


# Where to work on a skill, and how an unevaluated one gets evaluated.
_ACTIONS = {
    "aptitude": ("Practise quantitative aptitude", "Take an aptitude test or topic quiz", "/topics/quantitative-aptitude"),
    "reasoning": ("Practise logical reasoning", "Take a reasoning test or topic quiz", "/topics/logical-reasoning"),
    "verbal": ("Practise verbal ability", "Take a verbal test or topic quiz", "/topics/verbal-ability"),
    "dsa": ("Solve more coding problems", "Solve a coding problem", "/top-100-codes"),
    "programming": ("Solve more coding problems", "Solve a coding problem", "/top-100-codes"),
    "technical": ("Revise OOP, DBMS, OS and networks", "Take a topic quiz on OOP, DBMS, OS or networks", "/topics"),
    "ai": ("Revise AI and cloud basics before your next test", "Take a test with AI or cloud questions", "/assessment"),
    "communication": ("Practise clear, structured answers", "Finish a mock interview", "/interview?type=hr"),
    "interview": ("Do another mock interview", "Finish a mock interview", "/interview"),
    "projects": ("Improve a project and send it for review", "Add a project for review", "/readiness/evidence"),
    "experience": ("Add more experience for review", "Add an internship, hackathon or certificate", "/readiness/evidence"),
    "consistency": ("Practise on more days each week", "Start practising", "/topics"),
    "profile": ("Improve your resume and send it again", "Add your resume for review", "/readiness/evidence"),
}


def _step(skill: str, skills: dict[str, dict], why: str) -> dict:
    improve, start, path = _ACTIONS[skill]
    data = skills[skill]
    weak = data["weak_topics"]
    title = start if data["score"] is None else improve
    if data["score"] is None and data["pending"]:
        title, why = "Waiting for staff to review what you added", "Nothing to do until it is reviewed"
    return {"skill": skill, "label": SKILLS[skill], "title": title, "why": why, "path": path,
            "weak_topics": [f"{t['topic']} ({t['accuracy']}% right)" for t in weak]}


def company_steps(skills: dict[str, dict], readiness: dict) -> list[dict]:
    """Every benchmark not met: the gaps that cost the most first, then the skills not evaluated yet."""
    below = [c for c in readiness["criteria"] if c["gap"] is not None and c["gap"] < 0]
    below.sort(key=lambda c: c["weight"] * c["gap"] / c["required"])
    unknown = sorted((c for c in readiness["criteria"] if c["gap"] is None), key=lambda c: -c["weight"])
    return [_step(c["skill"], skills, f"Improve by {_plural(-c['gap'], 'point')} to reach the benchmark of {c['required']}")
            for c in below] + [_step(c["skill"], skills, f"Not evaluated yet, and {c['required']} is needed") for c in unknown]


def overall_steps(skills: dict[str, dict], index: dict, limit: int = 3) -> list[dict]:
    """The parameters with the most weight still to gain. Used when no target company is chosen."""
    ranked = sorted(index["parameters"], key=lambda p: -p["weight"] * (100 - (p["score"] or 0)))
    steps = []
    for parameter in ranked[:limit]:
        weakest = min(parameter["skills"], key=lambda s: -1 if skills[s]["score"] is None else skills[s]["score"])
        score = skills[weakest]["score"]
        steps.append(_step(weakest, skills, f"{parameter['weight']}% of your index, "
                                            + ("not evaluated yet" if score is None else f"now {score} out of 100")))
    return steps
