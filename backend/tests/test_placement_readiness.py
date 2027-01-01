"""Placement Readiness Index (modules/readiness): scoring rules, settings, and who may see what. Synthetic data only."""
import copy
import json
import os
import uuid
from contextlib import closing

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app import app
from auth_fixtures import create_test_access_token
from modules.readiness import engine, service
from modules.readiness.defaults import default_settings
from modules.readiness.settings import Settings

client = TestClient(app)
WEIGHTS = default_settings()["weights"]


def _evidence(**changes):
    return {"tests": [], "quizzes": [], "solved": {}, "active_days": 0, "ever_active": False,
            "ai_interviews": [], "staff_interviews": [], "submitted": [], **changes}


def _test(section, credit, total=10, topic="", test_id="t1", day=1):
    return {"ended_at": f"2026-12-{day:02d}", "test_id": test_id, "section": section, "topic": topic, "total": total, "credit": credit}


def _skills(**scores):
    return {k: {"score": scores.get(k), "sources": [], "weak_topics": [], "pending": 0} for k in engine.SKILLS}


def _company(slug="tcs"):
    return next(c for c in default_settings()["companies"] if c["slug"] == slug)


# ── Skills ──────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("section, topic, skill", [
    ("Aptitude", "Percentages", "aptitude"), ("Aptitude", "Syllogisms", "reasoning"), ("Technical", "DBMS Normalization", "technical"),
    ("Verbal", "", "verbal"), ("Coding", "Linked List", "dsa"), ("Python", "List Comprehension", "programming"),
    ("Domain", "Machine Learning", "ai"), ("Domain", "SolidWorks", None), ("General", None, None),
])
def test_questions_count_towards_the_right_skill(section, topic, skill):
    assert engine.skill_for(section, topic) == skill


def test_a_student_with_nothing_is_not_evaluated_instead_of_zero():
    skills = engine.score_skills(_evidence())
    assert {s["score"] for s in skills.values()} == {None}
    index = engine.overall(skills, WEIGHTS)
    assert (index["score"], index["classification"], index["coverage"]) == (None, None, 0)
    company = engine.company_readiness(skills, _company())
    assert (company["score"], company["status"], company["meets_all"]) == (None, "Insufficient data", False)


def test_five_questions_are_needed_and_only_recent_ones_count():
    assert engine.score_skills(_evidence(tests=[_test("Aptitude", 4, total=4)]))["aptitude"]["score"] is None
    rows = [_test("Aptitude", 60, 60, test_id="new", day=9), _test("Aptitude", 0, 60, test_id="old", day=1)]
    assert engine.score_skills(_evidence(tests=rows))["aptitude"]["score"] == 100


def test_tests_outweigh_quizzes_and_quizzes_alone_are_capped():
    quiz = [{"topic": "quantitative-aptitude", "answered": 20, "correct": 20}]
    assert engine.score_skills(_evidence(quizzes=quiz))["aptitude"]["score"] == engine.QUIZ_ONLY_CAP
    both = engine.score_skills(_evidence(quizzes=quiz, tests=[_test("Aptitude", 5)]))["aptitude"]
    assert both["score"] == 60  # 80% of 50 and 20% of 100


def test_coding_score_uses_difficulty_and_stops_at_100():
    assert engine.coding_source({"easy": 10, "medium": 10})["score"] == 50
    assert engine.coding_source({"hard": 99})["score"] == 100
    assert engine.coding_source({}) is None


def test_weak_topics_are_named():
    rows = [_test("Technical", 1, 5, "Operating Systems"), _test("Technical", 5, 5, "DBMS")]
    assert engine.score_skills(_evidence(tests=rows))["technical"]["weak_topics"] == [
        {"topic": "Operating Systems", "accuracy": 20, "questions": 5}]


def test_unreviewed_entries_earn_nothing():
    items = [{"kind": "project", "status": "pending", "score": None}]
    skill = engine.score_skills(_evidence(submitted=items))["projects"]
    assert (skill["score"], skill["pending"]) == (None, 1)
    items += [{"kind": "project", "status": "verified", "score": s} for s in (80, 60, 10)]
    assert engine.score_skills(_evidence(submitted=items))["projects"]["score"] == 70  # the best two


