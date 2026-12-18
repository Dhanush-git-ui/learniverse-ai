"""Exam rules shared by every step: limits, final statuses, violation counting, UTC times."""
import logging
import os
from datetime import datetime, timezone, timedelta


logger = logging.getLogger("learniverse.assessment")


MAX_ALLOWED_VIOLATIONS = 3
# A note for the invigilator, not misconduct: it never counts towards the limit.
NO_CAMERA_EVENT = "no_camera"
# Signals that are never violations (too many false strikes): older pages may still send them, and they are ignored.
IGNORED_EVENTS = {"camera_disconnected", "face_missing", "pointer_left_window"}


def counted_events(events) -> list:
    return [event for event in events or [] if event.get("type") != NO_CAMERA_EVENT]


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
    "devtools_attempt": "Tried to open developer tools",
    "screenshot_attempt": "Tried to take a screenshot",
    "export_attempt": "Tried to save or print the page",
}


def violation_label(kind) -> str:
    kind = str(kind or "unknown")
    return VIOLATION_LABELS.get(kind, kind.replace("_", " ").capitalize())


def violation_log(events) -> list:
    """Each counted violation with its reason and time, oldest first."""
    return [{"type": str(event.get("type") or "unknown"), "label": violation_label(event.get("type")),
             "details": str(event.get("details") or ""), "at": str(event.get("timestamp") or "")}
            for event in counted_events(events)]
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
