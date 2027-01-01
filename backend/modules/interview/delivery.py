"""Speaking feedback from the student's spoken answers. Never part of the score."""
from __future__ import annotations

import re

FILLERS = ("um", "uh", "hmm", "you know", "i mean", "basically", "actually", "kind of", "sort of")
SLOW, FAST = 100, 170          # words a minute
SHORT, LONG = 15, 250          # words in one answer


def speaking_feedback(transcript: list[dict]) -> dict | None:
    """Pace, filler words and answer length, or None when too little was spoken to judge."""
    answers = [(str(turn.get("text") or ""), float(turn.get("speaking_seconds") or 0))
               for turn in transcript if turn.get("role") == "candidate"]
    spoken = [(text, seconds) for text, seconds in answers if seconds >= 3 and text.strip()]
    words = sum(len(text.split()) for text, _ in spoken)
    seconds = sum(seconds for _, seconds in spoken)
    if words < 30 or seconds < 15:
        return None
    joined = " . ".join(text.casefold() for text, _ in spoken)
    fillers = [{"word": filler, "count": len(re.findall(rf"\b{filler}\b", joined))} for filler in FILLERS]
    fillers = sorted((f for f in fillers if f["count"]), key=lambda f: -f["count"])
    pace = round(words * 60 / seconds)
    lengths = [len(text.split()) for text, _ in spoken]
    short, long = sum(n < SHORT for n in lengths), sum(n > LONG for n in lengths)

    tips = []
    if pace > FAST:
        tips.append("You spoke fast. Pause for a breath after each point.")
    elif pace < SLOW:
        tips.append("You spoke slowly. Decide your first sentence before you start.")
    if fillers and sum(f["count"] for f in fillers) * 100 / words >= 3:
        tips.append(f'You often said "{fillers[0]["word"]}". Try a short silence instead.')
    if short:
        tips.append("Some answers were very short. Add a reason and an example.")
    if long:
        tips.append("Some answers were very long. Give the main point first and stop after one example.")
    return {"answers": len(spoken), "words_per_minute": pace, "fillers": fillers[:4],
            "short_answers": short, "long_answers": long, "tips": tips or ["Your pace and answer length were good."]}