def test_ai_and_staff_interviews_stay_apart_and_ai_never_judges_confidence():
    marks = [{"name": "Correctness", "score": 4, "out_of": 5}, {"name": "Clear explanation", "score": 1, "out_of": 2}]
    ai = [{"type": "technical", "overall": 50, "questions": [{"marks": marks, "score": 5}]}]
    result = engine.ai_interview(ai)
    assert result["criteria"] == {"technical_accuracy": 80, "communication": 50}
    staff = [{"criteria": {"communication": 90, "confidence": 70, "technical_accuracy": 80}}]
    skills = engine.score_skills(_evidence(ai_interviews=ai, staff_interviews=staff))
    assert {s["kind"]: s["checked_by"] for s in skills["interview"]["sources"]} == {"staff": "staff", "ai_interview": "ai"}
    assert skills["interview"]["score"] == 68  # 60% of 80 and 40% of 50


# ── Overall and company ─────────────────────────────────────────────────────

def test_default_weights_match_the_specification():
    assert WEIGHTS == {"dsa": 20, "technical": 15, "aptitude": 10, "projects": 10, "ai": 5, "communication": 10,
                       "interview": 10, "experience": 10, "consistency": 5, "profile": 5}


def test_overall_is_weighted_not_a_plain_average():
    index = engine.overall(_skills(dsa=90, programming=90, technical=50, aptitude=50, reasoning=50), WEIGHTS)
    assert index["score"] == round((90 * 20 + 50 * 15 + 50 * 10) / 45)
    assert index["coverage"] == 45


def test_no_overall_score_below_the_minimum_coverage():
    index = engine.overall(_skills(technical=95, aptitude=95), WEIGHTS)
    assert (index["score"], index["coverage"]) == (None, 25)


@pytest.mark.parametrize("score, label", [(100, "Excellent"), (90, "Excellent"), (89, "Strong"), (75, "Strong"), (74, "Developing"),
                                          (60, "Developing"), (59, "Below average"), (40, "Below average"), (39, "Critical"), (0, "Critical")])
def test_classification_boundaries(score, label):
    assert engine.overall(_skills(**dict.fromkeys(engine.SKILLS, score)), WEIGHTS)["classification"] == label


def test_strength_in_one_skill_does_not_hide_a_gap_in_another():
    company = _company()
    required = {k: rule["required"] for k, rule in company["benchmarks"].items()}
    exact = engine.company_readiness(_skills(**required), company)
    assert (exact["score"], exact["meets_all"], exact["status"]) == (100, True, "Strong")
    lopsided = engine.company_readiness(_skills(**{**dict.fromkeys(required, 100), "aptitude": 30}), company)
    assert lopsided["score"] == 85  # under half of the aptitude benchmark earns none of its 15
    assert (lopsided["status"], lopsided["meets_all"]) == ("Developing", False)
    slightly = engine.company_readiness(_skills(**{**required, "aptitude": 70}), company)
    assert (slightly["score"], slightly["status"]) == (98, "Strong")  # 2 * 70 / 75 - 1 = 87% of 15


def test_levels_and_gaps_against_a_benchmark():
    required = {k: rule["required"] for k, rule in _company()["benchmarks"].items()}
    result = engine.company_readiness(_skills(**{**required, "aptitude": 65, "dsa": 44, "technical": 66}), _company())
    found = {c["skill"]: (c["gap"], c["level"]) for c in result["criteria"]}
    assert found["aptitude"] == (-10, "close")
    assert found["dsa"] == (-11, "below")
    assert found["technical"] == (1, "above")


def test_one_missing_skill_means_insufficient_data():
    scores = {k: 100 for k in engine.BENCHMARK_SKILLS if k != "projects"}
    result = engine.company_readiness(_skills(**scores), _company())
    assert (result["status"], result["missing"], result["complete"]) == ("Insufficient data", ["Projects and development"], False)


def test_almost_meeting_a_benchmark_is_never_shown_as_100():
    required = {k: rule["required"] for k, rule in _company()["benchmarks"].items()}
    result = engine.company_readiness(_skills(**{**required, "projects": required["projects"] - 1}), _company())
    assert (result["score"], result["meets_all"]) == (99, False)
    assert [s["skill"] for s in engine.company_steps(_skills(**required), result)] == ["projects"]


