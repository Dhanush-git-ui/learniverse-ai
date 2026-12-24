"""Make compressed copies of private bank files, small enough for Render secret files.

    python backend/scripts/compress_bank_file.py <bank.json> [more.json ...] --out <folder>

Each copy keeps its file name and is plain text that can be pasted into a secret file. The
backend reads it like the original (modules/assessment/bank_files.py). The copies still
hold the answer keys: keep them private.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from modules.assessment.bank_files import compressed, read_json  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--out", required=True, type=Path, help="private folder for the compressed copies")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for source in args.files:
        target = args.out / source.name
        if target.resolve() == source.resolve():
            raise SystemExit(f"--out must not be the folder that holds {source.name}: the original would be replaced.")
        data = read_json(source)
        target.write_text(compressed(data), encoding="utf-8")
        if read_json(target) != data:
            raise SystemExit(f"{target} does not read back the same as {source}. Do not use it.")
        print(f"{source.name}: {source.stat().st_size:,} -> {target.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
