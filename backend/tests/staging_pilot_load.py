"""Guarded staging-only cohort test for assessment recovery and final-submit bursts.

Requires staging student tokens in a private CSV. This script creates and submits
assessment attempts, so never point it at production or a shared student database.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import os
import time
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

import httpx


@dataclass(frozen=True)
class PilotUser:
    roll_number: str
    token: str


def load_users(path: Path) -> list[PilotUser]:
    with path.open(newline="", encoding="utf-8") as stream:
        rows = csv.DictReader(stream)
        if not {"roll_number", "bearer_token"}.issubset(rows.fieldnames or []):
            raise ValueError("Token CSV must contain roll_number and bearer_token columns")
        users = [PilotUser(row["roll_number"].strip(), row["bearer_token"].strip()) for row in rows]
    users = [user for user in users if user.roll_number and user.token]
    if not users:
        raise ValueError("Token CSV contains no usable staging accounts")
    return users


def validate_staging_origin(origin: str) -> str:
    parsed = urlparse(origin)
    hostname = (parsed.hostname or "").lower()
    local = hostname in {"localhost", "127.0.0.1", "::1"}
    if parsed.scheme != "https" and not local:
        raise ValueError("Use HTTPS for a staging host")
    if not local and "staging" not in hostname:
        raise ValueError("Safety guard: the host name must contain 'staging'; production targets are rejected")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ValueError("STAGING_BASE_URL must be an origin without a path, query, or fragment")
    return origin.rstrip("/")


def percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int((len(ordered) - 1) * fraction))]


async def request(client: httpx.AsyncClient, user: PilotUser, method: str, path: str, **kwargs):
    headers = {"Authorization": f"Bearer {user.token}"}
    started = time.perf_counter()
    response = await client.request(method, path, headers=headers, **kwargs)
    return response, time.perf_counter() - started


async def run_stage(origin: str, users: list[PilotUser], level: int) -> bool:
    durations: dict[str, list[float]] = {"start": [], "autosave": [], "resume": [], "submit": [], "compiler": []}
    failures: dict[str, int] = {}

    def fail(step: str, reason: str) -> None:
        failures[f"{step}:{reason}"] = failures.get(f"{step}:{reason}", 0) + 1

    async with httpx.AsyncClient(base_url=origin, timeout=60.0) as client:
        async def prepare(user: PilotUser):
            proctor_token = str(uuid4())
            response, elapsed = await request(
                client, user, "POST", "/api/assessment/start",
                json={"roll_number": user.roll_number, "browser_info": {"user_agent": "staging-pilot-load"},
                      "proctor_token": proctor_token},
            )
            durations["start"].append(elapsed)
            if response.status_code != 200:
                fail("start", str(response.status_code))
                return None
            body = response.json()
            attempt_id = body.get("attempt_id")
            questions = body.get("questions") or []
            if not attempt_id or not questions:
                fail("start", "invalid_response")
                return None

            answers = {str(questions[0]["id"]): "A"}
            saved, elapsed = await request(
                client, user, "POST", "/api/assessment/autosave",
                json={"attempt_id": attempt_id, "answers": answers, "coding_submissions": {},
                      "proctor_token": proctor_token},
            )
            durations["autosave"].append(elapsed)
            if saved.status_code != 200 or saved.json().get("status") != "saved":
                fail("autosave", str(saved.status_code))
                return None

            resumed, elapsed = await request(
                client, user, "POST", "/api/assessment/resume",
                json={"attempt_id": attempt_id, "user_id": user.roll_number, "proctor_token": proctor_token},
            )
            durations["resume"].append(elapsed)
            restored = resumed.json().get("saved_answers", {}) if resumed.status_code == 200 else {}
            if resumed.status_code != 200 or restored.get(str(questions[0]["id"])) != "A":
                fail("resume", str(resumed.status_code) if resumed.status_code != 200 else "draft_mismatch")
                return None
            return user, attempt_id, answers, proctor_token

        prepared = [item for item in await asyncio.gather(*(prepare(user) for user in users[:level])) if item]

        async def submit_twice(item):
            user, attempt_id, answers, proctor_token = item
            payload = {"attempt_id": attempt_id, "answers": answers, "coding_submissions": {},
                       "proctor_token": proctor_token}
            results = await asyncio.gather(
                request(client, user, "POST", "/api/assessment/submit", json=payload),
                request(client, user, "POST", "/api/assessment/submit", json=payload),
            )
            bodies = []
            for response, elapsed in results:
                durations["submit"].append(elapsed)
                if response.status_code != 200:
                    fail("submit", str(response.status_code))
                else:
                    bodies.append(response.json())
            if len(bodies) == 2 and bodies[0] != bodies[1]:
                fail("submit", "retry_result_mismatch")

        await asyncio.gather(*(submit_twice(item) for item in prepared))

        # One lightweight compiler request per enabled language measures provider health.
        probes = [
            ("python", "3.10.0", "solution.py", "print('pilot-ok')"),
            ("c++", "10.2.0", "solution.cpp", "#include <iostream>\nint main(){std::cout << \"pilot-ok\";}"),
            ("java", "15.0.2", "Main.java", "public class Main { public static void main(String[] a) { System.out.print(\"pilot-ok\"); } }"),
            ("javascript", "18.15.0", "solution.js", "console.log('pilot-ok')"),
        ]
        for language, version, filename, code in probes:
            response, elapsed = await request(
                client, users[0], "POST", "/api/code/execute-raw",
                json={"language": language, "version": version, "files": [{"name": filename, "content": code}]},
            )
            durations["compiler"].append(elapsed)
            body = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
            run = body.get("run") or {}
            if response.status_code != 200 or run.get("code") != 0 or "pilot-ok" not in run.get("stdout", ""):
                fail(f"compiler_{language}", str(response.status_code))

    print(f"stage users={level} attempts_prepared={len(prepared)}")
    for step, samples in durations.items():
        if samples:
            print(f"  {step}: n={len(samples)} p50={percentile(samples, .50):.3f}s p95={percentile(samples, .95):.3f}s p99={percentile(samples, .99):.3f}s")
    print(f"  failures={failures or 'none'}")
    return not failures and len(prepared) == level


async def main() -> int:
    parser = argparse.ArgumentParser(description="Run isolated assessment and compiler pilot stages against staging")
    parser.add_argument("--levels", default="1,5,10", help="Comma-separated concurrency levels")
    args = parser.parse_args()

    origin = validate_staging_origin(os.environ.get("STAGING_BASE_URL", ""))
    users_file = Path(os.environ.get("STAGING_TEST_USERS_FILE", ""))
    if not users_file.is_file():
        raise ValueError("Set STAGING_TEST_USERS_FILE to the private staging token CSV")
    users = load_users(users_file)
    levels = [int(value) for value in args.levels.split(",") if value.strip()]
    if not levels or any(level < 1 for level in levels) or sorted(set(levels)) != levels:
        raise ValueError("Levels must be positive, unique, and ascending")
    if levels[-1] > len(users):
        raise ValueError("The largest level exceeds the number of staging accounts in the token CSV")

    print(f"Staging pilot target host={urlparse(origin).hostname}; account_count={len(users)}; levels={levels}")
    for level in levels:
        if not await run_stage(origin, users, level):
            print("Stage failed; stopping before the next concurrency step.")
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
