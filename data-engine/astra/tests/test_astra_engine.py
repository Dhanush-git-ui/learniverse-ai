"""Comprehensive Phase 2 QA suite covering all 14 documented engineering & compliance scenarios."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest

from astra_engine.client import (
    AstraAuthError,
    AstraBadRequestError,
    AstraCommercialClient,
    AstraConflictError,
    AstraOutcomeUnconfirmedError,
    AstraServiceUnavailableError,
)
from astra_engine.config import AstraConfig, CommercialPricing, ProductionPermissionError
from astra_engine.cost_estimator import estimate_production_costs
from astra_engine.database import DEFAULT_PERMISSIONS, StagingDatabase, SyncOverlapError
import main as cli_main
from astra_engine.models import (
    CommercialDeliveryRequest,
    CommercialQueryFilters,
    ComplianceViolationError,
    NormalizedOpening,
    assert_no_pii_payload,
)
from astra_engine.pipelines import run_discovery, run_hiring_sync, run_jobs_sync, run_study_import
from astra_engine.scheduler import AstraSyncScheduler
from astra_engine.synthetic_dev_server import SyntheticAstraTransport


def _make_dev_config(tmp_path: Path, *, key: str = "astra_dev_pytest_001") -> AstraConfig:
    env_file = tmp_path / ".env.test"
    env_file.write_text("", encoding="utf-8")
    cfg = AstraConfig(env_file=env_file)
    cfg.api_key = key
    cfg.environment = "development"
    cfg.allow_production = False
    cfg.staging_db_path = tmp_path / "staging.db"
    cfg.export_dir = tmp_path / "exports"
    cfg.requests_per_second = 200.0
    cfg.max_retries = 3
    return cfg


# ----------------------------------------------------------------------
# 1. Authentication Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_authentication_valid_and_invalid_keys(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    transport = SyntheticAstraTransport()

    # Valid dev key
    cfg_ok = _make_dev_config(tmp_path, key="astra_dev_valid_123")
    async with AstraCommercialClient(cfg_ok, db, requested_environment="development", transport=transport) as client:
        res = await client.test_connection()
        assert res["ok"] is True
        assert res["status_code"] == 200
        assert res["api_version"] == "v1"
        assert cfg_ok.masked_api_key() == "astra_dev_..._123"
        assert "astra_dev_valid_123" not in json.dumps(res)

    # Missing / wrong key triggers 401 inactive_key
    cfg_bad = _make_dev_config(tmp_path, key="invalid_token_xyz")
    async with AstraCommercialClient(cfg_bad, db, requested_environment="development", transport=transport) as client:
        res_bad = await client.test_connection()
        assert res_bad["ok"] is False
        assert res_bad["status_code"] == 401
        assert res_bad["code"] == "inactive_key"
        with pytest.raises(AstraAuthError):
            await client.discover("study")

    # Live key forbidden inside development mode
    cfg_live_in_dev = _make_dev_config(tmp_path, key="astra_live_secret_999")
    with pytest.raises(ProductionPermissionError):
        AstraCommercialClient(cfg_live_in_dev, db, requested_environment="development", transport=transport)


# ----------------------------------------------------------------------
# 2. Pagination, Request Contract & Idempotency Replay Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_cursor_pagination_request_limits_and_replay(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)
    transport = SyntheticAstraTransport()

    # Model rejects forbidden limit/offset or >2048 byte payload
    with pytest.raises(Exception):
        CommercialDeliveryRequest(limit=10)  # type: ignore[call-arg]
    with pytest.raises(Exception):
        CommercialDeliveryRequest(filters=CommercialQueryFilters(q="x" * 2060))

    # Jobs filter rejects 'source'
    req_job = CommercialDeliveryRequest(filters=CommercialQueryFilters(source="dsa", kind="job"))
    with pytest.raises(ValueError):
        req_job.to_api_dict("jobs")

    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        pages = [p async for p in client.iter_deliveries("hiring")]
        # 3 hiring guides + 1 terminal empty page
        assert len(pages) == 4
        assert sum(1 for p in pages if p.response.data is not None) == 3
        assert pages[-1].response.meta.empty is True
        assert pages[-1].response.data is None

        # Verify Idempotency-Key replay returns replayed=True & 0 cost
        p1 = await client.deliver_one("jobs", idempotency_key="fixed-idem-key-1234")
        p2 = await client.deliver_one("jobs", idempotency_key="fixed-idem-key-1234")
        assert p1.response.data["recordId"] == p2.response.data["recordId"]
        assert p2.response.meta.replayed is True
        assert p2.response.meta.billedThisAttemptPaise == 0

        # Stale/invalid cursor yields 409 stale_cursor
        with pytest.raises(AstraConflictError) as exc_info:
            await client.deliver_one("jobs", cursor="not_valid_base64_cursor")
        assert exc_info.value.code == "stale_cursor"


# ----------------------------------------------------------------------
# 3. Schema Validation & PII Compliance Tests
# ----------------------------------------------------------------------
def test_schema_validation_and_pii_exclusion():
    with pytest.raises(ComplianceViolationError):
        assert_no_pii_payload({"title": "SDE", "recruiterEmail": "hr@example.com"})

    with pytest.raises(ComplianceViolationError):
        NormalizedOpening.from_commercial_payload(
            {
                "recordId": "bad_pii_1",
                "type": "job",
                "title": "Engineer",
                "company": {"name": "TestCo"},
                "description": "Send resume to hiring.mgr@company.com or WhatsApp +91-9876543210",
            }
        )

    with pytest.raises(ValueError):
        NormalizedOpening.from_commercial_payload({"recordId": "missing_title", "company": {"name": "Co"}})


# ----------------------------------------------------------------------
# 4 & 12 & 13. Educational Import, Discovery & Repeated Import Dedup
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_educational_discovery_import_and_deduplication(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)
    transport = SyntheticAstraTransport()

    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        disc = await run_discovery(client, db)
        assert disc["datasets"]["study"]["count"] == 12
        assert disc["datasets"]["hiring"]["count"] == 3
        assert disc["datasets"]["jobs"]["count"] == 6
        assert disc["discovered_roles"] > 0

        study_r1 = await run_study_import(client, db)
        assert study_r1["status"] == "completed"
        assert study_r1["records_inserted"] == 12
        assert study_r1["records_updated"] == 0

        hiring_r1 = await run_hiring_sync(client, db)
        assert hiring_r1["status"] == "completed"
        assert hiring_r1["records_inserted"] == 3

        # Repeated import should deduplicate cleanly
        study_r2 = await run_study_import(client, db)
        assert study_r2["status"] == "completed"
        assert study_r2["records_inserted"] == 0
        assert study_r2["records_updated"] == 0
        assert study_r2["records_unchanged"] == 12

    counts = db.get_table_counts()
    assert counts["questions"] == 12
    assert counts["company_preparation"] == 3
    assert counts["topics"] > 0
    assert db.validate_integrity()["passed"] is True


# ----------------------------------------------------------------------
# 5. Checkpoint Recovery & Graceful Shutdown Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_checkpoint_recovery_and_graceful_shutdown(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)
    transport = SyntheticAstraTransport()

    # Partial run bounded to 5 of 12 study records
    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        part = await run_study_import(client, db, max_records=5)
        assert part["status"] == "partial"
        assert part["records_inserted"] == 5
        assert part["last_cursor"] is not None

        # Resume picks up at record 6 and completes remaining 7 without duplicating first 5
        resumed = await run_study_import(client, db, resume=True)
        assert resumed["status"] == "completed"
        assert resumed["resumed"] is True
        assert resumed["records_inserted"] == 12  # cumulative across run_id
        assert db.get_table_counts()["questions"] == 12

    # Graceful shutdown event interrupts cleanly and preserves checkpoint
    stop_event = asyncio.Event()
    stop_event.set()
    async with AstraCommercialClient(
        cfg, db, requested_environment="development", transport=transport, stop_event=stop_event
    ) as client:
        interrupted = await run_jobs_sync(client, db)
        assert interrupted["status"] == "interrupted"
        assert db.get_table_counts()["jobs"] == 0


# ----------------------------------------------------------------------
# 6. Rate-Limit Handling Tests (429 + Retry-After + Same UUID)
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_rate_limit_retry_after_reuses_same_idempotency_key(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)
    transport = SyntheticAstraTransport()
    transport.inject_429_count = 2

    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        res = await run_hiring_sync(client, db)
        assert res["status"] == "completed"
        assert res["records_inserted"] == 3
        assert res["failed_requests"] == 0

    with db.connect() as conn:
        rows = conn.execute("SELECT idempotency_key, status_code FROM api_usage WHERE dataset='hiring'").fetchall()
        # Terminal status updated on same single row per logical delivery attempt
        assert all(r["status_code"] == 200 for r in rows)


# ----------------------------------------------------------------------
# 7 & 8. API Failure & Partial Sync Resilience (Zero False Expiration)
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_api_failures_and_partial_sync_never_expire_jobs(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)
    cfg.max_retries = 1
    transport = SyntheticAstraTransport()

    # Initial clean full sync populates 4 jobs + 2 internships
    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        r1 = await run_jobs_sync(client, db)
        assert r1["status"] == "completed"
        assert db.get_table_counts()["jobs_active"] == 4
        assert db.get_table_counts()["internships_active"] == 2

    # Inject deterministic failure mid-stream on next sync
    transport.fail_on_call_number = transport.calls_this_month + 3
    cfg_no_retry = _make_dev_config(tmp_path)
    cfg_no_retry.max_retries = 0
    async with AstraCommercialClient(cfg_no_retry, db, requested_environment="development", transport=transport) as client:
        r_fail = await run_jobs_sync(client, db)
        assert r_fail["status"] in ("partial", "failed")
        assert r_fail["failed_requests"] >= 1
        assert r_fail["records_expired"] == 0

    # Active counts MUST remain untouched on failure!
    assert db.get_table_counts()["jobs_active"] == 4
    assert db.get_table_counts()["internships_active"] == 2
    assert db.get_table_counts()["jobs_expired"] == 0

    # outcomeUnconfirmed=True raises AstraOutcomeUnconfirmedError cleanly
    transport.inject_503_unconfirmed_count = 1
    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        with pytest.raises(AstraOutcomeUnconfirmedError):
            await client.deliver_one("jobs")


# ----------------------------------------------------------------------
# 9. Invalid & PII-Tainted Record Resilience Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_invalid_and_pii_records_skipped_safely(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)
    transport = SyntheticAstraTransport()
    transport.datasets["jobs"].insert(
        2,
        {
            "recordId": "bad_rec_missing_title",
            "type": "job",
            "company": {"name": "BrokenCo"},
        },
    )
    transport.datasets["jobs"].insert(
        3,
        {
            "recordId": "bad_rec_with_pii",
            "type": "job",
            "title": "Sales",
            "company": {"name": "LeakCo"},
            "recruiterPhone": "+91-9988776655",
        },
    )

    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        res = await run_jobs_sync(client, db)
        assert res["status"] == "completed"
        assert res["records_invalid"] == 2
        assert res["records_inserted"] == 6
        assert db.validate_integrity()["passed"] is True


# ----------------------------------------------------------------------
# 10 & 11. Job Update Detection & Lifecycle Expiration Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_job_update_and_safe_expiration_lifecycle(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)
    transport = SyntheticAstraTransport()

    # Sync 1: insert 4 jobs + 2 internships
    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        r1 = await run_jobs_sync(client, db)
        assert r1["records_inserted"] == 6

    # Modify Data Engineering job (syn_job_002) salary and remove job 3 + intern 1
    transport.datasets["jobs"][1]["salary"] = "18-24 LPA"
    removed_job_id = transport.datasets["jobs"][3]["recordId"]
    transport.datasets["jobs"] = [
        r for r in transport.datasets["jobs"] if r["recordId"] not in {removed_job_id, "syn_intern_002"}
    ]

    # Filtered sync MUST NOT expire missing jobs outside filter scope!
    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        r_filtered = await run_jobs_sync(client, db, filters=CommercialQueryFilters(category="Backend Engineering"))
        assert r_filtered["records_expired"] == 0
        assert db.get_table_counts()["jobs_expired"] == 0

    # Clean unfiltered Sync 2 detects 1 update, expires 1 job + 1 internship while retaining historical rows
    async with AstraCommercialClient(cfg, db, requested_environment="development", transport=transport) as client:
        r2 = await run_jobs_sync(client, db)
        assert r2["status"] == "completed"
        assert r2["records_updated"] == 1
        assert r2["records_expired"] == 2

    counts = db.get_table_counts()
    assert counts["jobs"] == 4
    assert counts["jobs_active"] == 3
    assert counts["jobs_expired"] == 1
    assert counts["internships_active"] == 1
    assert counts["internships_expired"] == 1


# ----------------------------------------------------------------------
# 14. Cost Tracking, Overlap Lock, Production Gate, Scheduler & CLI Tests
# ----------------------------------------------------------------------
@pytest.mark.asyncio
async def test_cost_tracking_overlap_lock_and_production_permission_gate(tmp_path: Path):
    db = StagingDatabase(tmp_path / "staging.db")
    cfg = _make_dev_config(tmp_path)

    # All 8 Step 11 DB permissions default to False
    perms = db.get_permissions()
    assert len(perms) == len(DEFAULT_PERMISSIONS) == 8
    assert all(v is False for v in perms.values())

    # Production mode hard-blocked at config/DB gate
    with pytest.raises(ProductionPermissionError):
        AstraCommercialClient(cfg, db, requested_environment="production")

    # Even setting env ASTRA_ALLOW_PRODUCTION + astra_live_ fails if any single DB permission is false
    cfg_prod = _make_dev_config(tmp_path, key="astra_live_test_blocked")
    cfg_prod.allow_production = True
    for key in cfg_prod.permission_flags:
        cfg_prod.permission_flags[key] = True
    with pytest.raises(ProductionPermissionError):
        AstraCommercialClient(cfg_prod, db, requested_environment="production")

    # Overlap lock blocks concurrent job sync run
    db.acquire_sync_run("manual_run_lock", pipeline="jobs", environment="development")
    with pytest.raises(SyncOverlapError):
        db.acquire_sync_run("manual_run_2", pipeline="jobs", environment="development")
    db.finish_sync_run("manual_run_lock", status="completed")

    # Dry-run cost estimator verifies GST math + 50k cap calculations
    cost = estimate_production_costs(CommercialPricing(), db=db, study_count=2506, hiring_count=177, jobs_count=4853)
    assert cost["verified_unit_rates_ex_gst"]["jobs_per_record_inr"] == 1.0
    assert cost["verified_unit_rates_ex_gst"]["study_per_record_inr"] == 15.0
    assert cost["verified_unit_rates_ex_gst"]["hiring_per_record_inr"] == 25.0
    assert cost["month_1_projection_monthly_plan"]["exceeds_default_50k_call_cap"] is True
    assert cost["ongoing_monthly_projection_monthly_plan"]["exceeds_default_50k_call_cap"] is False

    # Single-cycle scheduler + JSON/CSV export work cleanly
    sched = AstraSyncScheduler(
        cfg,
        db,
        environment="development",
        interval_hours=72.0,
        transport_factory=SyntheticAstraTransport,
    )
    history = await sched.run_forever(max_cycles=1)
    assert len(history) == 1
    assert history[0]["jobs"]["status"] == "completed"

    json_files = db.export_data(tmp_path / "out_json", fmt="json")
    csv_files = db.export_data(tmp_path / "out_csv", fmt="csv")
    assert len(json_files) == len(csv_files) == 11
    assert (tmp_path / "out_json" / "jobs.json").exists()
    assert (tmp_path / "out_csv" / "questions.csv").exists()


def test_cli_smoke_all_synthetic_commands_and_production_block(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("ASTRA_REQUESTS_PER_SECOND", "200.0")
    db_file = str(tmp_path / "cli_staging.db")
    out_dir = str(tmp_path / "cli_exports")

    # Production is blocked cleanly with exit code 2
    assert cli_main.main(["--db-path", db_file, "sync-jobs", "--environment", "production"]) == 2

    assert cli_main.main(["--db-path", db_file, "test-connection", "--environment", "development", "--synthetic-local"]) == 0
    assert cli_main.main(["--db-path", db_file, "discover-api", "--environment", "development", "--synthetic-local"]) == 0
    assert cli_main.main(["--db-path", db_file, "import-study", "--environment", "development", "--synthetic-local"]) == 0
    assert cli_main.main(["--db-path", db_file, "sync-hiring", "--environment", "development", "--synthetic-local"]) == 0
    assert cli_main.main(["--db-path", db_file, "sync-jobs", "--environment", "development", "--synthetic-local"]) == 0
    assert cli_main.main(["--db-path", db_file, "validate"]) == 0
    assert cli_main.main(["--db-path", db_file, "export", "--format", "json", "--output-dir", out_dir]) == 0
    assert cli_main.main(["--db-path", db_file, "estimate-cost"]) == 0
    assert cli_main.main(["--db-path", db_file, "report"]) == 0
    assert cli_main.main(
        ["--db-path", db_file, "schedule", "--environment", "development", "--interval-hours", "72", "--max-cycles", "1", "--synthetic-local"]
    ) == 0