# ── Settings ────────────────────────────────────────────────────────────────

def test_default_companies_are_valid_sourced_and_not_called_official():
    settings = Settings(**default_settings())
    assert len(settings.companies) == 12
    for company in settings.companies:
        assert not company.verified and "Not an official cutoff" in company.source
        assert company.links and company.process


@pytest.mark.parametrize("change", [
    lambda s: s["weights"].update(dsa=21),
    lambda s: s["weights"].pop("ai"),
    lambda s: s["companies"][0]["benchmarks"]["dsa"].update(weight=50),
    lambda s: s["companies"][0]["benchmarks"]["dsa"].update(required=101),
    lambda s: s["companies"][0]["benchmarks"].update(magic={"required": 1, "weight": 1}),
    lambda s: s["companies"][0].update(verified=True, source=" "),
    lambda s: s["companies"][0].update(links=["javascript:alert(1)"]),
    lambda s: s["companies"].append(copy.deepcopy(s["companies"][0])),
])
def test_bad_settings_are_refused(change):
    settings = default_settings()
    change(settings)
    with pytest.raises(ValidationError):
        Settings(**settings)


# ── Access ──────────────────────────────────────────────────────────────────

STUDENT = {"Authorization": f"Bearer {create_test_access_token('SYNPRI0001', 's1@example.test', 'student')}"}
ADMIN = {"Authorization": f"Bearer {create_test_access_token('admin-1', 'admin@example.test', 'admin')}"}
MINE = [("GET", "/me"), ("PUT", "/me/target"), ("GET", "/me/history"), ("GET", "/me/interviews"), ("GET", "/me/evidence"),
        ("POST", "/me/evidence"), ("DELETE", "/me/evidence/x")]
STAFF = [("GET", "/admin/students"), ("POST", "/admin/recalculate"), ("GET", "/admin/students/x"), ("POST", "/admin/students/x/interviews"),
         ("GET", "/admin/evidence"), ("POST", "/admin/evidence/x/review"), ("GET", "/admin/settings"), ("GET", "/admin/settings/1"),
         ("PUT", "/admin/settings")]


@pytest.mark.parametrize("method, path", MINE + STAFF)
def test_every_route_needs_a_sign_in(method, path):
    assert client.request(method, f"/api/readiness{path}", json={}).status_code == 401


@pytest.mark.parametrize("method, path", STAFF)
def test_students_cannot_use_staff_routes(method, path):
    assert client.request(method, f"/api/readiness{path}", json={}, headers=STUDENT).status_code == 403


def test_a_student_only_ever_gets_their_own_record(monkeypatch):
    asked = []
    monkeypatch.setattr(service, "student_view", lambda key, email, refresh=False: asked.append((key, email)) or {})
    assert client.get("/api/readiness/me", params={"key": "SYNPRI0002"}, headers=STUDENT).status_code == 200
    assert asked == [("SYNPRI0001", "s1@example.test")]


def test_a_missing_database_is_a_503_not_a_score():
    assert client.get("/api/readiness/me", headers=STUDENT).status_code == 503


@pytest.mark.parametrize("body", [
    {"kind": "project", "title": "My app", "link": "javascript:alert(1)"},
    {"kind": "project", "title": "My app", "description": "short"},
    {"kind": "project", "title": "My app", "link": "https://example.test", "score": 100},
])
def test_a_student_cannot_submit_unsafe_or_self_scored_entries(body):
    assert client.post("/api/readiness/me/evidence", json=body, headers=STUDENT).status_code == 422


# ── The whole path on PostgreSQL ────────────────────────────────────────────

