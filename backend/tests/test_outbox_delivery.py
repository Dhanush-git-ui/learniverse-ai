"""LV2-015/016: failed result syncs are retried, and stranded items are reclaimed."""
from datetime import datetime, timedelta, timezone
import sqlite3
from unittest.mock import patch

import pytest

from modules.college_sync import cdc as cdc_integration
from modules.college_sync import outbox as outbox_service


@pytest.fixture
def outbox(tmp_path, monkeypatch):
    db = tmp_path / "outbox.db"
    monkeypatch.setenv("OUTBOX_DB_PATH", str(db))
    monkeypatch.setenv("DATABASE_URL", "")
    monkeypatch.setenv("ENV", "development")
    return db


def _row(db):
    with sqlite3.connect(db) as conn:
        return conn.execute("SELECT status, attempts, next_attempt_at FROM submission_outbox WHERE event_type='cdc_sync'").fetchone()


class _Resp:
    def __init__(self, code):
        self.status_code = code


def _enable_sync(monkeypatch):
    monkeypatch.setattr(cdc_integration.settings, "CDC_SYNC_ENABLED", True)
    monkeypatch.setattr(cdc_integration.settings, "CDC_HITAM_WEBHOOK_URL", "https://cdc.example.test/hook")


def test_rejected_sync_is_retried_not_marked_done(outbox, monkeypatch):
    _enable_sync(monkeypatch)
    outbox_service.enqueue_post_submit_events(session_id="s-1", sub_record={"roll_number": "R1", "percentage": 50})
    with patch("modules.college_sync.cdc.requests.post", return_value=_Resp(500)), \
         patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
        outbox_service.reconcile_pending_outbox()
    assert _row(outbox)[0] == "retry"


def test_successful_sync_is_completed(outbox, monkeypatch):
    _enable_sync(monkeypatch)
    outbox_service.enqueue_post_submit_events(session_id="s-2", sub_record={"roll_number": "R2", "percentage": 50})
    with patch("modules.college_sync.cdc.requests.post", return_value=_Resp(200)), \
         patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
        outbox_service.reconcile_pending_outbox()
    assert _row(outbox)[0] == "completed"


def test_sync_is_off_by_default_without_a_secret(monkeypatch):
    import config
    monkeypatch.delenv("CDC_SYNC_ENABLED", raising=False)
    monkeypatch.delenv("CDC_API_SECRET_KEY", raising=False)
    assert config.Settings().CDC_SYNC_ENABLED is False
    monkeypatch.setenv("CDC_SYNC_ENABLED", "true")
    monkeypatch.setenv("CDC_API_SECRET_KEY", "")
    assert config.Settings().CDC_SYNC_ENABLED is False


def test_item_stranded_in_processing_is_reclaimed_after_its_lease(outbox, monkeypatch):
    monkeypatch.setattr(cdc_integration.settings, "CDC_SYNC_ENABLED", False)
    outbox_service.enqueue_post_submit_events(session_id="s-3", sub_record={"roll_number": "R3"})
    expired = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
    with sqlite3.connect(outbox) as conn:
        conn.execute("UPDATE submission_outbox SET status='processing', next_attempt_at=?", (expired,))
    with patch("modules.college_sync.cdc.save_to_bulk_test_table", return_value=True):
        outbox_service.reconcile_pending_outbox()
    assert _row(outbox)[0] == "completed"


def test_item_still_inside_its_lease_is_left_alone(outbox, monkeypatch):
    outbox_service.enqueue_post_submit_events(session_id="s-4", sub_record={"roll_number": "R4"})
    future = (datetime.now(timezone.utc) + timedelta(minutes=5)).isoformat()
    with sqlite3.connect(outbox) as conn:
        conn.execute("UPDATE submission_outbox SET status='processing', next_attempt_at=?", (future,))
    assert outbox_service.reconcile_pending_outbox()["processed"] == 0
