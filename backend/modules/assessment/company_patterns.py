"""Canonical company assessment patterns and combined-pool blueprint assembly."""

from __future__ import annotations

import json
import random
import uuid
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException


TECH_CATEGORIES = (
    "Computer Fundamentals",
    "Programming and Coding",
    "Data Structures and Algorithms",
    "DBMS and SQL",
    "Operating Systems",
    "Computer Networks",
    "Software Engineering",
    "Web Development",
    "Object-Oriented Programming",
)

APTITUDE_CATEGORIES = ("Quantitative Aptitude", "Logical Reasoning")


@dataclass(frozen=True)
class SubQuotaSpec:
    label: str
    count: int
    categories: tuple[str, ...]
    prefer_tags: tuple[str, ...] = ()
    exclude_tags: tuple[str, ...] = ()
    prefer_topics: tuple[str, ...] = ()


@dataclass(frozen=True)
class PatternSectionSpec:
    key: str
    name: str
    section_type: str  # MCQ | Coding | SQL | Written | Advisory
    question_type: str  # mcq | coding | sql | scenario | advisory
    target_count: int
    count_label: str
    time_limit: int
    time_label: str
    marks_per_question: float
    rule_summary: str
    categories: tuple[str, ...] = ()
    prefer_topics: tuple[str, ...] = ()
    prefer_tags: tuple[str, ...] = ()
    sub_quotas: tuple[SubQuotaSpec, ...] = ()
    supports_online_delivery: bool = True


@dataclass(frozen=True)
class CompanyPatternSpec:
    slug: str
    company: str
    title: str
    exam_name: str
    company_slugs: tuple[str, ...]
    duration_summary: str
    section_timed: bool
    notes: str
    sections: tuple[PatternSectionSpec, ...] = field(default_factory=tuple)
    advisory_stages: tuple[dict[str, str], ...] = field(default_factory=tuple)


