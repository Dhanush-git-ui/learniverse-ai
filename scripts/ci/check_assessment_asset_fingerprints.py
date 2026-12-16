#!/usr/bin/env python3
"""Fail if protected assessment-bank text appears in production frontend assets.

Only source-derived SHA-256 identifiers and asset paths are printed. Protected
question, answer, explanation, and test-case text is never written to stdout.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Iterator


ROOT = Path(__file__).resolve().parents[2]
# Bank files in QUESTION_BANK_DIR (they are not in git). Every one that is present is
# fingerprinted; at least one must be. CI points QUESTION_BANK_DIR at the synthetic
# test banks; run it against the private banks before a release.
PROTECTED_SOURCES = (
    "questions.json",
    "placement_coding_questions.json",
    "assessment_question_templates.json",
    "assessment_coding_suite.json",
    "admin_question_bank.json",
    "admin_supplemental_question_bank.json",
    "admin_company_practice_batch_001.json",
    "admin_generated_batch_001.json",
    "admin_coding_question_bank.json",
)
# Answer-bearing bundles that are committed (relative to the repository root).
REPOSITORY_SOURCES = (
    "backend/data/company_based_question_bank.json",
)
TEXT_FIELDS = {
    "question", "prompt", "answer", "correct_answer", "correctanswer",
    "correct_option", "correctoption", "explanation", "referencesolution",
    "reference_solution", "testcases", "test_cases", "optionexplanations",
    "option_explanations", "sampleexplanation", "sample_explanation",
}
QUESTION_FIELDS = {"question", "prompt"}
ASSET_SUFFIXES = {".html", ".js", ".mjs", ".cjs", ".css", ".json"}
MIN_MARKER_LENGTH = 72


def _normalized(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().casefold()


def _walk_records(value: Any) -> Iterator[dict[str, Any]]:
    if isinstance(value, dict):
        normalized_keys = {str(key).casefold().replace("-", "_") for key in value}
        has_prompt = bool(normalized_keys & QUESTION_FIELDS)
        has_answer = any(
            key in normalized_keys
            for key in ("answer", "correct_answer", "correctanswer", "correct_option", "correctoption", "testcases", "test_cases", "referencesolution", "reference_solution")
        )
        if has_prompt and has_answer:
            yield value
        for child in value.values():
            yield from _walk_records(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk_records(child)


def _iter_sensitive_text(value: Any, key: str = "") -> Iterator[str]:
    normalized_key = key.casefold().replace("-", "_")
    if isinstance(value, dict):
        for child_key, child in value.items():
            yield from _iter_sensitive_text(child, str(child_key))
    elif isinstance(value, list):
        for child in value:
            yield from _iter_sensitive_text(child, key)
    elif isinstance(value, str) and normalized_key in TEXT_FIELDS:
        yield value


def _bank_dir() -> Path:
    raw = os.environ.get("QUESTION_BANK_DIR", "").strip()
    if not raw or not Path(raw).is_dir():
        raise RuntimeError("QUESTION_BANK_DIR must name the question bank folder (docs/deployment/QUESTION_BANKS.md)")
    return Path(raw)


def _load_fingerprints() -> dict[str, str]:
    markers: dict[str, str] = {}
    bank = _bank_dir()
    present = [(relative, bank / relative) for relative in PROTECTED_SOURCES if (bank / relative).is_file()]
    if not present:
        raise RuntimeError("No protected question bank file found in QUESTION_BANK_DIR")
    present += [(relative, ROOT / relative) for relative in REPOSITORY_SOURCES if (ROOT / relative).is_file()]

    for relative, path in present:
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise RuntimeError(f"Could not read protected source: {relative} ({type(exc).__name__})") from exc

        records = list(_walk_records(payload))
        if not records:
            raise RuntimeError(f"No answer-bearing assessment records found in {relative}")

        for record in records:
            record_fingerprint = hashlib.sha256(
                (relative + "\0" + json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":"))).encode("utf-8")
            ).hexdigest()[:16]
            for text in _iter_sensitive_text(record):
                marker = _normalized(text)
                if len(marker) < MIN_MARKER_LENGTH:
                    continue
                fingerprint = hashlib.sha256((relative + "\0" + marker).encode("utf-8")).hexdigest()[:16]
                # Fingerprint the full prompt/answer string and a long stable
                # prefix so minification or surrounding object syntax is fine.
                markers.setdefault(marker, fingerprint)
                markers.setdefault(marker[:MIN_MARKER_LENGTH], fingerprint)
                escaped = _normalized(json.dumps(text, ensure_ascii=False)[1:-1])
                if len(escaped) >= MIN_MARKER_LENGTH:
                    markers.setdefault(escaped, fingerprint)
                    markers.setdefault(escaped[:MIN_MARKER_LENGTH], fingerprint)
            compact_record = json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            if len(compact_record) >= MIN_MARKER_LENGTH:
                markers.setdefault(_normalized(compact_record), record_fingerprint)

    if not markers:
        raise RuntimeError("No sufficiently long protected content fingerprints were generated")
    return markers


def check_assets(asset_dir: Path) -> tuple[int, list[tuple[str, str]]]:
    if not asset_dir.is_dir():
        raise RuntimeError("Production asset directory does not exist")
    markers = _load_fingerprints()
    marker_pattern = re.compile("|".join(re.escape(marker) for marker in sorted(markers, key=len, reverse=True)))
    assets = [path for path in asset_dir.rglob("*") if path.is_file() and path.suffix.casefold() in ASSET_SUFFIXES]
    if not assets:
        raise RuntimeError("No production text assets found to scan")

    matches: list[tuple[str, str]] = []
    for asset in assets:
        content = asset.read_text(encoding="utf-8", errors="ignore").casefold()
        content = re.sub(r"\\[nrt]", " ", content)
        content = re.sub(r"\s+", " ", content)
        for match in marker_pattern.finditer(content):
            marker = match.group(0)
            fingerprint = markers.get(marker)
            if fingerprint:
                matches.append((asset.relative_to(asset_dir).as_posix(), fingerprint))

    return len(assets), sorted(set(matches))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--assets-dir", type=Path, default=ROOT / "dist")
    args = parser.parse_args()
    try:
        assets_scanned, matches = check_assets(args.assets_dir.resolve())
    except RuntimeError as exc:
        print(f"Assessment asset fingerprint check could not complete: {exc}", file=sys.stderr)
        return 2

    if matches:
        print(f"Protected assessment content detected in {len(matches)} production asset match(es):", file=sys.stderr)
        for asset, fingerprint in matches:
            print(f"- asset={asset} fingerprint={fingerprint}", file=sys.stderr)
        return 1

    print(f"Assessment asset fingerprint check passed: {assets_scanned} production assets scanned; no protected fingerprints matched.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
