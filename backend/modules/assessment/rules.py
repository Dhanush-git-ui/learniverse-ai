"""Exam rules shared by every step: limits, final statuses, violation counting, UTC times."""
import logging
import os
from datetime import datetime, timezone, timedelta


logger = logging.getLogger("learniverse.assessment")


MAX_ALLOWED_VIOLATIONS = 3
# A note for the invigilator, not misconduct: it never counts towards the limit.
NO_CAMERA_EVENT = "no_camera"


def counted_events(events) -> list:
    return [event for event in events or [] if event.get("type") != NO_CAMERA_EVENT]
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
