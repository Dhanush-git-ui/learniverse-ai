"""Governed database backup and synthetic restore verification utilities (LEV-005)."""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
from typing import Iterable

DATA_RETENTION_DAYS = 365
GOVERNED_BACKUP_TABLES = (
    "student_principals",
    "algorithm_notes",
    "auth_sessions",
    "verified_execution_attempts",
    "submission_outbox",
)


def _canonical_rows_hash(table_rows: dict[str, list[tuple]]) -> str:
    payload = json.dumps(
        {table: [list(r) for r in rows] for table, rows in sorted(table_rows.items())},
        sort_keys=True,
        default=str,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def export_sqlite_governance_snapshot(
    source_db: Path,
    backup_dir: Path,
    *,
    tables: Iterable[str] = GOVERNED_BACKUP_TABLES,
) -> dict:
    """Create a standalone SQL + checksum manifest snapshot off the HTTP request path."""
    backup_dir.mkdir(parents=True, exist_ok=True)
    sql_path = backup_dir / "snapshot.sql"
    manifest_path = backup_dir / "manifest.json"

    row_counts: dict[str, int] = {}
    table_rows: dict[str, list[tuple]] = {}

    with sqlite3.connect(source_db, timeout=5) as conn:
        dump_lines = list(conn.iterdump())
        sql_text = "\n".join(dump_lines) + "\n"
        sql_path.write_text(sql_text, encoding="utf-8")

        cur = conn.cursor()
        for table in tables:
            cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name=?", (table,))
            if not cur.fetchone():
                continue
            cur.execute(f"SELECT * FROM {table}")
            rows = cur.fetchall()
            row_counts[table] = len(rows)
            table_rows[table] = sorted(rows, key=lambda r: tuple(str(c) for c in r))

    manifest = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "retention_days": DATA_RETENTION_DAYS,
        "sql_sha256": hashlib.sha256(sql_text.encode("utf-8")).hexdigest(),
        "data_sha256": _canonical_rows_hash(table_rows),
        "row_counts": row_counts,
        "deletion_policy": "explicit_owner_approval_required",
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def restore_and_verify_sqlite_snapshot(backup_dir: Path, target_db: Path) -> dict:
    """Restore a checksummed snapshot into a clean disposable DB and verify parity."""
    sql_path = backup_dir / "snapshot.sql"
    manifest_path = backup_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    sql_text = sql_path.read_text(encoding="utf-8")

    actual_sql_hash = hashlib.sha256(sql_text.encode("utf-8")).hexdigest()
    if actual_sql_hash != manifest["sql_sha256"]:
        raise ValueError("Backup SQL checksum mismatch; aborting restore verification.")

    if target_db.exists():
        target_db.unlink()

    restored_rows: dict[str, list[tuple]] = {}
    restored_counts: dict[str, int] = {}
    with sqlite3.connect(target_db, timeout=5) as conn:
        conn.executescript(sql_text)
        cur = conn.cursor()
        for table in manifest["row_counts"]:
            cur.execute(f"SELECT * FROM {table}")
            rows = cur.fetchall()
            restored_counts[table] = len(rows)
            restored_rows[table] = sorted(rows, key=lambda r: tuple(str(c) for c in r))

    restored_data_hash = _canonical_rows_hash(restored_rows)
    if restored_counts != manifest["row_counts"] or restored_data_hash != manifest["data_sha256"]:
        raise ValueError("Restored database failed row-count or content parity verification.")

    return {
        "verified": True,
        "restored_counts": restored_counts,
        "data_sha256": restored_data_hash,
    }
