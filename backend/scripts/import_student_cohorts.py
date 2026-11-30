"""Load official cohort metadata into the assessment database."""
import argparse
import json
import os
from pathlib import Path
import sys

from dotenv import load_dotenv
import psycopg2
from psycopg2.extras import execute_values


BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
from placement_assessment_system.scheduled_tests import normalize_cohort_record


def read_cohorts(path: Path) -> list[tuple[str, str, str, str]]:
    records = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(records, list) or not records:
        raise ValueError("Expected a nonempty array of official cohort records.")
    cohorts = {}
    for index, record in enumerate(records, start=1):
        if not isinstance(record, dict):
            raise ValueError(f"Record {index} is not an object.")
        try:
            row = normalize_cohort_record(record)
        except ValueError as error:
            raise ValueError(f"Record {index}: {error}") from error
        if row[0] in cohorts:
            raise ValueError(f"Record {index} repeats a roll number.")
        cohorts[row[0]] = row
    return list(cohorts.values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("json_file", type=Path)
    parser.add_argument("--apply", action="store_true", help="Persist the validated cohort records.")
    args = parser.parse_args()
    try:
        rows = read_cohorts(args.json_file)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Cohort file rejected: {error}\n")
    print(f"Validated {len(rows)} students across {len({row[1:] for row in rows})} cohorts.")
    if not args.apply:
        return
    load_dotenv(BACKEND / ".env")
    if not os.environ.get("DATABASE_URL"):
        parser.exit(1, "DATABASE_URL must be set to the intended assessment database.\n")
    with psycopg2.connect(os.environ["DATABASE_URL"]) as connection, connection.cursor() as cursor:
        execute_values(cursor, """
            INSERT INTO student_cohort_memberships (roll_number, academic_year, department, section)
            VALUES %s
            ON CONFLICT (roll_number) DO UPDATE
            SET academic_year=EXCLUDED.academic_year, department=EXCLUDED.department, section=EXCLUDED.section
        """, rows)
    print(f"Saved cohort data for {len(rows)} students.")


if __name__ == "__main__":
    main()
