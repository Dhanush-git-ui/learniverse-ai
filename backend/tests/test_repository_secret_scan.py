import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("check_repository_secrets", Path(__file__).resolve().parents[2] / "scripts" / "ci" / "check_repository_secrets.py")
scanner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scanner)


def test_detected_values_are_not_logged(capsys):
    token = "gh" + "p_" + "a" * 36
    database_password = "synthetic-marker-" + "aBcD001"
    sample = f"{token}\npostgresql://test:{database_password}@database.example.invalid/test\n"
    assert scanner.scan_file("example.txt", sample.encode(), "tracked") == 2
    output = capsys.readouterr().out
    assert "provider-token [redacted]" in output
    assert "database-uri [redacted]" in output
    assert token not in output
    assert database_password not in output


def test_template_uri_and_binary_assets_are_skipped(capsys):
    assert scanner.scan_file(".env.example", b"DATABASE_URL=postgresql://user:your_password@example.com/db", "tracked") == 0
    assert scanner.scan_file("deploy.sh", b"DATABASE_URL=postgresql://judge0:${DB_PASS}@postgres:5432/learniverse_db", "tracked") == 0
    assert scanner.scan_file("deploy.ps1", b"DATABASE_URL=postgresql://judge0:$DB_PASS@postgres:5432/learniverse_db", "tracked") == 0
    assert scanner.scan_file("test_db.py", b"postgresql://test:test@localhost:5432/learniverse_test", "tracked") == 0
    assert scanner.scan_file("image.bin", b"\x00not a secret", "tracked") == 0
    assert capsys.readouterr().out == ""
