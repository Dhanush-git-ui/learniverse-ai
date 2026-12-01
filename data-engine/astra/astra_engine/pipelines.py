"""Ingestion pipelines for Astra Commercial API (discovery, study, hiring, jobs)."""
from __future__ import annotations

import json
import logging
import uuid
from typing import Any

from astra_engine.client import (
    AstraAPIError,
    AstraCommercialClient,
    DatasetName,
    GracefulShutdownRequested,
)
from astra_engine.database import StagingDatabase, utc_now_iso
from astra_engine.models import (
    CommercialQueryFilters,
    ComplianceViolationError,
    NormalizedHiringGuide,
    NormalizedOpening,
    NormalizedQuestion,
)

logger = logging.getLogger("astra.pipelines")


async def run_discovery(
    client: AstraCommercialClient,
    db: StagingDatabase,
) -> dict[str, Any]:
    """
    Dynamically discover accessible categories, topics, career roles, and record counts
    from GET /api/commercial/v1/{study,hiring,jobs}/discovery (non-billed endpoints).
    """
    env = client.requested_environment
    is_synthetic = env == "development"
    run_id = f"disc_{uuid.uuid4().hex[:12]}"
    db.acquire_sync_run(run_id, pipeline="discovery", environment=env)

    summary: dict[str, Any] = {
        "run_id": run_id,
        "environment": env,
        "synthetic_local": client.using_synthetic_local,
        "datasets": {},
        "discovered_roles": 0,
        "errors": [],
    }
    roles_registered = 0
    errors_count = 0

    try:
        for dataset in ("study", "hiring", "jobs"):
            ds_name: DatasetName = dataset  # type: ignore[assignment]
            try:
                resp = await client.discover(ds_name)
                if resp.data is None:
                    summary["datasets"][dataset] = {"ok": False, "count": 0, "filters": {}}
                    continue
                filters_map = dict(resp.data.filters or {})
                db.save_discovery_snapshot(
                    dataset=dataset,
                    environment=env,
                    total_count=resp.data.count,
                    observed_at=resp.data.observedAt,
                    filters_dict=filters_map,
                )
                for cat in filters_map.get("category", []):
                    if isinstance(cat, str) and cat.strip():
                        db.upsert_career_role(
                            name=cat.strip(),
                            source_dataset=dataset,
                            category=cat.strip(),
                            is_synthetic=is_synthetic,
                        )
                        roles_registered += 1

                summary["datasets"][dataset] = {
                    "ok": True,
                    "count": resp.data.count,
                    "observedAt": resp.data.observedAt,
                    "filters": filters_map,
                }
            except AstraAPIError as exc:
                errors_count += 1
                summary["errors"].append(f"{dataset}: {exc.status_code} {exc.code or ''} - {exc}")
                summary["datasets"][dataset] = {
                    "ok": False,
                    "status_code": exc.status_code,
                    "code": exc.code,
                    "error": str(exc),
                }

        summary["discovered_roles"] = roles_registered
        final_status = "completed" if errors_count == 0 else ("partial" if roles_registered > 0 else "failed")
        db.finish_sync_run(
            run_id,
            status=final_status,
            stats={"failed_requests": errors_count},
            error_summary="; ".join(summary["errors"]) if summary["errors"] else None,
        )
        return summary
    except Exception as exc:
        db.finish_sync_run(run_id, status="failed", stats={"failed_requests": errors_count + 1}, error_summary=str(exc))
        raise


