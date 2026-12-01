"""Reusable asynchronous Astra Commercial API v1 client powered by HTTPX."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import random
import time
import uuid
from dataclasses import dataclass
from typing import Any, AsyncIterator, Literal

import httpx

from astra_engine.config import AstraConfig
from astra_engine.database import StagingDatabase
from astra_engine.models import (
    CommercialDeliveryRequest,
    CommercialDeliveryResponse,
    CommercialDiscoveryResponse,
    CommercialQueryFilters,
)
from astra_engine.synthetic_dev_server import SyntheticAstraTransport

logger = logging.getLogger("astra.client")

DatasetName = Literal["study", "hiring", "jobs"]


class GracefulShutdownRequested(RuntimeError):
    """Raised cleanly when shutdown signal / asyncio.Event stops pagination mid-run."""


class AstraAPIError(RuntimeError):
    """Base error for classified Astra Commercial API responses."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int | None = None,
        code: str | None = None,
        retryable: bool = False,
        outcome_unconfirmed: bool = False,
        retry_after: float | None = None,
        request_id: str | None = None,
    ):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.retryable = retryable
        self.outcome_unconfirmed = outcome_unconfirmed
        self.retry_after = retry_after
        self.request_id = request_id


class AstraBadRequestError(AstraAPIError):
    pass


class AstraAuthError(AstraAPIError):
    pass


class AstraBillingError(AstraAPIError):
    pass


class AstraPermissionDeniedError(AstraAPIError):
    pass


class AstraConflictError(AstraAPIError):
    pass


class AstraRateLimitError(AstraAPIError):
    pass


class AstraServiceUnavailableError(AstraAPIError):
    pass


class AstraOutcomeUnconfirmedError(AstraServiceUnavailableError):
    """503 with meta.outcomeUnconfirmed=true: do not blindly generate a fresh UUID or assume failure."""


@dataclass
class DeliveryPage:
    """Single delivered record (or terminal empty marker) with response metadata."""

    dataset: DatasetName
    idempotency_key: str
    response: CommercialDeliveryResponse
    monthly_remaining: int | None = None
    monthly_reset: str | None = None


