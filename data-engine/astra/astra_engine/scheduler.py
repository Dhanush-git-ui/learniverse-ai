"""Automated 72-hour job synchronization scheduler for Astra Commercial API."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import httpx

from astra_engine.client import AstraCommercialClient
from astra_engine.config import AstraConfig
from astra_engine.database import StagingDatabase, SyncOverlapError
from astra_engine.models import CommercialQueryFilters
from astra_engine.pipelines import run_hiring_sync, run_jobs_sync

logger = logging.getLogger("astra.scheduler")


class AstraSyncScheduler:
    """Periodic 72-hour synchronization loop with overlap protection and graceful shutdown."""

    def __init__(
        self,
        config: AstraConfig,
        db: StagingDatabase,
        *,
        environment: str = "development",
        interval_hours: float = 72.0,
        filters: CommercialQueryFilters | None = None,
        sync_hiring: bool = False,
        transport_factory: Callable[[], httpx.AsyncBaseTransport] | None = None,
        stop_event: asyncio.Event | None = None,
    ):
        self.config = config
        self.db = db
        self.environment = environment.strip().lower()
        self.interval_hours = max(0.001, float(interval_hours))
        self.filters = filters
        self.sync_hiring = sync_hiring
        self.transport_factory = transport_factory
        self.stop_event = stop_event or asyncio.Event()

    def request_shutdown(self) -> None:
        logger.info("Shutdown requested for AstraSyncScheduler.")
        self.stop_event.set()

    async def run_cycle(self) -> dict[str, Any]:
        # Re-validate Step 11 Production Permission Gate on every cycle
        self.config.validate_environment_gate(
            self.environment,
            db_permissions=self.db.get_permissions(),
        )
        cycle_started = datetime.now(timezone.utc)
        transport = self.transport_factory() if self.transport_factory else None

        results: dict[str, Any] = {
            "started_at": cycle_started.isoformat(),
            "environment": self.environment,
            "interval_hours": self.interval_hours,
            "jobs": None,
            "hiring": None,
            "next_run_at": (cycle_started + timedelta(hours=self.interval_hours)).isoformat(),
        }

        try:
            async with AstraCommercialClient(
                self.config,
                self.db,
                requested_environment=self.environment,
                transport=transport,
                stop_event=self.stop_event,
            ) as client:
                results["jobs"] = await run_jobs_sync(client, self.db, filters=self.filters)
                if self.sync_hiring and not self.stop_event.is_set():
                    results["hiring"] = await run_hiring_sync(client, self.db)
        except SyncOverlapError as exc:
            logger.warning("Skipping cycle due to active lock: %s", exc)
            results["jobs"] = {"status": "skipped_overlap", "error": str(exc)}

        return results

    async def run_forever(self, *, max_cycles: int | None = None) -> list[dict[str, Any]]:
        history: list[dict[str, Any]] = []
        cycles = 0
        interval_seconds = self.interval_hours * 3600.0

        while not self.stop_event.is_set():
            cycles += 1
            logger.info(
                "Starting scheduled sync cycle %d env=%s interval_hours=%.2f",
                cycles,
                self.environment,
                self.interval_hours,
            )
            outcome = await self.run_cycle()
            history.append(outcome)

            if max_cycles is not None and cycles >= max_cycles:
                break

            try:
                await asyncio.wait_for(self.stop_event.wait(), timeout=interval_seconds)
            except asyncio.TimeoutError:
                continue

        return history
