from test_analytics_integrity_durability import _db_rows, _student_headers, receipt_env
from modules.practice.receipts import PRACTICE_EXAMPLES_SCOPE, record_execution_attempt


def test_progress_preserves_a_previously_solved_result(receipt_env):
    client, db_file = receipt_env
    principal = "00000000-0000-4000-8000-000000000500"
    headers = _student_headers(principal, "24E51A0515")
    for code, verdict, passed in (("print(2)", "examples_passed", 2), ("print(1)", "examples_failed", 0)):
        receipt = record_execution_attempt(
            principal_id=principal, problem_id="2", language="python", code=code,
            verification_scope=PRACTICE_EXAMPLES_SCOPE, verdict=verdict, passed=passed, total=2,
        )
        result = client.post("/api/analytics/top100-progress", headers=headers, json={
            "problem_id": "2", "code": code, "execution_attempt_id": receipt["execution_attempt_id"],
        })
        assert result.status_code == 201
    assert _db_rows(db_file, "SELECT status, best_verdict, attempts FROM top100_progress") == [
        ("solved", "examples_passed", 2),
    ]
    assert _db_rows(db_file, "SELECT COUNT(*) FROM coding_submissions") == [(2,)]