async def _run_paginated_pipeline(
    *,
    dataset: DatasetName,
    client: AstraCommercialClient,
    db: StagingDatabase,
    filters: CommercialQueryFilters | None = None,
    resume: bool = False,
    resume_run_id: str | None = None,
    max_records: int | None = None,
    expire_missing: bool = False,
) -> dict[str, Any]:
    env = client.requested_environment
    query_params = filters.to_query_params(dataset) if filters else {}
    filter_fp = json.dumps(query_params, sort_keys=True) if query_params else ""
    is_unfiltered = len(query_params) == 0

    start_cursor: str | None = None
    resumed = False
    stats = {
        "pages_fetched": 0,
        "records_received": 0,
        "records_inserted": 0,
        "records_updated": 0,
        "records_unchanged": 0,
        "records_expired": 0,
        "records_invalid": 0,
        "failed_requests": 0,
        "billed_paise": 0,
    }

    if resume or resume_run_id:
        prev = db.get_resumable_run(
            pipeline=dataset,
            environment=env,
            filter_fingerprint=filter_fp,
            run_id=resume_run_id,
        )
        if prev is not None:
            run_id = str(prev["run_id"])
            db.reactivate_sync_run(run_id)
            start_cursor = prev["last_cursor"]
            resumed = True
            for key in stats:
                stats[key] = int(prev.get(key) or 0)
            stats["failed_requests"] = 0
        else:
            run_id = f"{dataset}_{uuid.uuid4().hex[:12]}"
            db.acquire_sync_run(run_id, pipeline=dataset, environment=env, filter_fingerprint=filter_fp)
    else:
        run_id = f"{dataset}_{uuid.uuid4().hex[:12]}"
        db.acquire_sync_run(run_id, pipeline=dataset, environment=env, filter_fingerprint=filter_fp)

    sync_timestamp = utc_now_iso()
    seen_job_ids: set[str] = set()
    seen_internship_ids: set[str] = set()
    clean_eos = False
    last_cursor: str | None = start_cursor
    err_msg: str | None = None

    try:
        async for page in client.iter_deliveries(
            dataset,
            filters=filters,
            start_cursor=start_cursor,
            run_id=run_id,
            max_records=max_records,
        ):
            stats["pages_fetched"] += 1
            meta = page.response.meta
            stats["billed_paise"] += int(meta.billedThisAttemptPaise or 0)

            if meta.empty or page.response.data is None:
                clean_eos = True
                last_cursor = None
                db.save_checkpoint(
                    run_id,
                    None,
                    stats["pages_fetched"],
                    stats["records_received"],
                    stats["failed_requests"],
                )
                break

            stats["records_received"] += 1
            raw = page.response.data
            if env == "development" and "synthetic" not in raw:
                raw = {**raw, "synthetic": True}

            try:
                if dataset == "study":
                    norm_q = NormalizedQuestion.from_commercial_payload(raw)
                    outcome = db.upsert_question(norm_q)
                elif dataset == "hiring":
                    norm_h = NormalizedHiringGuide.from_commercial_payload(raw)
                    outcome = db.upsert_hiring_guide(norm_h)
                else:
                    norm_o = NormalizedOpening.from_commercial_payload(raw)
                    outcome = db.upsert_opening(norm_o, sync_timestamp=sync_timestamp)
                    if norm_o.opening_type == "internship":
                        seen_internship_ids.add(norm_o.record_id)
                    else:
                        seen_job_ids.add(norm_o.record_id)

                if outcome == "inserted":
                    stats["records_inserted"] += 1
                elif outcome == "updated":
                    stats["records_updated"] += 1
                else:
                    stats["records_unchanged"] += 1
            except ComplianceViolationError as exc:
                stats["records_invalid"] += 1
                logger.warning("Rejected non-compliant PII payload record run_id=%s err=%s", run_id, exc)
            except Exception as exc:
                stats["records_invalid"] += 1
                logger.warning("Skipped invalid %s payload run_id=%s err=%s", dataset, run_id, exc)

            # Advance checkpoint ONLY after record handling finishes
            last_cursor = meta.nextCursor
            db.save_checkpoint(
                run_id,
                last_cursor,
                stats["pages_fetched"],
                stats["records_received"],
                stats["failed_requests"],
            )
            if not meta.nextCursor:
                clean_eos = True
                break

        # If max_records bounded the loop cleanly before EOS, treat as partial so resume can continue
        reached_eos = clean_eos and max_records is None

        if (
            expire_missing
            and dataset == "jobs"
            and reached_eos
            and is_unfiltered
            and not resumed
            and stats["failed_requests"] == 0
        ):
            stats["records_expired"] = db.expire_missing_openings(
                environment=env,
                active_job_ids=seen_job_ids,
                active_internship_ids=seen_internship_ids,
                sync_timestamp=sync_timestamp,
            )

        status = "completed" if max_records is None else "partial"
        db.finish_sync_run(run_id, status=status, stats=stats)
        return {
            "run_id": run_id,
            "pipeline": dataset,
            "environment": env,
            "status": status,
            "resumed": resumed,
            "last_cursor": last_cursor,
            **stats,
            "error": None,
        }

    except GracefulShutdownRequested as exc:
        err_msg = str(exc)
        db.finish_sync_run(run_id, status="interrupted", stats=stats, error_summary=err_msg)
        return {
            "run_id": run_id,
            "pipeline": dataset,
            "environment": env,
            "status": "interrupted",
            "resumed": resumed,
            "last_cursor": last_cursor,
            **stats,
            "error": err_msg,
        }

    except AstraAPIError as exc:
        stats["failed_requests"] += 1
        err_msg = f"{exc.status_code or ''} {exc.code or ''}: {exc}".strip()
        status = "failed" if stats["records_received"] == 0 else "partial"
        db.finish_sync_run(run_id, status=status, stats=stats, error_summary=err_msg)
        return {
            "run_id": run_id,
            "pipeline": dataset,
            "environment": env,
            "status": status,
            "resumed": resumed,
            "last_cursor": last_cursor,
            **stats,
            "error": err_msg,
        }

    except Exception as exc:
        stats["failed_requests"] += 1
        err_msg = str(exc)
        db.finish_sync_run(run_id, status="failed", stats=stats, error_summary=err_msg)
        raise


