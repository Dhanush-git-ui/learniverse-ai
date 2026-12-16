"""Idempotently import the admin question bundle into the placement DB."""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
from pathlib import Path

from dotenv import load_dotenv

from question_bank_dir import bank_path


ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
LOCAL_DB = BACKEND / "modules" / "assessment" / "assessment_local.db"
# Bundles hold answer keys and live in QUESTION_BANK_DIR, not in git.
BUNDLE = "admin_question_bank.json"
CODING_BUNDLE = "admin_coding_question_bank.json"
SUPPLEMENTAL_BUNDLE = "admin_supplemental_question_bank.json"
COMPANY_BUNDLE = "admin_company_practice_batch_001.json"
GENERATED_BUNDLE = "admin_generated_batch_001.json"
# The company-based bundle is committed (CI checks it), so it is read from the repository.
COMPANY_BASED_BUNDLE = ROOT / "backend" / "data" / "company_based_question_bank.json"
CATEGORIES = [
    "Quantitative Aptitude", "Logical Reasoning", "Verbal Ability", "Computer Fundamentals",
    "Programming and Coding", "Core Computer Science", "Data Structures and Algorithms",
    "DBMS and SQL", "Operating Systems", "Computer Networks", "Object-Oriented Programming",
    "Software Engineering", "Web Development", "Artificial Intelligence and Machine Learning",
    "Cloud Computing and DevOps", "Cybersecurity", "System Design", "Mobile Development",
    "Written Communication",
]
COMPANIES = ["TCS", "Infosys", "Wipro", "Accenture", "Cognizant", "Capgemini", "HCLTech", "Tech Mahindra", "Deloitte", "Birlasoft", "JMAN Group", "IBM", "LTIMindtree", "Amazon", "Microsoft", "Google", "Oracle", "Salesforce", "Walmart Global Tech", "Flipkart", "Zoho", "Freshworks"]
ROLES = ["Software Engineer", "Graduate Engineer Trainee", "Frontend Developer", "Backend Developer", "Full-Stack Developer", "Data Analyst", "AI/ML Engineer", "Mobile App Developer"]


def slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.strip().casefold()).strip("-")


def _json_or_none(value):
    return json.dumps(value, ensure_ascii=False) if value is not None else None


def _execute_many(db, sql: str, rows: list[tuple], page_size: int = 100) -> None:
    if not rows:
        return
    from modules.assessment.api import SQLiteCursorAdapter

    if isinstance(db, SQLiteCursorAdapter):
        for row in rows:
            db.execute(sql, row)
        return

    from psycopg2.extras import execute_batch
    execute_batch(db.cur, sql, rows, page_size=page_size)


