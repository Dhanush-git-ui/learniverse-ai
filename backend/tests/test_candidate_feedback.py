"""LV2-019: simultaneous exit feedback is stored safely in the database."""
from concurrent.futures import ThreadPoolExecutor
import sqlite3

from test_assessment_recovery import ROLL, assessment, post  # noqa: F401  (fixture)


def test_simultaneous_feedback_is_all_kept(assessment):
    client, path = assessment
    attempt = post(client, "start", roll_number=ROLL).json()

    def send(i):
        return client.post("/api/assessment/feedback", json={
            "attempt_id": attempt["attempt_id"], "rating": 1 + i % 5, "tags": ["clear"], "comments": f"note {i}",
        }).status_code

    with ThreadPoolExecutor(max_workers=8) as pool:
        assert set(pool.map(send, range(16))) == {200}
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM candidate_feedback WHERE roll_number=?", (ROLL,)).fetchone() == (16,)