def _hash_payload(body_dict: dict[str, Any]) -> str:
    canonical = json.dumps(body_dict, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _parse_retry_after(header_val: str | None) -> float | None:
    if not header_val:
        return None
    try:
        return max(0.0, float(header_val.strip()))
    except ValueError:
        return None


def classify_error_response(
    status_code: int,
    body: dict[str, Any] | None,
    headers: httpx.Headers,
) -> AstraAPIError:
    body = body or {}
    meta = body.get("meta") if isinstance(body.get("meta"), dict) else {}
    code = body.get("code")
    msg = str(body.get("error") or f"HTTP {status_code} from Astra Commercial API")
    req_id = meta.get("requestId") or headers.get("x-request-id")
    unconfirmed = bool(meta.get("outcomeUnconfirmed", False))
    retry_after = _parse_retry_after(headers.get("retry-after"))

    if status_code == 400:
        return AstraBadRequestError(msg, status_code=status_code, code=code, retryable=False, request_id=req_id)
    if status_code == 401:
        return AstraAuthError(msg, status_code=status_code, code=code, retryable=False, request_id=req_id)
    if status_code == 402:
        return AstraBillingError(msg, status_code=status_code, code=code, retryable=False, request_id=req_id)
    if status_code == 403:
        return AstraPermissionDeniedError(msg, status_code=status_code, code=code, retryable=False, request_id=req_id)
    if status_code == 405:
        return AstraBadRequestError(msg, status_code=status_code, code=code or "method_not_allowed", retryable=False, request_id=req_id)
    if status_code == 409:
        return AstraConflictError(msg, status_code=status_code, code=code, retryable=False, request_id=req_id)
    if status_code == 429:
        is_monthly_cap = code == "monthly_limit"
        return AstraRateLimitError(
            msg,
            status_code=status_code,
            code=code,
            retryable=not is_monthly_cap,
            retry_after=retry_after,
            request_id=req_id,
        )
    if status_code == 503:
        if unconfirmed:
            return AstraOutcomeUnconfirmedError(
                msg,
                status_code=status_code,
                code=code,
                retryable=False,
                outcome_unconfirmed=True,
                request_id=req_id,
            )
        feature_gated = "not available yet" in msg.lower()
        retryable = (not feature_gated) and (code in (None, "source_unavailable"))
        return AstraServiceUnavailableError(
            msg,
            status_code=status_code,
            code=code,
            retryable=retryable,
            retry_after=retry_after,
            request_id=req_id,
        )
    retryable = 500 <= status_code < 600
    return AstraAPIError(msg, status_code=status_code, code=code, retryable=retryable, request_id=req_id)


class AsyncRateLimiter:
    """Simple async spacing limiter enforcing max requests_per_second."""

    def __init__(self, requests_per_second: float):
        self.min_interval = 1.0 / max(0.1, requests_per_second)
        self._lock = asyncio.Lock()
        self._last_ts = 0.0

    async def wait_turn(self) -> None:
        async with self._lock:
            now = time.monotonic()
            elapsed = now - self._last_ts
            if elapsed < self.min_interval:
                await asyncio.sleep(self.min_interval - elapsed)
            self._last_ts = time.monotonic()


class AstraCommercialClient:
    """
    Async Commercial API client with:
    - Bearer auth + Production Permission Gate check
    - Strict <=2048B request serialization & forbidden parameter rejection
    - Pre-send Idempotency-Key persistence & identical-UUID retries
    - Rate-limiting + Retry-After honoring + exponential backoff
    - Full error classification, redacted logging, usage ledger, and shutdown safety
    """

    def __init__(
        self,
        config: AstraConfig,
        db: StagingDatabase | None = None,
        *,
        requested_environment: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        stop_event: asyncio.Event | None = None,
    ):
        self.config = config
        self.db = db
        self.requested_environment = (requested_environment or config.environment).strip().lower()
        self.stop_event = stop_event or asyncio.Event()
        self._limiter = AsyncRateLimiter(config.requests_per_second)

        # Enforce Step 11 Production Permission Gate upfront
        db_perms = db.get_permissions() if db else None
        self.config.validate_environment_gate(self.requested_environment, db_permissions=db_perms)

        if transport is not None:
            self._transport = transport
            self.using_synthetic_local = isinstance(transport, SyntheticAstraTransport)
        elif config.synthetic_local:
            if self.requested_environment != "development":
                raise PermissionError("Synthetic local transport is strictly restricted to development environment.")
            self._transport = SyntheticAstraTransport()
            self.using_synthetic_local = True
        else:
            self._transport = None
            self.using_synthetic_local = False

        self._client: httpx.AsyncClient | None = None

    async def __aenter__(self) -> "AstraCommercialClient":
        headers = {
            "Accept": "application/json",
            "User-Agent": "Learniverse-Astra-Engine/2.0",
        }
        if self.config.api_key:
            headers["Authorization"] = f"Bearer {self.config.api_key}"

        self._client = httpx.AsyncClient(
            base_url=self.config.base_url,
            headers=headers,
            timeout=httpx.Timeout(self.config.request_timeout),
            transport=self._transport,
        )
        return self

    async def __aexit__(self, exc_type, exc_val, exc_tb) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    def _require_client(self) -> httpx.AsyncClient:
        if self._client is None:
            raise RuntimeError("AstraCommercialClient must be used inside 'async with'")
        return self._client

    def _check_shutdown(self) -> None:
        if self.stop_event.is_set():
            raise GracefulShutdownRequested("Shutdown event set; halting client cleanly.")

    def _backoff_seconds(self, attempt: int, retry_after: float | None = None) -> float:
        if retry_after is not None:
            return min(30.0, retry_after + random.uniform(0.01, 0.05))
        base = min(16.0, 0.25 * (2 ** attempt))
        jitter = random.uniform(0.0, 0.1 * base)
        return base + jitter

    async def _request_with_retry(
        self,
        *,
        method: str,
        endpoint: str,
        dataset: str,
        run_id: str | None = None,
        params: dict[str, str] | None = None,
        json_body: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> tuple[httpx.Response, str]:
        client = self._require_client()
        idem_key = idempotency_key or str(uuid.uuid4())
        fingerprint = _hash_payload({"params": params or {}, "body": json_body or {}})
        cursor_sent = (json_body or {}).get("cursor") if json_body else None

        if self.db is not None and method == "POST":
            self.db.record_api_intent(
                idempotency_key=idem_key,
                run_id=run_id,
                dataset=dataset,
                environment=self.requested_environment,
                method=method,
                endpoint=endpoint,
                request_fingerprint=fingerprint,
                cursor_sent=cursor_sent,
            )

        max_attempts = max(1, self.config.max_retries + 1)
        last_exc: Exception | None = None

        for attempt in range(max_attempts):
            self._check_shutdown()
            await self._limiter.wait_turn()

            req_headers: dict[str, str] = {}
            if method == "POST":
                req_headers["Idempotency-Key"] = idem_key
                req_headers["Content-Type"] = "application/json"

            t0 = time.monotonic()
            logger.info(
                "Astra API request method=%s endpoint=%s env=%s attempt=%d key=%s idempotency=%s",
                method,
                endpoint,
                self.requested_environment,
                attempt + 1,
                self.config.masked_api_key(),
                idem_key if method == "POST" else "n/a",
            )
            try:
                if method == "GET":
                    resp = await client.get(endpoint, params=params, headers=req_headers)
                else:
                    raw = json.dumps(json_body or {}, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
                    if len(raw) > 2048:
                        raise AstraBadRequestError("Serialized POST payload exceeds 2048 byte Astra limit.", code="invalid_input")
                    resp = await client.post(endpoint, content=raw, headers=req_headers)
            except (httpx.TimeoutException, httpx.RequestError) as exc:
                latency_ms = (time.monotonic() - t0) * 1000.0
                last_exc = exc
                if self.db is not None and method == "POST":
                    self.db.update_api_outcome(
                        idempotency_key=idem_key,
                        status_code=None,
                        error_code=type(exc).__name__,
                        next_cursor=None,
                        replayed=False,
                        billed_paise=0,
                        outcome_unconfirmed=True,
                        latency_ms=latency_ms,
                    )
                if attempt + 1 < max_attempts:
                    await asyncio.sleep(self._backoff_seconds(attempt))
                    continue
                raise AstraServiceUnavailableError(f"Network/timeout failure calling {endpoint}: {exc}", retryable=True) from exc

            latency_ms = (time.monotonic() - t0) * 1000.0
            try:
                body_json = resp.json()
                if not isinstance(body_json, dict):
                    body_json = {}
            except Exception:
                body_json = {}

            meta = body_json.get("meta") if isinstance(body_json.get("meta"), dict) else {}

            if resp.status_code == 200:
                if self.db is not None and method == "POST":
                    self.db.update_api_outcome(
                        idempotency_key=idem_key,
                        status_code=200,
                        error_code=None,
                        next_cursor=meta.get("nextCursor"),
                        replayed=bool(meta.get("replayed", False)),
                        billed_paise=int(meta.get("billedThisAttemptPaise") or 0),
                        outcome_unconfirmed=bool(meta.get("outcomeUnconfirmed", False)),
                        latency_ms=latency_ms,
                    )
                return resp, idem_key

            err = classify_error_response(resp.status_code, body_json, resp.headers)
            if self.db is not None and method == "POST":
                self.db.update_api_outcome(
                    idempotency_key=idem_key,
                    status_code=resp.status_code,
                    error_code=err.code or f"http_{resp.status_code}",
                    next_cursor=None,
                    replayed=False,
                    billed_paise=int(meta.get("billedThisAttemptPaise") or 0),
                    outcome_unconfirmed=err.outcome_unconfirmed,
                    latency_ms=latency_ms,
                )

            if err.retryable and attempt + 1 < max_attempts:
                delay = self._backoff_seconds(attempt, retry_after=err.retry_after)
                logger.warning(
                    "Retryable Astra error status=%s code=%s waiting=%.2fs same_idempotency=%s",
                    err.status_code,
                    err.code,
                    delay,
                    idem_key,
                )
                await asyncio.sleep(delay)
                continue
            raise err

        raise AstraServiceUnavailableError(f"Exhausted retries for {endpoint}: {last_exc}")

    # ------------------------------------------------------------------
    # Public Documented Commercial API Operations
    # ------------------------------------------------------------------
    async def test_connection(self) -> dict[str, Any]:
        """Non-billing health/connection check via GET /api/commercial/v1/jobs/discovery."""
        endpoint = "/api/commercial/v1/jobs/discovery"
        try:
            resp, _ = await self._request_with_retry(
                method="GET",
                endpoint=endpoint,
                dataset="discovery",
                params=None,
            )
            parsed = CommercialDiscoveryResponse.model_validate(resp.json())
            return {
                "ok": True,
                "status_code": resp.status_code,
                "environment": parsed.meta.environment or self.requested_environment,
                "base_url": self.config.base_url,
                "api_key_masked": self.config.masked_api_key(),
                "api_version": resp.headers.get("x-astra-api-version"),
                "count": parsed.data.count if parsed.data else 0,
                "error": None,
                "code": None,
                "synthetic_local": self.using_synthetic_local,
            }
        except AstraAPIError as exc:
            return {
                "ok": False,
                "status_code": exc.status_code,
                "environment": self.requested_environment,
                "base_url": self.config.base_url,
                "api_key_masked": self.config.masked_api_key(),
                "api_version": None,
                "count": None,
                "error": str(exc),
                "code": exc.code,
                "synthetic_local": self.using_synthetic_local,
            }

    async def discover(
        self,
        dataset: DatasetName,
        filters: CommercialQueryFilters | None = None,
    ) -> CommercialDiscoveryResponse:
        endpoint = f"/api/commercial/v1/{dataset}/discovery"
        params = filters.to_query_params(dataset) if filters else {}
        resp, _ = await self._request_with_retry(
            method="GET",
            endpoint=endpoint,
            dataset=dataset,
            params=params,
        )
        return CommercialDiscoveryResponse.model_validate(resp.json())

    async def deliver_one(
        self,
        dataset: DatasetName,
        *,
        filters: CommercialQueryFilters | None = None,
        cursor: str | None = None,
        run_id: str | None = None,
        idempotency_key: str | None = None,
    ) -> DeliveryPage:
        endpoint = f"/api/commercial/v1/{dataset}"
        req_model = CommercialDeliveryRequest(filters=filters, cursor=cursor)
        body_dict = req_model.to_api_dict(dataset)

        resp, used_key = await self._request_with_retry(
            method="POST",
            endpoint=endpoint,
            dataset=dataset,
            run_id=run_id,
            json_body=body_dict,
            idempotency_key=idempotency_key,
        )
        parsed = CommercialDeliveryResponse.model_validate(resp.json())
        rem = resp.headers.get("x-monthly-remaining")
        return DeliveryPage(
            dataset=dataset,
            idempotency_key=used_key,
            response=parsed,
            monthly_remaining=int(rem) if rem and rem.isdigit() else None,
            monthly_reset=resp.headers.get("x-monthly-reset"),
        )

    async def iter_deliveries(
        self,
        dataset: DatasetName,
        *,
        filters: CommercialQueryFilters | None = None,
        start_cursor: str | None = None,
        run_id: str | None = None,
        max_records: int | None = None,
    ) -> AsyncIterator[DeliveryPage]:
        """Iterate through cursor-paginated 1-record-per-POST Commercial API pages."""
        cursor = start_cursor
        fetched_records = 0

        while True:
            self._check_shutdown()
            page = await self.deliver_one(
                dataset,
                filters=filters,
                cursor=cursor,
                run_id=run_id,
            )
            yield page

            meta = page.response.meta
            if meta.empty or page.response.data is None:
                break

            fetched_records += 1
            if max_records is not None and fetched_records >= max_records:
                break
            if not meta.nextCursor:
                break
            cursor = meta.nextCursor
