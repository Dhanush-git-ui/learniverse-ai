"""Scan tracked files and new commits without logging any matched secret values."""

import argparse
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
RULES = {
    "private-key": re.compile(r"-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----"),
    "provider-token": re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{45,}|AIza[A-Za-z0-9_-]{35}|sk-or-v1-[A-Fa-f0-9]{50,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b"),
    "database-uri": re.compile(r"\bpostgres(?:ql)?(?:\+[a-z0-9_]+)?://[^\s/:'\"<>]+:([^\s/@'\"<>]+)@([^\s/:'\"<>]+)", re.I),
}
EXAMPLE_PASSWORDS = {"password", "pass", "yourpassword", "your_password", "your-password", "your_db_password", "your-postgres-password",
                     "your_secure_password", "postgres_password", "postgres-password", "change_me", "changeme", "secure_password"}
FIXTURE_HOSTS = {"localhost", "127.0.0.1", "postgres", "host", "example.com", "hostname", "your-db-host"}


def git(*args: str) -> bytes:
    return subprocess.check_output(["git", *args], cwd=ROOT)


def findings(contents: str):
    for number, line in enumerate(contents.splitlines(), start=1):
        for rule, pattern in RULES.items():
            for match in pattern.finditer(line):
                if rule == "database-uri":
                    raw_password, raw_host = match.groups()
                    password, host = unquote(raw_password).lower(), unquote(raw_host).lower()
                    if re.fullmatch(r"\$\{?[A-Za-z_][A-Za-z0-9_]*\}?", raw_password):
                        continue
                    if password in EXAMPLE_PASSWORDS or (password in {"postgres", "test", "pass"} and host in FIXTURE_HOSTS):
                        continue
                yield rule, number
                break


def paths(data: bytes):
    return (name for name in data.decode("utf-8", errors="surrogateescape").split("\0") if name)


def scan_file(path: str, data: bytes, location: str):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = data.decode("utf-16", errors="replace")
    elif b"\x00" in data[:4096]:
        return 0
    else:
        text = data.decode("utf-8", errors="replace")
    safe_path = "[redacted path]" if any(pattern.search(path) for pattern in RULES.values()) else ascii(path)
    count = 0
    for rule, line in findings(text):
        print(f"{location} {safe_path}:{line} {rule} [redacted]")
        count += 1
    return count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Trusted event base commit for scanning newly introduced history")
    args = parser.parse_args()
    if args.base and not re.fullmatch(r"[a-fA-F0-9]{40}", args.base):
        parser.error("--base must be a full Git hash")
    count = 0
    for path in paths(git("ls-files", "-z")):
        file = ROOT / path
        if file.is_file() and not file.is_symlink():
            count += scan_file(path, file.read_bytes(), "worktree")
    if args.base and args.base != "0" * 40:
        for commit in git("rev-list", "--no-merges", f"{args.base}..HEAD").decode("ascii").splitlines():
            for path in paths(git("diff-tree", "--root", "-r", "--name-only", "--no-commit-id", "--diff-filter=ACMR", "-z", commit)):
                count += scan_file(path, git("show", f"{commit}:{path}"), commit[:12])
    print(f"Secret scan {'requires review' if count else 'passed'} ({count} redacted matches).")
    return int(count != 0)


if __name__ == "__main__":
    sys.exit(main())
