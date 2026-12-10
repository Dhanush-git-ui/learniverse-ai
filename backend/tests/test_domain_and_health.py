"""Custom website addresses and the code-runner health probe."""
import config
import readiness_service
from config import parse_origin_list


def test_origin_list_accepts_several_addresses_and_ignores_junk():
    raw = " https://a.example.com/ , https://b.example.com,*,not-a-url,,https://a.example.com "
    assert parse_origin_list(raw) == ["https://a.example.com", "https://b.example.com"]
    assert parse_origin_list("") == []


def test_every_listed_frontend_address_is_allowed(monkeypatch):
    monkeypatch.setenv("FRONTEND_URL", "https://learniverse-ai.vercel.app/,https://learniverse.phoneticedu.com")
    allowed = config.Settings().ALLOWED_ORIGINS
    assert "https://learniverse-ai.vercel.app" in allowed
    assert "https://learniverse.phoneticedu.com" in allowed
    assert "*" not in allowed


def test_default_frontend_address_stays_when_the_setting_is_missing_or_unusable(monkeypatch):
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    assert "https://learniverse-ai.vercel.app" in config.Settings().ALLOWED_ORIGINS
    monkeypatch.setenv("FRONTEND_URL", "*")
    allowed = config.Settings().ALLOWED_ORIGINS
    assert "*" not in allowed and "https://learniverse-ai.vercel.app" in allowed


def _runner_env(monkeypatch, **values):
    for name in ("CODE_EXECUTION_ENABLED", "CODE_RUNNER_ISOLATION_VERIFIED", "JUDGE0_API_KEY", "JUDGE0_URL"):
        monkeypatch.delenv(name, raising=False)
    # A key in the developer's .env must not leak into these checks.
    monkeypatch.setattr(config.settings, "JUDGE0_API_KEY", "", raising=False)
    monkeypatch.setattr(config.settings, "JUDGE0_URL", "", raising=False)
    monkeypatch.setenv("ENV", "production")
    for name, value in values.items():
        monkeypatch.setenv(name, value)


def test_health_reports_code_runner_available_when_it_is_configured(monkeypatch):
    _runner_env(
        monkeypatch,
        CODE_EXECUTION_ENABLED="true",
        CODE_RUNNER_ISOLATION_VERIFIED="true",
        JUDGE0_API_KEY="test-key",
        JUDGE0_URL="https://judge0-ce.p.rapidapi.com",
    )
    probe = readiness_service.probe_code_execution()
    assert probe["available"] is True and probe["status"] == "ok"


def test_health_reports_code_runner_unavailable_when_it_is_not_configured(monkeypatch):
    _runner_env(monkeypatch)
    assert readiness_service.probe_code_execution()["available"] is False
    _runner_env(
        monkeypatch,
        CODE_EXECUTION_ENABLED="true",
        CODE_RUNNER_ISOLATION_VERIFIED="true",
        JUDGE0_URL="https://judge0-ce.p.rapidapi.com",
    )
    assert readiness_service.probe_code_execution()["available"] is False
