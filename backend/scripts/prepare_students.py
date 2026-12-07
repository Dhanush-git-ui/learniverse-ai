"""Turn one student sheet (.xlsx or .csv) into the two files the platform needs.

Columns (first row, any order): Roll Number, Name, Email, Academic Year, Department, Section

    python scripts/prepare_students.py students.xlsx --out exam-data

Writes students_roster.json (who may sign in) and cohorts.json (who is assigned).
Nothing is written if any row has a problem. Both files hold personal data: keep
them out of Git.
"""
import argparse
import csv
import json
from pathlib import Path
import re

COLUMNS = ("rollnumber", "name", "email", "academicyear", "department", "section")


def _rows(path: Path) -> list[list[str]]:
    if path.suffix.lower() == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as handle:
            return [[cell.strip() for cell in row] for row in csv.reader(handle)]
    from openpyxl import load_workbook

    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        return [["" if cell is None else str(cell).strip() for cell in row]
                for row in workbook.active.iter_rows(values_only=True)]
    finally:
        workbook.close()


def read_students(path: Path) -> tuple[list[dict], list[str]]:
    rows = _rows(path)
    if not rows:
        return [], ["The sheet is empty."]
    header = [re.sub(r"[^a-z]", "", cell.lower()) for cell in rows[0]]
    missing = [name for name in COLUMNS if name not in header]
    if missing:
        return [], [f"Missing column(s): {', '.join(missing)}"]
    students, problems, rolls, emails = [], [], set(), set()
    for number, row in enumerate(rows[1:], start=2):
        if not any(row):
            continue
        item = {name: row[header.index(name)] if header.index(name) < len(row) else "" for name in COLUMNS}
        roll, email = item["rollnumber"].upper(), item["email"].lower()
        if not re.fullmatch(r"[A-Z0-9]{8,12}", roll):
            problems.append(f"Row {number}: roll number must be 8 to 12 letters or digits.")
        elif roll in rolls:
            problems.append(f"Row {number}: roll number appears twice.")
        if not email.endswith("@hitam.org"):
            problems.append(f"Row {number}: email must be the student's @hitam.org account.")
        elif email in emails:
            problems.append(f"Row {number}: email appears twice.")
        if not all(item[name] for name in ("name", "academicyear", "department", "section")):
            problems.append(f"Row {number}: name, academic year, department and section are required.")
        rolls.add(roll)
        emails.add(email)
        students.append({
            "roll_number": roll, "name": item["name"], "email": email, "branch": item["department"],
            "academic_year": item["academicyear"], "department": item["department"], "section": item["section"],
        })
    return students, problems


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("sheet", type=Path)
    parser.add_argument("--out", type=Path, default=Path("exam-data"))
    args = parser.parse_args()
    students, problems = read_students(args.sheet)
    if problems:
        parser.exit(1, "\n".join(problems[:50]) + f"\n{len(problems)} problem(s). Nothing was written.\n")
    args.out.mkdir(parents=True, exist_ok=True)
    roster = [{key: student[key] for key in ("roll_number", "name", "email", "branch")} for student in students]
    cohorts = [{key: student[key] for key in ("roll_number", "academic_year", "department", "section")}
               for student in students]
    for name, data in (("students_roster.json", roster), ("cohorts.json", cohorts)):
        (args.out / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    groups = {(s["academic_year"], s["department"], s["section"]) for s in students}
    print(f"Wrote {len(students)} students in {len(groups)} groups to {args.out}")


if __name__ == "__main__":
    main()