COMPANY_PATTERNS: tuple[CompanyPatternSpec, ...] = (
    CompanyPatternSpec(
        slug="tcs",
        company="TCS",
        title="TCS NQT Pattern",
        exam_name="TCS NQT",
        company_slugs=("tcs",),
        duration_summary="4 sections · 68 questions",
        section_timed=False,
        notes="Verbal (25), Numerical (20), Reasoning (20), and Coding (3).",
        sections=(
            PatternSectionSpec(
                key="tcs-verbal",
                name="Verbal Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=25,
                count_label="25",
                time_limit=25,
                time_label="Sectional / shared",
                marks_per_question=1,
                rule_summary="Grammar, prepositions, sentence correction, para jumbles, cloze, and reading comprehension.",
                categories=("Verbal Ability",),
            ),
            PatternSectionSpec(
                key="tcs-numerical",
                name="Numerical",
                section_type="MCQ",
                question_type="mcq",
                target_count=20,
                count_label="20",
                time_limit=25,
                time_label="Sectional / shared",
                marks_per_question=1,
                rule_summary="Quantitative aptitude, arithmetic, probability, and data interpretation.",
                categories=("Quantitative Aptitude",),
            ),
            PatternSectionSpec(
                key="tcs-reasoning",
                name="Reasoning",
                section_type="MCQ",
                question_type="mcq",
                target_count=20,
                count_label="20",
                time_limit=25,
                time_label="Sectional / shared",
                marks_per_question=1,
                rule_summary="Logical reasoning, series, puzzles, blood relations, and syllogisms.",
                categories=("Logical Reasoning",),
            ),
            PatternSectionSpec(
                key="tcs-coding",
                name="Coding",
                section_type="Coding",
                question_type="coding",
                target_count=3,
                count_label="3",
                time_limit=45,
                time_label="Coding round",
                marks_per_question=20,
                rule_summary="3 DSA coding problems evaluated with stdin/stdout test cases.",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
            ),
        ),
    ),
    CompanyPatternSpec(
        slug="hcltech",
        company="HCLTech",
        title="HCLTech Placement Pattern",
        exam_name="HCLTech OA",
        company_slugs=("hcltech",),
        duration_summary="5 sections · 62 questions",
        section_timed=False,
        notes="Quant (15), Logical (15), Verbal (15), Technical / CS Fundamentals (15), Coding (2).",
        sections=(
            PatternSectionSpec(
                key="hcl-quant",
                name="Quantitative Aptitude",
                section_type="MCQ",
                question_type="mcq",
                target_count=15,
                count_label="15",
                time_limit=20,
                time_label="Combined OA",
                marks_per_question=1,
                rule_summary="Quantitative problem solving across percentages, profit/loss, time, and work.",
                categories=("Quantitative Aptitude",),
            ),
            PatternSectionSpec(
                key="hcl-logical",
                name="Logical Reasoning",
                section_type="MCQ",
                question_type="mcq",
                target_count=15,
                count_label="15",
                time_limit=20,
                time_label="Combined OA",
                marks_per_question=1,
                rule_summary="Analytical reasoning, sequences, coding-decoding, and deduction.",
                categories=("Logical Reasoning",),
            ),
            PatternSectionSpec(
                key="hcl-verbal",
                name="Verbal Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=15,
                count_label="15",
                time_limit=15,
                time_label="Combined OA",
                marks_per_question=1,
                rule_summary="English grammar, vocabulary, and comprehension.",
                categories=("Verbal Ability",),
            ),
            PatternSectionSpec(
                key="hcl-tech",
                name="Technical / Computer Fundamentals",
                section_type="MCQ",
                question_type="mcq",
                target_count=15,
                count_label="15",
                time_limit=20,
                time_label="Combined OA",
                marks_per_question=1,
                rule_summary="Computer fundamentals, OS, DBMS, networking, DSA, and programming MCQs.",
                categories=TECH_CATEGORIES,
            ),
            PatternSectionSpec(
                key="hcl-coding",
                name="Coding",
                section_type="Coding",
                question_type="coding",
                target_count=2,
                count_label="2",
                time_limit=45,
                time_label="Coding round",
                marks_per_question=20,
                rule_summary="2 DSA coding problems (arrays, strings, binary search, stacks, graphs).",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
            ),
        ),
    ),
    CompanyPatternSpec(
        slug="deloitte",
        company="Deloitte",
        title="Deloitte NLA Pattern",
        exam_name="Deloitte NLA",
        company_slugs=("deloitte",),
        duration_summary="4 sections · 67 questions",
        section_timed=False,
        notes="English 13 (10 MCQs + 3 fill-in-the-blanks), General Aptitude 22 (12 reasoning + 10 quantitative), Technical 30, Coding 2.",
        sections=(
            PatternSectionSpec(
                key="deloitte-english",
                name="English / Language Skills",
                section_type="MCQ",
                question_type="mcq",
                target_count=13,
                count_label="13 (10 MCQ + 3 blanks)",
                time_limit=15,
                time_label="Online assessment",
                marks_per_question=1,
                rule_summary="10 grammar/verbal MCQs + 3 fill-in-the-blanks sentence completion questions.",
                categories=("Verbal Ability",),
                sub_quotas=(
                    SubQuotaSpec("Verbal MCQs", 10, ("Verbal Ability",), exclude_tags=("fill-in-the-blanks",)),
                    SubQuotaSpec("Fill-in-the-blanks", 3, ("Verbal Ability",), prefer_tags=("fill-in-the-blanks",)),
                ),
            ),
            PatternSectionSpec(
                key="deloitte-aptitude",
                name="General Aptitude",
                section_type="MCQ",
                question_type="mcq",
                target_count=22,
                count_label="22 (12 Reas + 10 Quant)",
                time_limit=25,
                time_label="Online assessment",
                marks_per_question=1,
                rule_summary="12 Logical Reasoning questions + 10 Quantitative Aptitude questions.",
                categories=APTITUDE_CATEGORIES,
                sub_quotas=(
                    SubQuotaSpec("Logical Reasoning", 12, ("Logical Reasoning",)),
                    SubQuotaSpec("Quantitative Aptitude", 10, ("Quantitative Aptitude",)),
                ),
            ),
            PatternSectionSpec(
                key="deloitte-tech",
                name="Technical MCQs",
                section_type="MCQ",
                question_type="mcq",
                target_count=30,
                count_label="30",
                time_limit=35,
                time_label="Online assessment",
                marks_per_question=1,
                rule_summary="30 core CS, DBMS/SQL, OS, networking, DSA, and programming MCQs.",
                categories=TECH_CATEGORIES,
            ),
            PatternSectionSpec(
                key="deloitte-coding",
                name="Coding",
                section_type="Coding",
                question_type="coding",
                target_count=2,
                count_label="2",
                time_limit=35,
                time_label="35 min",
                marks_per_question=20,
                rule_summary="2 DSA coding problems (strings, arrays, sliding window, DP).",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
            ),
        ),
    ),
    CompanyPatternSpec(
        slug="birlasoft",
        company="Birlasoft",
        title="Birlasoft Placement Pattern",
        exam_name="Birlasoft OA",
        company_slugs=("birlasoft",),
        duration_summary="4 sections · 52 questions",
        section_timed=False,
        notes="Quantitative Aptitude (20), English (10), Technical (20), Coding (2). Practice paper also supplies 4 Birlasoft SQL queries in the pool.",
        sections=(
            PatternSectionSpec(
                key="birlasoft-quant",
                name="Quantitative Aptitude",
                section_type="MCQ",
                question_type="mcq",
                target_count=20,
                count_label="20",
                time_limit=25,
                time_label="Combined OA",
                marks_per_question=1,
                rule_summary="20 Quantitative Aptitude MCQs.",
                categories=("Quantitative Aptitude",),
            ),
            PatternSectionSpec(
                key="birlasoft-english",
                name="English",
                section_type="MCQ",
                question_type="mcq",
                target_count=10,
                count_label="10",
                time_limit=15,
                time_label="Combined OA",
                marks_per_question=1,
                rule_summary="10 English / Verbal Ability MCQs.",
                categories=("Verbal Ability",),
            ),
            PatternSectionSpec(
                key="birlasoft-tech",
                name="Technical",
                section_type="MCQ",
                question_type="mcq",
                target_count=20,
                count_label="20",
                time_limit=25,
                time_label="Combined OA",
                marks_per_question=1,
                rule_summary="20 Technical MCQs spanning programming, DBMS/SQL, OS, and networks.",
                categories=TECH_CATEGORIES,
            ),
            PatternSectionSpec(
                key="birlasoft-coding",
                name="Coding",
                section_type="Coding",
                question_type="coding",
                target_count=2,
                count_label="2",
                time_limit=45,
                time_label="Coding round",
                marks_per_question=20,
                rule_summary="2 DSA coding problems (arrays, strings, anagrams, DP).",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
            ),
        ),
    ),
    CompanyPatternSpec(
        slug="jman-group",
        company="JMAN Group",
        title="JMAN Group Recruitment Pattern",
        exam_name="JMAN Group",
        company_slugs=("jman-group",),
        duration_summary="4 sections · 28 questions",
        section_timed=False,
        notes="Aptitude/Logical (10), Technical MCQs (10), DSA Coding (4), SQL Queries (4).",
        sections=(
            PatternSectionSpec(
                key="jman-aptitude",
                name="Aptitude / Logical Reasoning",
                section_type="MCQ",
                question_type="mcq",
                target_count=10,
                count_label="10",
                time_limit=15,
                time_label="Round 1",
                marks_per_question=1,
                rule_summary="10 mixed Quantitative Aptitude and Logical Reasoning MCQs.",
                categories=APTITUDE_CATEGORIES,
                sub_quotas=(
                    SubQuotaSpec("Quantitative Aptitude", 5, ("Quantitative Aptitude",)),
                    SubQuotaSpec("Logical Reasoning", 5, ("Logical Reasoning",)),
                ),
            ),
            PatternSectionSpec(
                key="jman-tech",
                name="Technical MCQs",
                section_type="MCQ",
                question_type="mcq",
                target_count=10,
                count_label="10",
                time_limit=15,
                time_label="Round 1",
                marks_per_question=1,
                rule_summary="Programming, basic DBMS, SQL, and pseudocode MCQs.",
                categories=("Programming and Coding", "DBMS and SQL", "Data Structures and Algorithms", "Computer Fundamentals"),
                prefer_topics=("Aggregate Filters", "COUNT Semantics", "AVG Semantics", "MAX Semantics", "Programming Fundamentals", "Database Basics"),
            ),
            PatternSectionSpec(
                key="jman-coding",
                name="Coding",
                section_type="Coding",
                question_type="coding",
                target_count=4,
                count_label="4",
                time_limit=50,
                time_label="Round 2 (90m w/ SQL)",
                marks_per_question=15,
                rule_summary="4 DSA problems: strings, anagrams, pattern matching, arrays, greedy scheduling.",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
                prefer_topics=("Strings", "Hashing", "Greedy", "Pattern Printing", "Dynamic Programming", "Arrays"),
            ),
            PatternSectionSpec(
                key="jman-sql",
                name="SQL",
                section_type="SQL",
                question_type="sql",
                target_count=4,
                count_label="4",
                time_limit=40,
                time_label="Round 2 (90m w/ DSA)",
                marks_per_question=10,
                rule_summary="4 SQL query problems: LEFT JOIN, self-join, window functions, and aggregate functions.",
                categories=("DBMS and SQL",),
                prefer_topics=("SQL Joins", "SQL Window Functions", "SQL LEFT JOIN & COALESCE", "SQL Self Join", "SQL Anti-Join", "SQL Aggregation"),
            ),
        ),
    ),
    CompanyPatternSpec(
        slug="cognizant",
        company="CTS (Cognizant)",
        title="CTS GenC Pattern",
        exam_name="CTS GenC",
        company_slugs=("cognizant", "cts"),
        duration_summary="3 stages · ~208–258 min total",
        section_timed=True,
        notes="Communication (~58m live round), Aptitude (25–30 Qs + 4 cognitive games), Technical (2 Coding + 2 SQL + 1 Web task).",
        advisory_stages=(
            {
                "stage": "Communication Assessment (~58 min)",
                "detail": "Spoken English (listen and repeat, reading aloud, comprehension). Conducted as a live/voice screening round outside the browser code/MCQ grader.",
            },
            {
                "stage": "Cognitive Games (Aptitude Stage)",
                "detail": "Official CTS Aptitude includes 4 cognitive games following the 25–30 aptitude/reasoning MCQs.",
            },
        ),
        sections=(
            PatternSectionSpec(
                key="cts-aptitude",
                name="Aptitude & Reasoning",
                section_type="MCQ",
                question_type="mcq",
                target_count=28,
                count_label="25–30 Qs",
                time_limit=45,
                time_label="60–80 min (w/ games)",
                marks_per_question=1,
                rule_summary="25–30 Quantitative Aptitude & Logical Reasoning MCQs (cognitive games run separately).",
                categories=APTITUDE_CATEGORIES,
                sub_quotas=(
                    SubQuotaSpec("Quantitative Aptitude", 14, ("Quantitative Aptitude",)),
                    SubQuotaSpec("Logical Reasoning", 14, ("Logical Reasoning",)),
                ),
            ),
            PatternSectionSpec(
                key="cts-coding",
                name="Technical Coding",
                section_type="Coding",
                question_type="coding",
                target_count=2,
                count_label="2",
                time_limit=50,
                time_label="90–120 min Tech stage",
                marks_per_question=20,
                rule_summary="2 coding problems in your selected language cluster.",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
            ),
            PatternSectionSpec(
                key="cts-sql",
                name="SQL Queries",
                section_type="SQL",
                question_type="sql",
                target_count=2,
                count_label="2",
                time_limit=25,
                time_label="Part of Tech stage",
                marks_per_question=10,
                rule_summary="2 SQL query writing challenges.",
                categories=("DBMS and SQL",),
            ),
            PatternSectionSpec(
                key="cts-web",
                name="Web Task (HTML, CSS, JavaScript)",
                section_type="Written",
                question_type="scenario",
                target_count=1,
                count_label="1 web task",
                time_limit=30,
                time_label="Part of Tech stage",
                marks_per_question=10,
                rule_summary="1 HTML, CSS, JavaScript implementation prompt reviewed against UI/functional criteria.",
                categories=("Written Communication", "Web Development"),
                prefer_topics=("CTS Web Task (HTML, CSS, JavaScript)",),
            ),
        ),
    ),
    CompanyPatternSpec(
        slug="wipro",
        company="Wipro",
        title="Wipro NLTH Pattern",
        exam_name="Wipro NLTH",
        company_slugs=("wipro",),
        duration_summary="5 timed sections · ~128 min",
        section_timed=True,
        notes="Timed sections: Quant 16 (16m), Logical 14 (14–18m), Verbal 18–22 (14–18m), Essay 1 (20m), Coding 2 (60m).",
        sections=(
            PatternSectionSpec(
                key="wipro-quant",
                name="Quantitative Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=16,
                count_label="16",
                time_limit=16,
                time_label="16 min",
                marks_per_question=1,
                rule_summary="16 Quantitative Ability MCQs in 16 minutes.",
                categories=("Quantitative Aptitude",),
            ),
            PatternSectionSpec(
                key="wipro-logical",
                name="Logical Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=14,
                count_label="14",
                time_limit=16,
                time_label="14–18 min",
                marks_per_question=1,
                rule_summary="14 Logical Ability MCQs in 14–18 minutes.",
                categories=("Logical Reasoning",),
            ),
            PatternSectionSpec(
                key="wipro-verbal",
                name="Verbal Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=20,
                count_label="18–22",
                time_limit=16,
                time_label="14–18 min",
                marks_per_question=1,
                rule_summary="18–22 Verbal Ability MCQs in 14–18 minutes.",
                categories=("Verbal Ability",),
            ),
            PatternSectionSpec(
                key="wipro-essay",
                name="Written Communication (Essay)",
                section_type="Written",
                question_type="scenario",
                target_count=1,
                count_label="1 essay",
                time_limit=20,
                time_label="20 min",
                marks_per_question=10,
                rule_summary="1 structured essay prompt (200–350 words) in 20 minutes.",
                categories=("Written Communication",),
                prefer_topics=("Wipro Written Communication (Essay)",),
            ),
            PatternSectionSpec(
                key="wipro-coding",
                name="Coding",
                section_type="Coding",
                question_type="coding",
                target_count=2,
                count_label="2",
                time_limit=60,
                time_label="60 min",
                marks_per_question=20,
                rule_summary="2 Coding problems in 60 minutes.",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
            ),
        ),
    ),
    CompanyPatternSpec(
        slug="infosys",
        company="Infosys",
        title="Infosys Recruitment Pattern",
        exam_name="Infosys",
        company_slugs=("infosys",),
        duration_summary="4 timed sections · 90 min",
        section_timed=True,
        notes="Timed sections: Reasoning ~15 (25m), Quantitative ~10 (35m), Verbal ~20 (20m), Pseudocode ~5 (10m).",
        sections=(
            PatternSectionSpec(
                key="infosys-reasoning",
                name="Reasoning / Logical Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=15,
                count_label="~15",
                time_limit=25,
                time_label="25 min",
                marks_per_question=1,
                rule_summary="~15 Reasoning & Logical Ability MCQs in 25 minutes.",
                categories=("Logical Reasoning",),
            ),
            PatternSectionSpec(
                key="infosys-quant",
                name="Quantitative / Mathematical Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=10,
                count_label="~10",
                time_limit=35,
                time_label="35 min",
                marks_per_question=1,
                rule_summary="~10 Quantitative & Mathematical Ability MCQs in 35 minutes.",
                categories=("Quantitative Aptitude",),
            ),
            PatternSectionSpec(
                key="infosys-verbal",
                name="Verbal Ability",
                section_type="MCQ",
                question_type="mcq",
                target_count=20,
                count_label="~20",
                time_limit=20,
                time_label="20 min",
                marks_per_question=1,
                rule_summary="~20 Verbal Ability MCQs in 20 minutes.",
                categories=("Verbal Ability",),
            ),
            PatternSectionSpec(
                key="infosys-pseudocode",
                name="Pseudocode",
                section_type="MCQ",
                question_type="mcq",
                target_count=5,
                count_label="~5",
                time_limit=10,
                time_label="10 min",
                marks_per_question=2,
                rule_summary="~5 Pseudocode, code-output & logic trace MCQs in 10 minutes.",
                categories=("Programming and Coding", "Data Structures and Algorithms"),
                prefer_topics=(
                    "Programming Fundamentals",
                    "Algorithms",
                    "Dictionaries and Iteration",
                    "Generator Expressions",
                    "List Comprehensions",
                    "Sequence Slicing",
                ),
            ),
        ),
    ),
)

