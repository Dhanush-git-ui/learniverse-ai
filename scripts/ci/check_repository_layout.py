"""Fail when the repository layout breaks the rules in docs/architecture/REPOSITORY_STRUCTURE.md.

Checks tracked files only. File names are printed, never file contents.
"""

import fnmatch
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

ALLOWED_ROOT_FILES = {
    ".editorconfig", ".env.example", ".gitignore", "CONTRIBUTING.md", "README.md",
    "components.json", "docker-compose.prod.yml", "eslint.config.js", "index.html", "nginx.conf",
    "package-lock.json", "package.json", "playwright.config.ts", "postcss.config.js", "pyrightconfig.json",
    "render.staging.yaml", "skills-lock.json", "tailwind.config.ts", "tsconfig.app.json",
    "tsconfig.json", "tsconfig.node.json", "vercel.mjs", "vite.config.ts", "vitest.config.ts",
}
# Existing files that should leave the repository root. Remove each entry when its file moves.
LEGACY_ROOT_FILES: set[str] = set()
ALLOWED_ROOT_DIRS = {".agents", ".github", "backend", "data-engine", "docs", "e2e", "public", "scripts", "src"}

FORBIDDEN_PATTERNS = [
    ("local database", "*.db"), ("local database", "*.sqlite"), ("local database", "*.sqlite3"),
    ("local database", "*.db-wal"), ("local database", "*.db-shm"),
    ("environment file", ".env"), ("environment file", "*/.env"), ("environment file", ".env.*"), ("environment file", "*/.env.*"),
    ("student data", "exam-data/*"), ("student data", "audit/*"),
    ("student data", "backend/data/students_roster*"),
    ("student data", "*Responses*.csv"), ("student data", "*Responses*.xlsx"),
    ("student data", "*Submissions*.csv"), ("student data", "*Submissions*.json"),
    # Question banks hold answer keys; they are read from QUESTION_BANK_DIR.
    ("answer-bearing question bank", "questions.csv"), ("answer-bearing question bank", "questions.json"),
    ("answer-bearing question bank", "questions.xlsx"), ("answer-bearing question bank", "admin_*question_bank.json"),
    ("answer-bearing question bank", "admin_*_batch_*.json"),
    ("answer-bearing question bank", "assessment_question_templates.json"),
    ("answer-bearing question bank", "placement_coding_questions.json"),
    ("answer-bearing question bank", "assessment_coding_suite.json"),
    ("answer-bearing question bank", "backend/data/*.xlsx"),
    ("answer-bearing question bank", "cdc_training_banks*.json"), ("answer-bearing question bank", "cdc_aptitude_bank.json"),
    ("student data", "cdc_training_rosters*.json"),
]
ALLOWED_EXCEPTIONS = {".env.example", "backend/.env.example"}
# Synthetic banks for the tests carry the real file names on purpose. The AI tutor
# eval set is synthetic too: prompts and expected key points, no exam answer keys.
ALLOWED_PREFIXES = ("backend/tests/fixtures/question_bank/", "backend/services/ai_tutor/eval/")


def tracked_files() -> list[str]:
    out = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT)
    return [name for name in out.decode("utf-8").split("\0") if name]


def check(files: list[str]) -> list[str]:
    problems: list[str] = []
    for name in files:
        parts = name.split("/")
        if len(parts) == 1:
            if name not in ALLOWED_ROOT_FILES and name not in LEGACY_ROOT_FILES:
                problems.append(f"{name}: new file at the repository root; see docs/architecture/REPOSITORY_STRUCTURE.md")
        elif parts[0] not in ALLOWED_ROOT_DIRS:
            problems.append(f"{name}: top-level folder '{parts[0]}' is not part of the layout")
        if name in ALLOWED_EXCEPTIONS or name.endswith(".env.example") or name.startswith(ALLOWED_PREFIXES):
            continue
        for reason, pattern in FORBIDDEN_PATTERNS:
            if fnmatch.fnmatch(name, pattern) or fnmatch.fnmatch(name.rsplit("/", 1)[-1], pattern):
                problems.append(f"{name}: {reason} must not be committed")
                break
    return problems


def main() -> int:
    problems = check(tracked_files())
    if problems:
        print("Repository layout problems:")
        for line in problems:
            print(f"  - {line}")
        return 1
    print("Repository layout OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