@pytest.fixture
def pg(monkeypatch):
    if os.environ.get("RUN_POSTGRES_INTEGRATION") != "1" or not os.environ.get("TEST_POSTGRES_URL"):
        pytest.skip("Requires native PostgreSQL")
    import psycopg2

    from config import settings
    from db_pool import close_pool
    from migrations.run_migration import apply_migrations
    from modules.assessment import db as assessment_db

    url = os.environ["TEST_POSTGRES_URL"]
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    monkeypatch.setattr("db_pool.DB_URL", url)
    monkeypatch.setattr(assessment_db, "DB_URL", url)
    close_pool()
    with closing(psycopg2.connect(url)) as conn:
        conn.autocommit = True
        with conn.cursor() as cur:  # proves the rollback too
            cur.execute(open(os.path.join(os.path.dirname(__file__), "..", "migrations", "028_rollback_placement_readiness.sql")).read())
            cur.execute("CREATE TABLE IF NOT EXISTS _migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT NOW())")
            cur.execute("DELETE FROM _migrations WHERE filename = '028_placement_readiness.sql'")
        conn.autocommit = False
        apply_migrations(conn)
        conn.autocommit = True
        with conn.cursor() as cur:
            yield cur
    close_pool()


def _student(cur):
    key = f"SYNPRI{uuid.uuid4().hex[:8].upper()}"
    email = f"{key.lower()}@example.test"
    cur.execute("INSERT INTO users (id, roll_number, name, email, role) VALUES (%s, %s, 'Synthetic', %s, 'student')", (key, key, email))
    return key, {"Authorization": f"Bearer {create_test_access_token(key, email, 'student')}"}


def _sit(cur, key, test_id, right, published=None, status="completed"):
    session = str(uuid.uuid4())
    cur.execute("INSERT INTO test_sessions (session_id, test_id, student_name, student_roll_number, status, percentage, start_time, end_time) "
                "VALUES (%s, %s, 'Synthetic', %s, %s, %s, NOW(), NOW())", (session, test_id, key, status, right * 10))
    for n in range(10):
        cur.execute("INSERT INTO question_responses (session_id, question_id, section, topic, is_correct) VALUES (%s, %s, 'Aptitude', 'Percentages', %s)",
                    (session, f"q{n}", n < right))
    if published is not None:
        cur.execute("INSERT INTO trainer_tests (test_id, title, role_name, total_time, total_score, test_data, status, owner_id) "
                    "VALUES (%s, 'Synthetic test', 'Synthetic', 10, 10, %s, 'Published', 'synthetic')",
                    (test_id, json.dumps({"resultsPublished": published})))


def _skill(view, key):
    return next(s for s in view["skills"] if s["key"] == key)


def test_unreleased_marks_never_reach_the_student(pg):
    key, me = _student(pg)
    hidden = f"scheduled-{uuid.uuid4().hex}"
    _sit(pg, key, hidden, 9, published=False)
    _sit(pg, key, f"cheat-{uuid.uuid4().hex}", 10, status="disqualified")
    view = client.get("/api/readiness/me", headers=me).json()
    assert _skill(view, "aptitude")["score"] is None
    assert client.get("/api/readiness/me/history", headers=me).json()["unreleased_tests"] == 1
    pg.execute("UPDATE trainer_tests SET test_data = %s WHERE test_id = %s", (json.dumps({"resultsPublished": True}), hidden))
    view = client.get("/api/readiness/me?refresh=true", headers=me).json()
    assert _skill(view, "aptitude")["score"] == 90