PATTERNS_BY_SLUG = {pattern.slug: pattern for pattern in COMPANY_PATTERNS}


def _decode_tags(raw: Any) -> set[str]:
    if isinstance(raw, list):
        return {str(x).strip().casefold() for x in raw if str(x).strip()}
    if isinstance(raw, str):
        try:
            loaded = json.loads(raw)
            if isinstance(loaded, list):
                return {str(x).strip().casefold() for x in loaded if str(x).strip()}
        except ValueError:
            pass
        return {part.strip().casefold() for part in raw.split(",") if part.strip()}
    return set()


# The placement-test bank files questions under three legacy section keys
# ("Aptitude", "Verbal", "Computer_Fundamentals") plus "Coding". Those keys drive
# placement scoring, so they stay in the database; company patterns translate
# them here, by topic, into the bank's canonical categories.
_LEGACY_LOGICAL_TOPICS = frozenset(t.casefold() for t in (
    "Analogies", "Blood Relations", "Coding Decoding", "Direction Sense", "Puzzles",
    "Seating Arrangement", "Series", "Statement & Conclusion", "Syllogisms",
))
_LEGACY_TECHNICAL_TOPICS = {
    "computer networks": "Computer Networks",
    "dbms": "DBMS and SQL",
    "sql": "DBMS and SQL",
    "operating systems": "Operating Systems",
    "git & linux": "Operating Systems",
    "data structures": "Data Structures and Algorithms",
    "c programming": "Programming and Coding",
    "c++ programming": "Programming and Coding",
    "java programming": "Programming and Coding",
    "python programming": "Programming and Coding",
    "oop concepts": "Programming and Coding",
    "software engineering": "Software Engineering",
}