async def run_study_import(
    client: AstraCommercialClient,
    db: StagingDatabase,
    *,
    filters: CommercialQueryFilters | None = None,
    resume: bool = False,
    resume_run_id: str | None = None,
    max_records: int | None = None,
) -> dict[str, Any]:
    """One-time / resumable educational content import via POST /api/commercial/v1/study."""
    return await _run_paginated_pipeline(
        dataset="study",
        client=client,
        db=db,
        filters=filters,
        resume=resume,
        resume_run_id=resume_run_id,
        max_records=max_records,
        expire_missing=False,
    )


async def run_hiring_sync(
    client: AstraCommercialClient,
    db: StagingDatabase,
    *,
    filters: CommercialQueryFilters | None = None,
    resume: bool = False,
    resume_run_id: str | None = None,
    max_records: int | None = None,
) -> dict[str, Any]:
    """Company recruitment & preparation guide import via POST /api/commercial/v1/hiring."""
    return await _run_paginated_pipeline(
        dataset="hiring",
        client=client,
        db=db,
        filters=filters,
        resume=resume,
        resume_run_id=resume_run_id,
        max_records=max_records,
        expire_missing=False,
    )


async def run_jobs_sync(
    client: AstraCommercialClient,
    db: StagingDatabase,
    *,
    filters: CommercialQueryFilters | None = None,
    resume: bool = False,
    resume_run_id: str | None = None,
    max_records: int | None = None,
) -> dict[str, Any]:
    """
    Job & internship sync via POST /api/commercial/v1/jobs with overlap protection,
    update detection, and safe expiry (expiry runs ONLY on unfiltered clean EOS).
    """
    return await _run_paginated_pipeline(
        dataset="jobs",
        client=client,
        db=db,
        filters=filters,
        resume=resume,
        resume_run_id=resume_run_id,
        max_records=max_records,
        expire_missing=True,
    )
