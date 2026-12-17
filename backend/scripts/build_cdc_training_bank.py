"""Build the CDC training question bank from one workbook per training group.

    python scripts/build_cdc_training_bank.py "path/to/workbooks" --out cdc_training_banks.json

Each workbook uses the upload template (one sheet per question type). The group is the
part of the file name before " - ", for example "SW 1 - Software Engineering.xlsx" is
group "SW 1" on the "Software Engineering" track. Nothing is written if any row has an
error. The file holds answer keys: keep it out of Git and upload it next to the other
bank files (QUESTION_BANK_DIR, a Render Secret File in production).
"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import HTTPException  # noqa: E402

from modules.assessment.assessment_workbooks import CODING, MCQ, SQL, parse_workbook  # noqa: E402
from modules.assessment.cdc_training import BANK_FILE, TrainingGroup  # noqa: E402


USED_KINDS = {MCQ, CODING, SQL}


def build(folder: Path) -> tuple[list[dict], list[str]]:
    groups, problems = [], []
    for path in sorted(folder.glob("*.xls*")):
        if path.name.startswith("~$"):
            continue
        name, _, track = path.stem.partition(" - ")
        try:
            rows = parse_workbook(path.read_bytes(), path.name)
        except HTTPException as exc:
            problems.append(f"{path.name}: {exc.detail}")
            continue
        for row in rows:
            if row["errors"]:
                label = f"{row['sheet']} sheet, row" if row.get("sheet") else "Row"
                problems.append(f"{path.name}: {label} {row['row_number']}: {' '.join(row['errors'])}")
        questions = [{key: value for key, value in row.items() if key not in {"errors", "import_errors"}}
                     for row in rows]
        group = TrainingGroup.model_validate({"name": name.strip(), "track": track.strip(), "questions": questions})
        # Only MCQ, coding and SQL rows are used in a test; empty fields are left out to keep the file small.
        group.questions = [row for row in group.questions if row.kind in USED_KINDS]
        groups.append(group.model_dump(exclude_defaults=True))
    return groups, problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--out", type=Path, default=Path(BANK_FILE))
    args = parser.parse_args()
    groups, problems = build(args.folder)
    if problems or not groups:
        print("\n".join(problems) or "No workbooks found.", file=sys.stderr)
        return 1
    args.out.write_text(json.dumps({"groups": groups}, ensure_ascii=False), encoding="utf-8")
    for group in groups:
        summary = TrainingGroup.model_validate(group).summary()
        pattern = summary["pattern"]
        practical = (f" + {pattern['practical_questions']} {pattern['practical_type']}"
                     if pattern["practical_questions"] else "")
        print(f"{summary['name']:<8} {summary['question_counts']} -> {pattern['mcq_questions']} MCQ{practical}, "
              f"{pattern['total_marks']} marks")
    print(f"Wrote {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