def _row_categories(row: dict[str, Any]) -> set[str]:
    """Casefolded categories a question counts toward, legacy keys translated."""
    raw = str(row.get("category") or "").strip()
    topic = str(row.get("topic") or "").strip().casefold()
    cats = {raw.casefold()} if raw else set()
    legacy = raw.casefold()
    if legacy == "aptitude":
        cats.add("logical reasoning" if topic in _LEGACY_LOGICAL_TOPICS else "quantitative aptitude")
    elif legacy == "verbal":
        cats.add("verbal ability")
    elif legacy == "computer_fundamentals":
        cats.add("computer fundamentals")
        mapped = _LEGACY_TECHNICAL_TOPICS.get(topic)
        if mapped:
            cats.add(mapped.casefold())
    elif legacy == "coding":
        cats.update({"programming and coding", "data structures and algorithms"})
    return cats


def _matches_question_type(row_type: str, target_type: str) -> bool:
    rt = (row_type or "mcq").strip().casefold()
    tt = target_type.strip().casefold()
    if tt == "mcq":
        return rt in {"mcq", "multiple_choice", "multiple-choice"}
    return rt == tt


def _decode_cases(raw: Any) -> Any:
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except ValueError:
            return None
    return raw


def _publishable(row: dict[str, Any]) -> bool:
    """Whether publishing would accept this question once approved.

    Mirrors the checks in question_bank_admin._question_snapshot: MCQs need an A-D key,
    coding questions need test cases the server grader can run.
    """
    kind = str(row.get("question_type") or "mcq")
    if _matches_question_type(kind, "mcq"):
        return str(row.get("correct_option") or "").strip().upper() in {"A", "B", "C", "D"}
    if _matches_question_type(kind, "coding"):
        from modules.assessment import coding_grader

        cases = _decode_cases(row.get("test_cases"))
        if not isinstance(cases, list) or not all(isinstance(c, dict) for c in cases):
            return False
        normalized = [
            {"stdin": c.get("stdin", c.get("input")),
             "expected": c.get("expected", c.get("expected_output", c.get("output")))}
            for c in cases
        ]
        return bool(coding_grader.coding_cases({"test_cases": normalized}))
    return True


