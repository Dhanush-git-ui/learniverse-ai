"""Build the CDC aptitude bank and the training batch list.

    python scripts/build_cdc_aptitude_bank.py "Aptitude test.xlsx" --rolls "path/to/group-roll-numbers" --out "path/to/folder"

The workbook uses the upload template: an MCQ sheet with Section and Topic columns.
Rows in the "Mixed aptitude" section are the pool for the random extra questions; every
other row needs a Topic, and every topic needs the same number of questions.
--rolls is a folder of "<batch> - roll numbers.csv" files (a Roll Number column, or else
the first column). Writes cdc_aptitude_bank.json and cdc_training_rosters.json. Both hold
private data: keep them out of Git and upload them next to the other bank files
(QUESTION_BANK_DIR, Render Secret Files in production). Nothing is written on any error.
"""
import argparse
import csv
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import HTTPException  # noqa: E402

from modules.assessment.assessment_workbooks import parse_workbook  # noqa: E402
from modules.assessment.cdc_aptitude import BANK_FILE, ROSTER_FILE, AptitudeBank, Batch  # noqa: E402


def build_bank(path: Path, per_topic: int, extra: int, name: str, track: str) -> tuple[dict, list[str]]:
    try:
        rows = parse_workbook(path.read_bytes(), path.name)
    except HTTPException as exc:
        return {}, [f"{path.name}: {exc.detail}"]
    problems = [f"{path.name}: {row.get('sheet') or 'Row'} {row['row_number']}: {' '.join(row['errors'])}"
                for row in rows if row["errors"]]
    questions = [{key: value for key, value in row.items() if key not in {"errors", "import_errors"}} for row in rows]
    bank = AptitudeBank.model_validate({"name": name, "track": track, "per_topic": per_topic, "extra": extra,
                                        "questions": questions})
    try:
        bank.check()
    except ValueError as exc:
        problems.append(f"{path.name}: {exc}")
    return bank.model_dump(exclude_defaults=True), problems


def build_batches(folder: Path) -> tuple[list[dict], list[str]]:
    batches, problems = [], []
    for path in sorted(folder.glob("*.csv")):
        name = path.stem.partition(" - ")[0].strip()
        with path.open(encoding="utf-8-sig", newline="") as handle:
            rows = list(csv.reader(handle))
        if not rows:
            problems.append(f"{path.name}: empty file")
            continue
        header = [cell.strip().casefold() for cell in rows[0]]
        column = header.index("roll number") if "roll number" in header else 0
        start = 1 if "roll number" in header else 0
        rolls = [row[column] for row in rows[start:] if len(row) > column and row[column].strip()]
        batches.append(Batch.model_validate({"name": name, "roll_numbers": rolls}).model_dump())
    return batches, problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--rolls", type=Path, required=True, help="folder of '<batch> - roll numbers.csv' files")
    parser.add_argument("--out", type=Path, default=Path("."), help="folder to write the two files into")
    parser.add_argument("--per-topic", type=int, default=4)
    parser.add_argument("--extra", type=int, default=2)
    parser.add_argument("--name", default="Aptitude")
    parser.add_argument("--track", default="Quantitative & logical reasoning")
    args = parser.parse_args()
    bank, problems = build_bank(args.workbook, args.per_topic, args.extra, args.name, args.track)
    batches, batch_problems = build_batches(args.rolls)
    problems += batch_problems
    if not batches:
        problems.append(f"{args.rolls}: no roll number files")
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 1
    (args.out / BANK_FILE).write_text(json.dumps(bank, ensure_ascii=False), encoding="utf-8")
    (args.out / ROSTER_FILE).write_text(json.dumps({"groups": batches}, ensure_ascii=False), encoding="utf-8")
    summary = AptitudeBank.model_validate(bank).pattern()
    print(f"{BANK_FILE}: {len(bank['questions'])} questions, {len(summary['topics'])} topics, "
          f"{summary['questions']} per student")
    print(f"{ROSTER_FILE}: {len(batches)} batches, {sum(len(b['roll_numbers']) for b in batches)} roll numbers")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