def test_evidence_review_target_and_history(pg):
    key, me = _student(pg)
    _, other = _student(pg)
    entry = client.post("/api/readiness/me/evidence", headers=me,
                        json={"kind": "project", "title": "Synthetic app", "link": "https://example.test/app"}).json()
    assert entry["status"] == "pending"
    path = f"/api/readiness/me/evidence/{entry['evidence_id']}"
    assert client.delete(path, headers=other).status_code == 404
    assert client.get("/api/readiness/me/evidence", headers=other).json() == {"items": []}
    assert _skill(client.get("/api/readiness/me", headers=me).json(), "projects")["score"] is None

    queue = client.get("/api/readiness/admin/evidence", headers=ADMIN).json()["items"]
    assert entry["evidence_id"] in [e["evidence_id"] for e in queue]
    review = f"/api/readiness/admin/evidence/{entry['evidence_id']}/review"
    assert client.post(review, json={"accepted": True}, headers=ADMIN).status_code == 422
    assert client.post(review, json={"accepted": True, "score": 80}, headers=ADMIN).status_code == 204
    interview = {"criteria": {"communication": 80, "confidence": 60, "technical_accuracy": 70}, "notes": "Synthetic"}
    assert client.post(f"/api/readiness/admin/students/{key}/interviews", json=interview, headers=ADMIN).status_code == 204
    view = client.get("/api/readiness/me", headers=me).json()
    assert (_skill(view, "projects")["score"], _skill(view, "interview")["score"]) == (80, 70)
    marks = {c["key"]: (c["ai"], c["staff"]) for c in client.get("/api/readiness/me/interviews", headers=me).json()["criteria"]}
    assert marks["confidence"] == (None, 60)

    assert client.put("/api/readiness/me/target", json={"company": "nobody"}, headers=me).status_code == 404
    assert client.put("/api/readiness/me/target", json={"company": "tcs"}, headers=me).status_code == 204
    view = client.get("/api/readiness/me", headers=me).json()
    assert view["target"] == "tcs" and view["next_steps"][0]["skill"] in engine.BENCHMARK_SKILLS

    pg.execute("INSERT INTO pri_snapshots (student_key, day, version_id, overall, coverage, skills, companies) "
               "SELECT student_key, day - 40, version_id, 41, 60, skills, companies FROM pri_snapshots WHERE student_key = %s", (key,))
    history = client.get("/api/readiness/me/history", headers=me).json()["points"]
    assert [p["overall"] for p in history] == [41, None]

    roster = client.get("/api/readiness/admin/students", headers=ADMIN).json()
    row = next(s for s in roster["students"] if s["key"] == key)
    assert row["target"] == "tcs" and row["skills"]["projects"] == 80
    assert client.get(f"/api/readiness/admin/students/{key}", headers=ADMIN).json()["student"]["key"] == key


def test_raising_a_benchmark_does_not_look_like_a_student_getting_worse(pg):
    key, me = _student(pg)
    _sit(pg, key, f"open-{uuid.uuid4().hex}", 6)
    client.get("/api/readiness/me", headers=me)
    pg.execute("INSERT INTO pri_snapshots (student_key, day, version_id, overall, coverage, skills, companies) "
               "SELECT student_key, day - 40, version_id, 50, 60, skills, companies FROM pri_snapshots WHERE student_key = %s", (key,))
    now = client.get("/api/readiness/admin/settings", headers=ADMIN).json()
    tcs = next(c for c in now["settings"]["companies"] if c["slug"] == "tcs")
    tcs["benchmarks"] = {"aptitude": {"required": 90, "weight": 100}}
    body = {"base_version": now["version_id"], "settings": now["settings"]}
    assert client.put("/api/readiness/admin/settings", json=body, headers=ADMIN).status_code == 200
    company = next(c for c in client.get("/api/readiness/me", headers=me).json()["companies"] if c["slug"] == "tcs")
    assert (company["score"], company["change"]) == (33, 0)


def test_settings_are_versioned_and_a_stale_edit_is_refused(pg):
    first = client.get("/api/readiness/admin/settings", headers=ADMIN).json()
    changed = copy.deepcopy(first["settings"])
    changed["companies"] = [c for c in changed["companies"] if c["slug"] == "tcs"]
    body = {"base_version": first["version_id"], "note": "Only TCS", "settings": changed}
    assert client.put("/api/readiness/admin/settings", json=body, headers=ADMIN).status_code == 200
    assert client.put("/api/readiness/admin/settings", json=body, headers=ADMIN).status_code == 409
    now = client.get("/api/readiness/admin/settings", headers=ADMIN).json()
    assert [v["note"] for v in now["versions"]] == ["Only TCS", "Starting estimates"]
    old = client.get(f"/api/readiness/admin/settings/{first['version_id']}", headers=ADMIN).json()
    assert len(old["settings"]["companies"]) == 12
    _, me = _student(pg)
    assert [c["slug"] for c in client.get("/api/readiness/me", headers=me).json()["companies"]] == ["tcs"]


def test_recalculating_everyone_matches_the_students_own_view(pg):
    key, me = _student(pg)
    _sit(pg, key, f"open-{uuid.uuid4().hex}", 7)
    assert client.post("/api/readiness/admin/recalculate", headers=ADMIN).json()["students"] >= 1
    row = next(s for s in client.get("/api/readiness/admin/students", headers=ADMIN).json()["students"] if s["key"] == key)
    assert row["skills"]["aptitude"] == 70 == _skill(client.get("/api/readiness/me", headers=me).json(), "aptitude")["score"]