def _usable_approved(row: dict[str, Any]) -> bool:
    return row.get("review_status") == "Approved" and row["_publishable"]


def _load_pool_snapshot(db) -> tuple[list[dict[str, Any]], dict[str, set[str]]]:
    """Load minimal fields for all bank questions plus company associations."""
    db.execute(
        "SELECT id, category, question_type, topic, subtopic, difficulty, review_status, correct_option, tags, "
        "test_cases FROM questions"
    )
    rows = [dict(r) for r in db.fetchall()]
    company_links: dict[str, set[str]] = {}
    db.execute("SELECT question_id, company_slug FROM question_company_roles")
    for link in db.fetchall():
        company_links.setdefault(str(link["question_id"]), set()).add(str(link["company_slug"]))
    for row in rows:
        row["_tags"] = _decode_tags(row.get("tags"))
        row["_companies"] = company_links.get(str(row["id"]), set())
        row["_categories"] = _row_categories(row)
        row["_publishable"] = _publishable(row)
        row.pop("test_cases", None)
    return rows, company_links


def _matching_candidates(
    rows: list[dict[str, Any]],
    question_type: str,
    categories: tuple[str, ...],
    *,
    status: str | None = None,
) -> list[dict[str, Any]]:
    cat_set = {c.casefold() for c in categories}
    out = []
    for row in rows:
        if status and row.get("review_status") != status:
            continue
        if not _matches_question_type(str(row.get("question_type") or ""), question_type):
            continue
        if cat_set and not (row["_categories"] & cat_set):
            continue
        # Approved means usable: skip unkeyed MCQs and coding questions the grader cannot run.
        if status == "Approved" and not row["_publishable"]:
            continue
        out.append(row)
    return out


