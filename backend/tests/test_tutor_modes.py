import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from services.ai_tutor.rag import generator, rag_pipeline, retriever


@pytest.mark.parametrize(("mode", "raw", "instruction"), (
    ("socratic", '{"question":"What value could you track?","hint":"Start with a small example."}', "one focused question"),
    ("teacher", "First state the invariant. Then trace an example.", "structured concept explanation"),
    ("peer", "Think of it as a labelled set of drawers.", "everyday analogy"),
))
def test_selected_tutor_generates_once_with_only_its_history(monkeypatch, mode, raw, instruction):
    generate = AsyncMock(return_value=raw)
    monkeypatch.setattr(generator, "get_model", lambda: SimpleNamespace(generate_content=generate))
    monkeypatch.setattr(retriever, "retrieve_context", lambda *args: [
        {"text": "A worked example", "score": 0, "metadata": {"book": "Course notes"}},
    ])
    monkeypatch.setattr(rag_pipeline, "get_topic_questions", lambda _: [{"question": "How do you track a value?"}])
    distinct_history = [
        {"role": "user", "content": "My attempt"},
        *({"role": name, "content": f"{name} previous reply"} for name in ("socratic", "teacher", "peer")),
    ]
    result = asyncio.run(rag_pipeline.run_rag_pipeline(
        "What is my next step?", "Arrays", "DSA", distinct_history, mode,
    ))
    generate.assert_awaited_once()
    prompt = json.loads(generate.await_args.args[0])
    assert instruction in generate.await_args.kwargs["system_prompt"]
    assert prompt["student_message"] == "What is my next step?"
    assert prompt["practice_prompts"] == ["How do you track a value?"]
    assert "My attempt" in prompt["conversation"]
    for name in ("socratic", "teacher", "peer"):
        assert (f"{name} previous reply" in prompt["conversation"]) == (name == mode)
    assert result["sources"][0]["book"] == "Course notes"
    assert result["answer"]
    assert result["peer_answer"] == (result["answer"] if mode == "peer" else "")
    assert result["teacher_answer"] == ("" if mode == "peer" else result["answer"])
    if mode == "socratic":
        assert result["answer"] == "What value could you track?\n\nStart with a small example."


@pytest.mark.parametrize("provider_output", (
    "Full solution with answer and code.",
    '{"question":"What now?", "hint":"One small hint", "solution":"Full solution"}',
    '{"question":"What now? What after that?", "hint":""}',
    '{"question":"How would you check that?", "hint":"The correct answer is 42."}',
))
def test_socratic_discards_out_of_contract_replies(provider_output):
    assert generator._format_socratic_reply(provider_output) == "What is the first step you would try on this problem?"


def test_provider_unavailable_is_reported_without_a_reply(monkeypatch):
    monkeypatch.setattr(retriever, "retrieve_context", lambda *args: [])
    monkeypatch.setattr(rag_pipeline, "generate_tutor_answer", AsyncMock(side_effect=RuntimeError))
    with pytest.raises(rag_pipeline.TutorUnavailable):
        asyncio.run(rag_pipeline.run_rag_pipeline("Help", "Arrays", "DSA", mode="peer"))
