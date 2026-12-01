"""CLI entrypoint for Astra Commercial API Ingestion Engine (Learniverse AI Phase 2)."""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import signal
import sys
from pathlib import Path
from typing import Any

from astra_engine.client import AstraCommercialClient
from astra_engine.config import AstraConfig, ProductionPermissionError
from astra_engine.cost_estimator import estimate_production_costs
from astra_engine.database import StagingDatabase
from astra_engine.models import CommercialQueryFilters
from astra_engine.pipelines import (
    run_discovery,
    run_hiring_sync,
    run_jobs_sync,
    run_study_import,
)
from astra_engine.scheduler import AstraSyncScheduler


def _configure_logging(verbose: bool = False) -> None:
    level = logging.DEBUG if verbose else logging.INFO
    logging.basicConfig(
        level=level,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        stream=sys.stderr,
    )
    # Prevent third-party HTTP debug logs from accidentally echoing Authorization headers
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


def _print_json(data: Any) -> None:
    print(json.dumps(data, indent=2, ensure_ascii=False))


def _filters_from_args(args: argparse.Namespace) -> CommercialQueryFilters | None:
    kwargs = {}
    for field in ("q", "location", "category", "level", "company", "topic", "source", "difficulty", "kind"):
        val = getattr(args, field, None)
        if val is not None and str(val).strip():
            kwargs[field] = str(val).strip()
    return CommercialQueryFilters(**kwargs) if kwargs else None


def _build_runtime(args: argparse.Namespace) -> tuple[AstraConfig, StagingDatabase, str]:
    env_file = Path(args.env_file) if getattr(args, "env_file", None) else None
    config = AstraConfig(env_file=env_file)
    if getattr(args, "synthetic_local", False):
        config.synthetic_local = True
    requested_env = (getattr(args, "environment", None) or config.environment).strip().lower()

    # In local synthetic development mode only, use an explicit non-secret emulator token if no .env key exists.
    if config.synthetic_local and requested_env == "development" and not config.api_key:
        config.api_key = "astra_dev_synthetic_local"

    if getattr(args, "db_path", None):
        config.staging_db_path = Path(args.db_path)

    db = StagingDatabase(config.staging_db_path)
    return config, db, requested_env


async def _cmd_test_connection(config: AstraConfig, db: StagingDatabase, env: str) -> int:
    async with AstraCommercialClient(config, db, requested_environment=env) as client:
        result = await client.test_connection()
    _print_json(result)
    return 0 if result.get("ok") else 1


async def _cmd_discover_api(config: AstraConfig, db: StagingDatabase, env: str) -> int:
    async with AstraCommercialClient(config, db, requested_environment=env) as client:
        result = await run_discovery(client, db)
    _print_json(result)
    return 0 if not result.get("errors") else 1


async def _cmd_run_pipeline(
    dataset: str,
    config: AstraConfig,
    db: StagingDatabase,
    env: str,
    args: argparse.Namespace,
) -> int:
    stop_event = asyncio.Event()
    filters = _filters_from_args(args)
    resume = bool(getattr(args, "resume", False))
    run_id = getattr(args, "run_id", None)
    max_records = getattr(args, "max_records", None)

    def _on_sigint(*_a) -> None:
        stop_event.set()

    try:
        signal.signal(signal.SIGINT, _on_sigint)
    except Exception:
        pass

    async with AstraCommercialClient(config, db, requested_environment=env, stop_event=stop_event) as client:
        if dataset == "study":
            res = await run_study_import(
                client, db, filters=filters, resume=resume, resume_run_id=run_id, max_records=max_records
            )
        elif dataset == "hiring":
            res = await run_hiring_sync(
                client, db, filters=filters, resume=resume, resume_run_id=run_id, max_records=max_records
            )
        else:
            res = await run_jobs_sync(
                client, db, filters=filters, resume=resume, resume_run_id=run_id, max_records=max_records
            )
    _print_json(res)
    return 0 if res.get("status") in ("completed", "partial") else 1


async def _cmd_schedule(config: AstraConfig, db: StagingDatabase, env: str, args: argparse.Namespace) -> int:
    stop_event = asyncio.Event()

    def _on_sigint(*_a) -> None:
        stop_event.set()

    try:
        signal.signal(signal.SIGINT, _on_sigint)
    except Exception:
        pass

    scheduler = AstraSyncScheduler(
        config,
        db,
        environment=env,
        interval_hours=args.interval_hours,
        filters=_filters_from_args(args),
        sync_hiring=bool(args.sync_hiring),
        stop_event=stop_event,
    )
    history = await scheduler.run_forever(max_cycles=args.max_cycles)
    _print_json({"cycles_executed": len(history), "history": history})
    return 0


def _cmd_validate(db: StagingDatabase) -> int:
    res = db.validate_integrity()
    _print_json(res)
    return 0 if res["passed"] else 1


def _cmd_export(config: AstraConfig, db: StagingDatabase, args: argparse.Namespace) -> int:
    out_dir = Path(args.output_dir) if args.output_dir else config.export_dir
    files = db.export_data(out_dir, fmt=args.format)
    _print_json({"format": args.format, "output_dir": str(out_dir), "files": [str(f) for f in files]})
    return 0


def _cmd_estimate_cost(config: AstraConfig, db: StagingDatabase, args: argparse.Namespace) -> int:
    kwargs: dict[str, Any] = {}
    if args.study_count is not None:
        kwargs["study_count"] = args.study_count
    if args.hiring_count is not None:
        kwargs["hiring_count"] = args.hiring_count
    if args.jobs_count is not None:
        kwargs["jobs_count"] = args.jobs_count
    report = estimate_production_costs(config.pricing, db=db, **kwargs)
    _print_json(report)
    return 0