def list_company_patterns_summary(db) -> dict[str, Any]:
    """Return all 8 company blueprints enriched with combined-pool question availability."""
    rows, _ = _load_pool_snapshot(db)
    total_bank = len(rows)
    total_approved = sum(1 for r in rows if r.get("review_status") == "Approved")
    total_pending = sum(1 for r in rows if r.get("review_status") == "Pending Review")

    patterns_out = []
    for pattern in COMPANY_PATTERNS:
        company_slug_set = set(pattern.company_slugs)
        sections_out = []
        total_target = 0
        total_approved_ready = 0

        for sec in pattern.sections:
            all_matches = _matching_candidates(rows, sec.question_type, sec.categories, status=None)
            approved = [r for r in all_matches if _usable_approved(r)]
            pending = [r for r in all_matches if r.get("review_status") == "Pending Review"]
            company_tagged = [r for r in all_matches if r["_companies"] & company_slug_set]
            approved_company = [r for r in approved if r["_companies"] & company_slug_set]

            # Note: available across the combined bank without assuming exclusivity across sections.
            approved_count = len(approved)
            total_target += sec.target_count
            total_approved_ready += min(sec.target_count, approved_count)
            sections_out.append({
                "key": sec.key,
                "name": sec.name,
                "type": sec.section_type,
                "question_type": sec.question_type,
                "target_count": sec.target_count,
                "count_label": sec.count_label,
                "time_limit": sec.time_limit,
                "time_label": sec.time_label,
                "marks_per_question": sec.marks_per_question,
                "rule_summary": sec.rule_summary,
                "categories": list(sec.categories),
                "approved_available": approved_count,
                "pending_available": len(pending),
                "company_tagged_total": len(company_tagged),
                "company_tagged_approved": len(approved_company),
                "supports_online_delivery": sec.supports_online_delivery,
            })

        patterns_out.append({
            "slug": pattern.slug,
            "company": pattern.company,
            "title": pattern.title,
            "exam_name": pattern.exam_name,
            "duration_summary": pattern.duration_summary,
            "section_timed": pattern.section_timed,
            "notes": pattern.notes,
            "advisory_stages": list(pattern.advisory_stages),
            "total_target_questions": total_target,
            "total_duration_minutes": sum(sec.time_limit for sec in pattern.sections),
            "estimated_approved_coverage": total_approved_ready,
            "sections": sections_out,
        })

    return {
        "combined_pool": {
            "total_questions": total_bank,
            "approved_questions": total_approved,
            "pending_review_questions": total_pending,
        },
        "patterns": patterns_out,
    }


