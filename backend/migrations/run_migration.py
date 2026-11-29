"""Apply the assessment baseline and numbered PostgreSQL migrations."""
from pathlib import Path
import os
import sys

import psycopg2
from dotenv import load_dotenv


MIGRATIONS = Path(__file__).resolve().parent
BACKEND = MIGRATIONS.parent
BASELINE = BACKEND / "placement_assessment_system" / "db_setup.sql"


def apply_migrations(conn, target_prefix=None):
    migrations = [
        path for path in sorted(MIGRATIONS.glob("0*.sql"))
        if "rollback" not in path.name and (not target_prefix or path.name.startswith(target_prefix))
    ]
    if target_prefix and not migrations:
        raise ValueError(f"No migrations match {target_prefix!r}")
    applied = []
    for path in (BASELINE, *migrations):
        with conn, conn.cursor() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(hashtext('learniverse.schema'))")
            cur.execute("""
                CREATE TABLE IF NOT EXISTS _migrations (
                    filename TEXT PRIMARY KEY,
                    applied_at TIMESTAMPTZ DEFAULT NOW()
                )
            """)
            cur.execute("SELECT 1 FROM _migrations WHERE filename = %s", (path.name,))
            if cur.fetchone():
                continue
            cur.execute(path.read_text(encoding="utf-8-sig"))
            cur.execute("INSERT INTO _migrations (filename) VALUES (%s)", (path.name,))
        applied.append(path.name)
    return applied


def main():
    load_dotenv(BACKEND / ".env")
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise SystemExit("DATABASE_URL must point to the PostgreSQL database to migrate.")
    conn = psycopg2.connect(database_url)
    try:
        applied = apply_migrations(conn, sys.argv[1] if len(sys.argv) > 1 else None)
        print(f"Applied migrations: {', '.join(applied) or 'none pending'}")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