def import_bundle(db, bundle: dict, source_batches: list[dict] | None = None) -> tuple[int, int]:
    from modules.assessment.question_bank_admin import ensure_question_bank_schema

    ensure_question_bank_schema(db)
    for batch in source_batches or []:
        db.execute(
            "INSERT INTO question_import_batches (batch_id, source, attempted_count, upserted_count, review_status, imported_at) VALUES (%s,%s,%s,%s,%s,CURRENT_TIMESTAMP) ON CONFLICT(batch_id) DO UPDATE SET source=excluded.source, attempted_count=excluded.attempted_count, upserted_count=excluded.upserted_count, review_status=excluded.review_status, imported_at=CURRENT_TIMESTAMP",
            (batch["batch_id"], batch["source"], batch["attempted_count"], batch["upserted_count"], batch["review_status"]),
        )

    category_rows = {category: (category,) for category in CATEGORIES}
    topic_rows = set()
    company_rows = {slug(company): (slug(company), company) for company in COMPANIES}
    role_rows = {slug(role): (slug(role), role) for role in ROLES}
    question_rows = []
    role_link_rows = set()
    company_role_rows = set()

    for q in bundle["questions"]:
        category = str(q.get("category") or "General")
        topic = str(q.get("topic") or "General")
        tags = q.get("tags") or []
        if isinstance(tags, str):
            tags = [part.strip() for part in tags.split(",") if part.strip()]
        category_rows[category] = (category,)
        topic_rows.add((category, topic))
        question_rows.append((
            q["id"], category, str(q.get("questionType") or "MCQ").casefold(), topic,
            q.get("subTopic") or topic, q.get("difficulty") or "Medium", q["prompt"],
            _json_or_none(q.get("options") or []), q.get("correctAnswer"), q.get("answer"), q.get("explanation"),
            int(q.get("marks") or 1), float(q.get("negativeMarks") or 0), int(q.get("estimatedTime") or 90),
            _json_or_none(tags), "admin-question-bank-v1", _json_or_none(q.get("optionExplanations") or []), q.get("source"),
            q.get("provenance") or "AI-Generated Practice Question", q.get("verificationStatus"),
            q.get("reviewStatus") or "Pending Review", q.get("inputFormat"), q.get("outputFormat"),
            q.get("constraints"), q.get("sampleExplanation"), _json_or_none(q.get("testCases")),
            _json_or_none(q.get("referenceSolution")), q.get("timeComplexity"), q.get("spaceComplexity"),
            _json_or_none(q.get("supportedLanguages")), q.get("structuralStatus") or "Not Checked",
            q.get("answerStatus") or "Unverified", q.get("sourceStatus") or ("Repository Source Recorded" if q.get("source") else "Unverified"),
            q.get("expertReviewStatus") or "Pending", q.get("verificationEvidence"),
        ))

        role_name = str(q.get("role") or "").strip()
        if role_name:
            role_slug = slug(role_name)
            role_rows[role_slug] = (role_slug, role_name)
            role_link_rows.add((q["id"], role_slug, q.get("provenance") or "Source-Verified Practice Question", q.get("source")))

        for assoc in q.get("associations") or []:
            company = str(assoc.get("company") or "").strip()
            role = str(assoc.get("role") or "").strip()
            if not company or not role:
                continue
            company_slug, role_slug = slug(company), slug(role)
            company_rows[company_slug] = (company_slug, company)
            role_rows[role_slug] = (role_slug, role)
            company_role_rows.add((q["id"], company_slug, role_slug, assoc.get("recruitmentStage") or "General Practice", assoc.get("provenance") or q.get("provenance") or "AI-Generated Practice Question", assoc.get("source") or q.get("source")))

    question_sql = """INSERT INTO questions (
        id, category, question_type, topic, subtopic, difficulty, question, options,
        correct_option, answer, explanation, marks, negative_marks, estimated_time,
        tags, generator_version, option_explanations, source, provenance,
        verification_status, review_status, input_format, output_format,
        constraints_text, sample_explanation, test_cases, reference_solution,
        time_complexity, space_complexity, supported_languages, structural_status,
        answer_status, source_status, expert_review_status, verification_evidence
    ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
    ON CONFLICT(id) DO UPDATE SET
        category=excluded.category, question_type=excluded.question_type, topic=excluded.topic,
        subtopic=excluded.subtopic, difficulty=excluded.difficulty, question=excluded.question,
        options=excluded.options, correct_option=excluded.correct_option, answer=excluded.answer,
        explanation=excluded.explanation, tags=excluded.tags, option_explanations=excluded.option_explanations,
        source=excluded.source, provenance=excluded.provenance, verification_status=excluded.verification_status,
        review_status=CASE WHEN EXISTS (SELECT 1 FROM question_review_events ev WHERE ev.question_id=questions.id) THEN questions.review_status ELSE excluded.review_status END,
        input_format=excluded.input_format, output_format=excluded.output_format,
        constraints_text=excluded.constraints_text, sample_explanation=excluded.sample_explanation,
        test_cases=excluded.test_cases, reference_solution=excluded.reference_solution,
        time_complexity=excluded.time_complexity, space_complexity=excluded.space_complexity,
        supported_languages=excluded.supported_languages, generator_version=excluded.generator_version,
        structural_status=CASE WHEN EXISTS (SELECT 1 FROM question_review_events ev WHERE ev.question_id=questions.id) THEN questions.structural_status ELSE excluded.structural_status END,
        answer_status=CASE WHEN EXISTS (SELECT 1 FROM question_review_events ev WHERE ev.question_id=questions.id) THEN questions.answer_status ELSE excluded.answer_status END,
        source_status=CASE WHEN EXISTS (SELECT 1 FROM question_review_events ev WHERE ev.question_id=questions.id) THEN questions.source_status ELSE excluded.source_status END,
        expert_review_status=CASE WHEN EXISTS (SELECT 1 FROM question_review_events ev WHERE ev.question_id=questions.id) THEN questions.expert_review_status ELSE excluded.expert_review_status END,
        verification_evidence=CASE WHEN EXISTS (SELECT 1 FROM question_review_events ev WHERE ev.question_id=questions.id) THEN questions.verification_evidence ELSE excluded.verification_evidence END"""

    _execute_many(db, "INSERT INTO question_categories (name) VALUES (%s) ON CONFLICT(name) DO NOTHING", list(category_rows.values()))
    _execute_many(db, "INSERT INTO question_topics (category, topic) VALUES (%s,%s) ON CONFLICT(category, topic) DO NOTHING", sorted(topic_rows))
    _execute_many(db, "INSERT INTO question_companies (slug, name) VALUES (%s,%s) ON CONFLICT(slug) DO NOTHING", list(company_rows.values()))
    _execute_many(db, "INSERT INTO question_roles (slug, name) VALUES (%s,%s) ON CONFLICT(slug) DO NOTHING", list(role_rows.values()))
    _execute_many(db, question_sql, question_rows)
    _execute_many(db, "INSERT INTO question_role_links (question_id, role_slug, provenance, source) VALUES (%s,%s,%s,%s) ON CONFLICT(question_id, role_slug) DO NOTHING", sorted(role_link_rows))
    _execute_many(db, "INSERT INTO question_company_roles (question_id, company_slug, role_slug, recruitment_stage, provenance, source) VALUES (%s,%s,%s,%s,%s,%s) ON CONFLICT(question_id, company_slug, role_slug, recruitment_stage) DO NOTHING", sorted(company_role_rows))
    db.execute("DELETE FROM question_topics WHERE NOT EXISTS (SELECT 1 FROM questions q WHERE q.category=question_topics.category AND q.topic=question_topics.topic)")
    db.execute("DELETE FROM question_categories WHERE NOT EXISTS (SELECT 1 FROM questions q WHERE q.category=question_categories.name)")
    for category in CATEGORIES:
        db.execute("INSERT INTO question_categories (name) VALUES (%s) ON CONFLICT(name) DO NOTHING", (category,))
    return len(question_rows), len(company_role_rows)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--local-sqlite", action="store_true", help="use the existing local SQLite database")
    parser.add_argument("--local-sqlite-path", type=Path, help="Use an alternate, initialized SQLite database with --local-sqlite")
    parser.add_argument("--only-bundle", action="store_true", help="Import only --bundle and skip the built-in supplemental bundles")
    parser.add_argument("--bundle", type=Path, help=f"default: $QUESTION_BANK_DIR/{BUNDLE}")
    parser.add_argument("--coding-bundle", type=Path, help=f"default: $QUESTION_BANK_DIR/{CODING_BUNDLE}")
    parser.add_argument("--supplemental-bundle", type=Path, help=f"default: $QUESTION_BANK_DIR/{SUPPLEMENTAL_BUNDLE}")
    parser.add_argument("--company-bundle", type=Path, help=f"default: $QUESTION_BANK_DIR/{COMPANY_BUNDLE}")
    parser.add_argument("--company-based-bundle", type=Path, default=COMPANY_BASED_BUNDLE)
    parser.add_argument("--generated-bundle", type=Path, help=f"default: $QUESTION_BANK_DIR/{GENERATED_BUNDLE}")
    args = parser.parse_args()
    for option, name in (("bundle", BUNDLE), ("coding_bundle", CODING_BUNDLE), ("supplemental_bundle", SUPPLEMENTAL_BUNDLE),
                         ("company_bundle", COMPANY_BUNDLE), ("generated_bundle", GENERATED_BUNDLE)):
        if getattr(args, option) is None:
            setattr(args, option, bank_path(name))
    if not args.bundle.is_file():
        parser.error(f"question bundle not found: {args.bundle}")
    if args.local_sqlite_path is not None and not args.local_sqlite:
        parser.error("--local-sqlite-path requires --local-sqlite")
    sqlite_path = args.local_sqlite_path or LOCAL_DB
    if args.local_sqlite_path is not None and not sqlite_path.is_file():
        parser.error("--local-sqlite-path must point to an initialized SQLite database")
    bundle = json.loads(args.bundle.read_text(encoding="utf-8"))
    base_metadata = bundle.get("metadata") or {}
    source_batches = [{
        "batch_id": base_metadata.get("batch_id") or "admin-question-bank-main-v1",
        "source": str(base_metadata.get("source") or args.bundle.name),
        "attempted_count": int(base_metadata.get("source_count") or base_metadata.get("records_seen") or len(bundle["questions"])),
        "upserted_count": len(bundle["questions"]),
        "review_status": str(base_metadata.get("review_status") or "Pending Review"),
    }]
    base_ids = {str(q["id"]) for q in bundle["questions"]}
    supplemental_paths = () if args.only_bundle else (
        args.coding_bundle, args.supplemental_bundle, args.company_bundle, args.company_based_bundle, args.generated_bundle,
    )
    for additional_path in supplemental_paths:
        if additional_path.exists():
            additional = json.loads(additional_path.read_text(encoding="utf-8"))
            collision_ids = [q["id"] for q in additional["questions"] if str(q["id"]) in base_ids]
            if collision_ids:
                raise ValueError(f"{additional_path.name} contains colliding question IDs: {collision_ids[:5]}")
            bundle["questions"].extend(additional["questions"])
            base_ids.update(str(q["id"]) for q in additional["questions"])
            metadata = additional.get("metadata") or {}
            source_batches.append({
                "batch_id": metadata.get("batch_id") or additional_path.stem.replace("admin_", "") + "-v1",
                "source": str(metadata.get("source") or additional_path.name),
                "attempted_count": int(metadata.get("source_count") or metadata.get("records_seen") or len(additional["questions"])),
                "upserted_count": len(additional["questions"]),
                "review_status": str(metadata.get("review_status") or "Pending Review"),
            })
    sys.path.insert(0, str(BACKEND))

    if args.local_sqlite:
        from modules.assessment.api import SQLiteCursorAdapter
        connection = sqlite3.connect(sqlite_path)
        try:
            connection.row_factory = sqlite3.Row
            db = SQLiteCursorAdapter(connection)
            counts = import_bundle(db, bundle, source_batches)
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()
    else:
        import psycopg2
        from psycopg2.extras import RealDictCursor
        from modules.assessment.api import PostgresCursorAdapter

        load_dotenv(BACKEND / ".env", override=False)
        database_url = os.environ.get("DATABASE_URL")
        if not database_url:
            raise RuntimeError("DATABASE_URL is not configured; use --local-sqlite for local development")
        connection = psycopg2.connect(database_url, connect_timeout=8)
        try:
            db = PostgresCursorAdapter(connection.cursor(cursor_factory=RealDictCursor), connection)
            counts = import_bundle(db, bundle, source_batches)
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    print(f"Imported/upserted records: {counts[0]}")
    print(f"Company-role links processed: {counts[1]}")
    print(f"Bundle records: {len(bundle['questions'])}")


if __name__ == "__main__":
    main()
