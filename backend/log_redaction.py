"""Log redaction utilities to prevent student identifiers from entering ordinary request logs (LEV-005)."""

import logging
import re

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_ROLL_RE = re.compile(r"\b\d{2}[A-Z]\d{2}[A-Z]\d{4}\b", re.IGNORECASE)
_SENSITIVE_PATH_PREFIXES = (
    "/api/student/dashboard/",
    "/api/assessment/candidate-lookup/",
    "/api/analytics/admin/student/",
    "/api/portfolio/",
)


def redact_student_path(path: str) -> str:
    """Replace dynamic student identifier path segments with [REDACTED]."""
    raw = str(path or "")
    for prefix in _SENSITIVE_PATH_PREFIXES:
        if raw.startswith(prefix) and len(raw) > len(prefix):
            return f"{prefix}[REDACTED]"
    return _ROLL_RE.sub("[REDACTED_ROLL]", _EMAIL_RE.sub("[REDACTED_EMAIL]", raw))


def redact_text(value: str) -> str:
    """Redact emails and student roll numbers from arbitrary log messages."""
    text = str(value or "")
    text = _EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    text = _ROLL_RE.sub("[REDACTED_ROLL]", text)
    return text


class StudentIdentifierRedactionFilter(logging.Filter):
    """Logging filter that strips student email/roll literals from formatted log messages."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
            redacted = redact_text(rendered)
            if redacted != rendered:
                record.msg = redacted
                record.args = ()
        except Exception:
            pass
        return True