def _score_candidate(
    row: dict[str, Any],
    company_slug_set: set[str],
    prefer_topics: set[str],
    prefer_tags: set[str],
    exclude_tags: set[str],
) -> tuple[int, int, int, int, float]:
    """Higher tuple ranks higher when sorting descending; last tie-breaker adds jitter."""
    tags = row["_tags"]
    if exclude_tags and (tags & exclude_tags):
        excluded_penalty = 0
    else:
        excluded_penalty = 1
    company_hit = 1 if (row["_companies"] & company_slug_set) else 0
    topic_hit = 1 if str(row.get("topic") or "").strip().casefold() in prefer_topics else 0
    tag_hit = 1 if (prefer_tags and (tags & prefer_tags)) else 0
    return (excluded_penalty, company_hit, tag_hit, topic_hit, random.random())


def _pick_for_quota(
    approved_rows: list[dict[str, Any]],
    used_ids: set[str],
    count: int,
    company_slug_set: set[str],
    categories: tuple[str, ...],
    question_type: str,
    prefer_topics: tuple[str, ...] = (),
    prefer_tags: tuple[str, ...] = (),
    exclude_tags: tuple[str, ...] = (),
) -> list[dict[str, Any]]:
    cat_set = {c.casefold() for c in categories}
    pref_topic_set = {t.casefold() for t in prefer_topics}
    pref_tag_set = {t.casefold() for t in prefer_tags}
    excl_tag_set = {t.casefold() for t in exclude_tags}

    eligible = [
        r for r in approved_rows
        if str(r["id"]) not in used_ids
        and _matches_question_type(str(r.get("question_type") or ""), question_type)
        and (not cat_set or bool(r["_categories"] & cat_set))
    ]
    eligible.sort(
        key=lambda r: _score_candidate(r, company_slug_set, pref_topic_set, pref_tag_set, excl_tag_set),
        reverse=True,
    )
    picked = eligible[:count]
    for row in picked:
        used_ids.add(str(row["id"]))
    return picked


