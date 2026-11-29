"""Initialize the PostgreSQL schema and seed placement questions."""
import os
from pathlib import Path
import sys

import psycopg2
from dotenv import load_dotenv

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from migrations.run_migration import apply_migrations


def initialize_db():
    load_dotenv(BACKEND / ".env")
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise SystemExit("DATABASE_URL must point to the PostgreSQL database to initialize.")

    conn = psycopg2.connect(database_url)
    try:
        applied = apply_migrations(conn)
        print(f"Applied migrations: {', '.join(applied) or 'none pending'}")
    finally:
        conn.close()

    from placement_assessment_system.seed_questions import seed_database

    seed_database()


if __name__ == "__main__":
    initialize_db()
