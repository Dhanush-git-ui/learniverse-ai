"""Weights, companies and benchmarks: validation and version history. A saved version never changes."""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import HTTPException
from psycopg2.extras import Json
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from modules.readiness.defaults import default_settings
from modules.readiness.engine import BENCHMARK_SKILLS, PARAMETERS


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Benchmark(_Strict):
    required: int = Field(ge=1, le=100)
    weight: int = Field(ge=1, le=100)


class Eligibility(_Strict):
    min_cgpa: Optional[float] = Field(None, ge=0, le=10)
    max_backlogs: Optional[int] = Field(None, ge=0, le=50)
    branches: list[str] = Field(default_factory=list, max_length=30)
    notes: str = Field("", max_length=1000)


class Company(_Strict):
    slug: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$", max_length=60)
    name: str = Field(min_length=1, max_length=80)
    type: Literal["service", "product"]
    active: bool = True
    verified: bool = False
    source: str = Field("", max_length=300)  # where the benchmark numbers come from
    process: str = Field("", max_length=1000)  # how the company hires
    links: list[str] = Field(default_factory=list, max_length=10)  # public pages behind process and eligibility
    benchmarks: dict[str, Benchmark]
    eligibility: Eligibility = Field(default_factory=Eligibility)

    @field_validator("benchmarks")
    @classmethod
    def _known_skills(cls, value):
        unknown = set(value) - set(BENCHMARK_SKILLS)
        if unknown:
            raise ValueError(f"Unknown skills: {', '.join(sorted(unknown))}")
        if not value:
            raise ValueError("Give at least one benchmark.")
        return value

    @field_validator("links")
    @classmethod
    def _web_links(cls, value):
        if any(not link.startswith("https://") or len(link) > 500 for link in value):
            raise ValueError("Each link must start with https://")
        return value

    @model_validator(mode="after")
    def _complete(self):
        if sum(rule.weight for rule in self.benchmarks.values()) != 100:
            raise ValueError(f"The weights for {self.name} must add up to 100.")
        if self.verified and not self.source:
            raise ValueError(f"Say where the verified benchmarks for {self.name} come from.")
        return self


class Settings(_Strict):
    weights: dict[str, int]
    companies: list[Company] = Field(max_length=100)

    @model_validator(mode="after")
    def _consistent(self):
        if set(self.weights) != set(PARAMETERS):
            raise ValueError("Give a weight for each of the ten parameters.")
        if any(not 0 <= weight <= 100 for weight in self.weights.values()) or sum(self.weights.values()) != 100:
            raise ValueError("The parameter weights must add up to 100.")
        slugs = [company.slug for company in self.companies]
        if len(set(slugs)) != len(slugs):
            raise ValueError("Two companies have the same short name.")
        return self


class SettingsUpdate(_Strict):
    base_version: int
    note: str = Field("", max_length=300)
    settings: Settings


_LOCK = "SELECT pg_advisory_xact_lock(hashtext('learniverse.pri_settings'))"


def current(cur) -> dict:
    """{version_id, settings, created_at}. Saves the defaults as version 1 the first time."""
    query = "SELECT version_id, settings, created_at FROM pri_settings_versions ORDER BY version_id DESC LIMIT 1"
    cur.execute(query)
    row = cur.fetchone()
    if row is None:
        cur.execute(_LOCK)
        cur.execute(query)
        row = cur.fetchone()
    if row is None:
        cur.execute("INSERT INTO pri_settings_versions (settings, note, created_by) VALUES (%s, %s, %s) "
                    "RETURNING version_id, settings, created_at",
                    (Json(default_settings()), "Starting estimates", "Learniverse"))
        row = cur.fetchone()
    return dict(row)


def save(cur, update: SettingsUpdate, author: str) -> int:
    """Store a new version, unless someone else saved one since this edit began."""
    cur.execute(_LOCK)
    latest = current(cur)
    if latest["version_id"] != update.base_version:
        raise HTTPException(409, "Someone else changed these settings. Reload to see their version, then make your change again.")
    cur.execute("INSERT INTO pri_settings_versions (settings, note, created_by) VALUES (%s, %s, %s) RETURNING version_id",
                (Json(update.settings.model_dump()), update.note, author))
    return cur.fetchone()["version_id"]
