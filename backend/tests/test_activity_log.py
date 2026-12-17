"""Student activity log: the client endpoint and the best-effort writer."""
import sys
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import app as app_module
from modules.analytics import activity
from auth_fixtures import create_test_access_token

client = TestClient(app_module.app)


def _student_headers():
    token = create_test_access_token("23E51A0501", email="s@example.com")
    return {"Authorization": f"Bearer {token}"}


def test_event_requires_sign_in():
    response = client.post("/api/analytics/event", json={"event_type": "page_view"})
    assert response.status_code == 401


def test_event_rejects_unknown_type():
    response = client.post("/api/analytics/event", json={"event_type": "drop_table"},
                           headers=_student_headers())
    assert response.status_code == 422


def test_event_is_recorded_under_the_token_identity():
    calls = []
    with patch.object(activity, "record_activity", side_effect=lambda *a, **k: calls.append((a, k)) or True):
        response = client.post("/api/analytics/event", headers=_student_headers(), json={
            "event_type": "study_goal_set", "details": {"company": "tcs"},
        })
    assert response.status_code == 201
    (args, kwargs), = calls
    assert args[:3] == ("23E51A0501", "study_goal_set", {"company": "tcs"})
    assert kwargs["role"] == "student"


def test_record_activity_without_database_is_a_quiet_no_op():
    assert activity.record_activity("23E51A0501", "page_view", {"path": "/"}) is False


def test_activity_identity_ignores_service_and_guest_calls():
    class Req:
        def __init__(self, headers):
            self.headers = headers
    assert activity.activity_identity(Req({})) is None
    assert activity.activity_identity(Req({"Authorization": "Bearer not-a-token"})) is None
    assert activity.activity_identity(Req(_student_headers())) == ("23E51A0501", "student")
