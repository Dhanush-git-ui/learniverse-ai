"""Exam rules shared by every step: limits, final statuses, violation counting, UTC times."""
import logging
import os
from datetime import datetime, timezone, timedelta


logger = logging.getLogger("learniverse.assessment")


# At this many violations the attempt is flagged for an admin to review, and the student may carry on.
FLAG_VIOLATIONS = 3
# At this many it is submitted at once and disqualified.
MAX_ALLOWED_VIOLATIONS = 5
# A note for the invigilator, not misconduct: it never counts towards the limit.
NO_CAMERA_EVENT = "no_camera"
# An admin's decision on a flagged attempt, kept with the attempt's events.
REVIEW_EVENT = "admin_review"
NOTE_EVENTS = {NO_CAMERA_EVENT, REVIEW_EVENT}
# Signals that are never violations (too many false strikes): older pages may still send them, and they are ignored.
IGNORED_EVENTS = {"camera_disconnected", "face_missing", "pointer_left_window"}
# Blocked and logged for the invigilator, but only a warning: these never count towards the limit.
WARNING_EVENTS = {"copy_paste_attempt", "copy_attempt", "paste_attempt",
                  "tab_switch_attempt", "devtools_attempt", "export_attempt", "viewport_shrunk"}
# The exception: a paste soon after leaving the test may bring in outside text, so it is a violation.
PASTE_EVENT = "paste_attempt"
PASTE_AFTER_LEAVING = "paste_after_leaving"
LEAVING_EVENTS = {"tab_switch", "window_blur", "fullscreen_exit", "page_exit"}
PASTE_AFTER_LEAVING_WINDOW = timedelta(seconds=60)
# Browser pop-ups and late notifications take focus as a test opens, so these only warn at first.
SETTLING_EVENTS = {"window_blur", "fullscreen_exit"}
SETTLING_IN = timedelta(seconds=60)
# The first time a student leaves or reloads the page is a warning. Later ones count.
PAGE_EXIT = "page_exit"
# One interruption often sends several signals. Anything this soon after a counted violation belongs to it.
SAME_INTERRUPTION = timedelta(seconds=10)
# Warnings do not end an attempt, so cap how many uncounted events one attempt can store.
MAX_UNCOUNTED_EVENTS = 200


def counted_events(events) -> list:
    """The violations that count towards the limit. Events saved before "counted" existed all count."""
    return [event for event in events or []
            if event.get("type") not in NOTE_EVENTS and event.get("counted", True)]


def review_state(events, status=None) -> str:
    """"flagged", or what an admin decided ("cleared", "cancelled", "zeroed"), or "" when there is nothing to review."""
    reviews = [event for event in events or [] if event.get("type") == REVIEW_EVENT]
    last = reviews[-1] if reviews else {}
    if last.get("decision") in {"cancelled", "zeroed"}:
        return last["decision"]
    # A cleared flag comes back with the next violation.
    violations = len(counted_events(events))
    if status != "disqualified" and violations >= FLAG_VIOLATIONS and violations > last.get("violations", 0):
        return "flagged"
    return last.get("decision", "")


def is_paste_after_leaving(events, nothing_typed_since, now) -> bool:
    """Whether a paste follows leaving the test: within a minute, or later with nothing typed in between."""
    left = [event for event in events or [] if event.get("type") in LEAVING_EVENTS]
    if not left:
        return False
    left_at = _as_utc(left[-1].get("timestamp"))
    return bool(nothing_typed_since) or (left_at is not None and now - left_at <= PASTE_AFTER_LEAVING_WINDOW)


def is_new_violation(events, kind, now, started_at=None) -> bool:
    """Whether this signal is a violation of its own, not a warning or part of the previous interruption."""
    if kind in WARNING_EVENTS:
        return False
    started_at = _as_utc(started_at)
    if kind in SETTLING_EVENTS and started_at is not None and now - started_at <= SETTLING_IN:
        return False
    if kind == PAGE_EXIT and not any(event.get("type") == PAGE_EXIT for event in events or []):
        return False
    counted = counted_events(events)
    previous = _as_utc(counted[-1].get("timestamp")) if counted else None
    return previous is None or now - previous > SAME_INTERRUPTION


# Plain words for each proctoring signal, shown to admins next to every violation.
VIOLATION_LABELS = {
    "tab_switch": "Switched tab or app",
    "tab_switch_attempt": "Tried to switch tab (shortcut)",
    "window_blur": "Left the exam window",
    "fullscreen_exit": "Exited fullscreen",
    "page_exit": "Tried to leave or reload the page",
    "viewport_shrunk": "Exam view shrank (side panel such as Gemini/Copilot)",
    "pointer_left_window": "Mouse left the exam window",
    "dual_screen": "Second screen connected",
    "camera_disconnected": "Camera turned off or disconnected",
    "copy_paste_attempt": "Tried to copy or paste",
    "paste_attempt": "Tried to paste",
    "paste_after_leaving": "Paste after leaving the test",
    "devtools_attempt": "Tried to open developer tools",
    "screenshot_attempt": "Tried to take a screenshot",
    "export_attempt": "Tried to save or print the page",
}


def violation_label(kind) -> str:
    kind = str(kind or "unknown")
    return VIOLATION_LABELS.get(kind, kind.replace("_", " ").capitalize())


def violation_log(events) -> list:
    """Each proctoring event with its reason, its time and whether it counted, oldest first."""
    return [{"type": str(event.get("type") or "unknown"), "label": violation_label(event.get("type")),
             "details": str(event.get("details") or ""), "at": str(event.get("timestamp") or ""),
             "counted": event.get("counted", True)}
            for event in events or [] if event.get("type") not in NOTE_EVENTS]
PLACEMENT_TEST_ID = "placement_assessment_v1"
FINAL_ASSESSMENT_STATUSES = {"completed", "auto_submitted", "disqualified"}


def _as_utc(value):
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return None


# A save sent as a section ends may arrive a little late.
SECTION_SAVE_GRACE = timedelta(seconds=20)