def assemble_company_pattern(db, slug: str) -> dict[str, Any]:
    """Assemble a pattern-compliant draft from the combined Approved question pool."""
    pattern = PATTERNS_BY_SLUG.get(slug.strip().casefold())
    if not pattern:
        raise HTTPException(status_code=404, detail=f"Unknown company pattern: {slug}")

    rows, _ = _load_pool_snapshot(db)
    approved_rows = [r for r in rows if _usable_approved(r)]

    used_ids: set[str] = set()
    company_slug_set = set(pattern.company_slugs)
    draft_sections: list[dict[str, Any]] = []
    assembly_summary: list[dict[str, Any]] = []

    for sec in pattern.sections:
        picked: list[dict[str, Any]] = []
        if sec.sub_quotas:
            for quota in sec.sub_quotas:
                picked.extend(
                    _pick_for_quota(
                        approved_rows,
                        used_ids,
                        quota.count,
                        company_slug_set,
                        quota.categories,
                        sec.question_type,
                        prefer_topics=quota.prefer_topics or sec.prefer_topics,
                        prefer_tags=quota.prefer_tags or sec.prefer_tags,
                        exclude_tags=quota.exclude_tags,
                    )
                )
        remaining = sec.target_count - len(picked)
        if remaining > 0:
            picked.extend(
                _pick_for_quota(
                    approved_rows,
                    used_ids,
                    remaining,
                    company_slug_set,
                    sec.categories,
                    sec.question_type,
                    prefer_topics=sec.prefer_topics,
                    prefer_tags=sec.prefer_tags,
                )
            )

        breakdown_map: dict[tuple[str, str], dict[str, Any]] = {}
        for q in picked:
            topic = str(q.get("topic") or "General")
            diff = str(q.get("difficulty") or "Medium").capitalize()
            if diff not in {"Easy", "Medium", "Hard"}:
                diff = "Medium"
            bkey = (topic, diff)
            if bkey not in breakdown_map:
                breakdown_map[bkey] = {
                    "id": json.dumps([topic, diff]),
                    "topic": topic,
                    "subTopic": str(q.get("subtopic") or topic),
                    "difficulty": diff,
                    "tags": ", ".join(sorted(q["_tags"])) if q["_tags"] else "-",
                    "count": 0,
                }
            breakdown_map[bkey]["count"] += 1

        selected_ids = [str(q["id"]) for q in picked]
        marks_each = sec.marks_per_question
        score = round(len(selected_ids) * marks_each, 2)
        draft_sections.append({
            "id": str(uuid.uuid4()),
            "name": sec.name,
            "type": sec.section_type,
            "timeLimit": sec.time_limit,
            "useSectionTimer": pattern.section_timed,
            "targetQuestionsCount": sec.target_count,
            "questionsCount": len(selected_ids),
            "marksPerQuestion": marks_each,
            "score": score,
            "questionBreakdown": list(breakdown_map.values()),
            "selectedQuestionIds": selected_ids,
            "ruleSummary": sec.rule_summary,
            "categories": list(sec.categories),
        })

        all_sec_matches = _matching_candidates(rows, sec.question_type, sec.categories, status=None)
        approved_pool = sum(1 for r in all_sec_matches if _usable_approved(r))
        pending_pool = sum(1 for r in all_sec_matches if r.get("review_status") == "Pending Review")
        assembly_summary.append({
            "section_name": sec.name,
            "section_type": sec.section_type,
            "target_count": sec.target_count,
            "filled_count": len(selected_ids),
            "shortage": max(0, sec.target_count - len(selected_ids)),
            "approved_pool_count": approved_pool,
            "pending_pool_count": pending_pool,
            "company_matched_count": sum(1 for q in picked if q["_companies"] & company_slug_set),
        })

    return {
        "company_slug": pattern.slug,
        "company": pattern.company,
        "title": f"{pattern.title} Assessment",
        "roleName": pattern.company,
        "section_timed": pattern.section_timed,
        "sections": draft_sections,
        "assembly_summary": assembly_summary,
    }