def _cmd_report(config: AstraConfig, db: StagingDatabase) -> int:
    with db.connect() as conn:
        recent_runs = [
            dict(r)
            for r in conn.execute(
                "SELECT run_id, pipeline, environment, status, started_at, finished_at, "
                "pages_fetched, records_received, records_inserted, records_updated, "
                "records_unchanged, records_expired, records_invalid, failed_requests, billed_paise "
                "FROM synchronization_history ORDER BY started_at DESC LIMIT 20"
            ).fetchall()
        ]
        snapshots = [
            dict(r)
            for r in conn.execute("SELECT dataset, environment, total_count, observed_at, discovered_at FROM api_discovery_snapshots").fetchall()
        ]

    payload = {
        "base_url": config.base_url,
        "environment": config.environment,
        "allow_production": config.allow_production,
        "api_key_masked": config.masked_api_key(),
        "staging_db_path": str(config.staging_db_path),
        "table_counts": db.get_table_counts(),
        "permissions": db.get_permissions(),
        "api_usage": db.get_usage_summary(),
        "discovery_snapshots": snapshots,
        "recent_sync_runs": recent_runs,
    }
    _print_json(payload)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Astra Commercial API Ingestion Engine (Phase 2)")
    parser.add_argument("--verbose", action="store_true", help="Enable debug logging")
    parser.add_argument("--env-file", help="Path to custom .env file")
    parser.add_argument("--db-path", help="Override isolated SQLite staging DB path")

    sub = parser.add_subparsers(dest="command", required=True)

    def add_common_api_flags(p: argparse.ArgumentParser) -> None:
        p.add_argument("--environment", choices=["development", "production"], default=None)
        p.add_argument(
            "--synthetic-local",
            action="store_true",
            help="Use local synthetic Commercial v1 emulator (development only) when live API is unavailable.",
        )

    def add_filter_flags(p: argparse.ArgumentParser) -> None:
        p.add_argument("--q")
        p.add_argument("--location")
        p.add_argument("--category")
        p.add_argument("--level")
        p.add_argument("--company")
        p.add_argument("--topic")
        p.add_argument("--source")
        p.add_argument("--difficulty")
        p.add_argument("--kind", choices=["job", "internship"])
        p.add_argument("--resume", action="store_true", help="Resume latest interrupted/partial run")
        p.add_argument("--run-id", help="Explicit run_id to resume")
        p.add_argument("--max-records", type=int, default=None, help="Bound traversal for partial test runs")

    p_conn = sub.add_parser("test-connection", help="Verify Commercial API connectivity without billing")
    add_common_api_flags(p_conn)

    p_disc = sub.add_parser("discover-api", help="Discover live categories, roles, and counts")
    add_common_api_flags(p_disc)

    p_study = sub.add_parser("import-study", help="Run educational study pack import")
    add_common_api_flags(p_study)
    add_filter_flags(p_study)

    p_jobs = sub.add_parser("sync-jobs", help="Run incremental job and internship sync")
    add_common_api_flags(p_jobs)
    add_filter_flags(p_jobs)

    p_hiring = sub.add_parser("sync-hiring", help="Run company hiring preparation guide import")
    add_common_api_flags(p_hiring)
    add_filter_flags(p_hiring)

    sub.add_parser("validate", help="Run staging DB integrity and PII compliance checks")

    p_exp = sub.add_parser("export", help="Export normalized staging tables to JSON or CSV")
    p_exp.add_argument("--format", choices=["json", "csv"], default="json")
    p_exp.add_argument("--output-dir", default=None)

    p_cost = sub.add_parser("estimate-cost", help="Run dry-run production cost estimation")
    p_cost.add_argument("--study-count", type=int, default=None)
    p_cost.add_argument("--hiring-count", type=int, default=None)
    p_cost.add_argument("--jobs-count", type=int, default=None)

    p_sched = sub.add_parser("schedule", help="Run periodic 72h job synchronization scheduler")
    add_common_api_flags(p_sched)
    add_filter_flags(p_sched)
    p_sched.add_argument("--interval-hours", type=float, default=72.0)
    p_sched.add_argument("--max-cycles", type=int, default=None, help="Optional cap on cycles (omit for daemon mode)")
    p_sched.add_argument("--sync-hiring", action="store_true")

    sub.add_parser("report", help="Print structured status, inventory, permission, and usage summary")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    _configure_logging(verbose=args.verbose)

    try:
        config, db, env = _build_runtime(args)

        if args.command == "test-connection":
            return asyncio.run(_cmd_test_connection(config, db, env))
        if args.command == "discover-api":
            return asyncio.run(_cmd_discover_api(config, db, env))
        if args.command == "import-study":
            return asyncio.run(_cmd_run_pipeline("study", config, db, env, args))
        if args.command == "sync-jobs":
            return asyncio.run(_cmd_run_pipeline("jobs", config, db, env, args))
        if args.command == "sync-hiring":
            return asyncio.run(_cmd_run_pipeline("hiring", config, db, env, args))
        if args.command == "schedule":
            return asyncio.run(_cmd_schedule(config, db, env, args))
        if args.command == "validate":
            return _cmd_validate(db)
        if args.command == "export":
            return _cmd_export(config, db, args)
        if args.command == "estimate-cost":
            return _cmd_estimate_cost(config, db, args)
        if args.command == "report":
            return _cmd_report(config, db)

        parser.print_help()
        return 2
    except ProductionPermissionError as exc:
        _print_json({"error": "production_permission_blocked", "detail": str(exc)})
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
