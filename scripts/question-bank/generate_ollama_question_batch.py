"""Generate a local MCQ draft bundle for the Learniverse question bank."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from collections import deque
from pathlib import Path
from random import Random
from typing import Annotated, Literal, TypeVar
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from import_admin_question_bank import CATEGORIES, ROOT


OLLAMA_CHAT = "http://127.0.0.1:11434/api/chat"
OPTIONS = "ABCD"
Option = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Explanation = Annotated[str, StringConstraints(strip_whitespace=True, min_length=10, max_length=1000)]


class GeneratedMCQ(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=20, max_length=2500)]
    options: list[Option] = Field(min_length=4, max_length=4)
    correctAnswer: Literal["A", "B", "C", "D"]
    explanation: Explanation
    optionExplanations: list[Explanation] = Field(min_length=4, max_length=4)

    @model_validator(mode="after")
    def check_options(self):
        if len({normalize_option(option) for option in self.options}) != len(self.options):
            raise ValueError("The options must be distinct.")
        if len({normalize_option(note) for note in self.optionExplanations}) != len(self.optionExplanations):
            raise ValueError("Each option must have its own explanation.")
        return self


class GeneratedTrace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    structure: Literal["stack", "queue"]
    operations: list[Annotated[str, StringConstraints(pattern=r"^(add:-?[0-9]{1,3}|remove|peek)$")]] = Field(
        min_length=6, max_length=10,
    )


ResponseModel = TypeVar("ResponseModel", bound=BaseModel)


def normalize_option(text: str) -> str:
    return " ".join(text.casefold().split())


def normalize_prompt(text: str) -> str:
    return re.sub(r"[\W_]+", " ", text.casefold()).strip()


def known_prompts(additional: list[Path]) -> set[str]:
    # The admin bundles live in QUESTION_BANK_DIR (not in git); the company-based bundle is committed.
    bank_dir = os.environ.get("QUESTION_BANK_DIR", "").strip()
    paths = [
        *((Path(bank_dir).glob("admin_*.json")) if bank_dir and Path(bank_dir).is_dir() else ()),
        *(ROOT / "backend" / "data").glob("company_based_question_bank.json"),
        *additional,
    ]
    return {
        normalize_prompt(question["prompt"])
        for path in paths
        for question in json.loads(path.read_text(encoding="utf-8-sig")).get("questions", [])
        if isinstance(question.get("prompt"), str)
    }


def ask_ollama(args: argparse.Namespace, recent: list[dict], response_model: type[ResponseModel], instructions: str) -> ResponseModel:
    schema = response_model.model_json_schema()
    task = {
        "category": args.category, "topic": args.topic, "role": args.role,
        "difficulty": args.difficulty, "recent_questions_to_avoid": [question["prompt"][:250] for question in recent[-4:]],
    }
    payload = {
        "model": args.model, "stream": False, "think": False, "format": schema,
        "options": {"temperature": 0.45, "num_ctx": 4096, "num_predict": 1200},
        "messages": [
            {"role": "system", "content": instructions},
            {"role": "user", "content": json.dumps({"task": task, "schema": schema}, ensure_ascii=False)},
        ],
    }
    request = Request(OLLAMA_CHAT, data=json.dumps(payload).encode("utf-8"), headers={"Content-Type": "application/json"})
    # Use loopback directly even when the machine has an HTTP proxy configured.
    with build_opener(ProxyHandler({})).open(request, timeout=180) as response:
        result = json.load(response)
    if result.get("done_reason") == "length":
        raise ValueError("Ollama truncated the response.")
    return response_model.model_validate_json(result["message"]["content"])


def mcq_from_trace(trace: GeneratedTrace) -> GeneratedMCQ:
    if trace.operations[-1] not in {"remove", "peek"}:
        raise ValueError("A trace must finish with a removal or peek.")
    inserted = [int(operation[4:]) for operation in trace.operations if operation.startswith("add:")]
    if len(set(inserted)) < 4 or len(inserted) != len(set(inserted)) or "remove" not in trace.operations[:-1]:
        raise ValueError("Use at least four distinct values and an earlier removal.")

    def simulate(structure: str) -> tuple[int, list[int], list[int]]:
        items: deque[int] = deque()
        removed = []
        for operation in trace.operations[:-1]:
            if operation.startswith("add:"):
                items.append(int(operation[4:]))
            elif not items:
                raise ValueError("A trace must never access an empty structure.")
            elif operation == "remove":
                removed.append(items.pop() if structure == "stack" else items.popleft())
        if not items:
            raise ValueError("The final operation must have a value.")
        return items[-1 if structure == "stack" else 0], list(items), removed

    stack = trace.structure == "stack"
    correct, remaining, removed = simulate(trace.structure)
    other_end, _, _ = simulate("queue" if stack else "stack")
    ordering = "last-in, first-out" if stack else "first-in, first-out"
    operation_names = {"add": "push" if stack else "enqueue", "remove": "pop" if stack else "dequeue", "peek": "peek"}
    calls = []
    for operation in trace.operations:
        name, _, value = operation.partition(":")
        calls.append(f"{operation_names[name]}({value})")
    final = calls[-1]
    explanation = (
        f"Immediately before {final}, the values from the {'bottom to the top' if stack else 'front to the back'} "
        f"are {remaining}. A {trace.structure} is {ordering}, so {final} returns {correct}."
    )
    reasons = {correct: explanation}
    other_ordering = "first-in, first-out" if stack else "last-in, first-out"
    reasons.setdefault(other_end, f"This is the result when every operation follows {other_ordering} instead of {ordering}.")
    for value in remaining:
        reasons.setdefault(value, "This value remains in the structure, but it is not at the end used by the final operation.")
    for value in removed:
        reasons.setdefault(value, f"{value} was removed earlier, so it is unavailable when the final operation runs.")
    # Give distinct alternatives distinct feedback even when they reflect the same kind of mistake.
    choices = list(reasons)[:4]
    Random("|".join([trace.structure, *trace.operations])).shuffle(choices)
    return GeneratedMCQ(
        prompt=f"Start with an empty {trace.structure}. Run these operations in order: {', '.join(calls)}. What value does the final {final} return?",
        options=[str(value) for value in choices], correctAnswer=OPTIONS[choices.index(correct)],
        explanation=explanation, optionExplanations=[f"For {value}: {reasons[value]}" for value in choices],
    )


def bank_record(item: GeneratedMCQ, args: argparse.Namespace) -> dict:
    content = item.model_dump()
    identity = json.dumps([content, args.category, args.topic, args.role, args.difficulty], sort_keys=True)
    question_id = "ollama-" + hashlib.sha256(identity.encode("utf-8")).hexdigest()[:24]
    return {
        **content, "id": question_id, "answer": item.options[OPTIONS.index(item.correctAnswer)],
        "questionType": "MCQ", "category": args.category, "topic": args.topic, "subTopic": args.topic,
        "role": args.role, "difficulty": args.difficulty, "tags": ["ollama", args.topic.casefold()],
        "provenance": "AI-Generated Practice Question", "source": f"Local Ollama model {args.model}",
        "verificationStatus": "Answer and alternatives computed from the operation sequence."
        if args.verified_traces else "Response schema, distinct options, and answer-key alignment checked.",
        "reviewStatus": "Pending Review", "structuralStatus": "Structurally Validated",
        "answerStatus": "Deterministically Verified" if args.verified_traces else "Unverified",
        "sourceStatus": "No External Source", "expertReviewStatus": "Pending",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default="qwen3.5:4b")
    parser.add_argument("--category", choices=CATEGORIES, default="Data Structures and Algorithms")
    parser.add_argument("--topic", required=True)
    parser.add_argument("--role", default="Software Engineer")
    parser.add_argument("--difficulty", choices=["Easy", "Medium", "Hard"], default="Medium")
    parser.add_argument("--count", type=int, default=5)
    parser.add_argument("--verified-traces", action="store_true", help="Use Qwen to propose stack/queue traces and Python to compute their answers")
    parser.add_argument("--against", type=Path, action="append", default=[], help="Additional question bundles to check for duplicates")
    parser.add_argument("--output", type=Path, required=True, help="New JSON file to write")
    args = parser.parse_args()
    args.topic = args.topic.strip()
    args.role = args.role.strip()
    if not (1 <= args.count <= 50 and 1 <= len(args.topic) <= 100 and 1 <= len(args.role) <= 160):
        parser.error("Choose 1–50 questions, a topic of 1–100 characters, and a role of 1–160 characters.")
    if args.output.exists():
        parser.error("The output file already exists. Choose a new filename.")
    if args.verified_traces and args.category != "Data Structures and Algorithms":
        parser.error("--verified-traces uses the Data Structures and Algorithms category.")

    seen = known_prompts(args.against)
    questions = []
    attempts = 0
    while len(questions) < args.count and attempts < args.count * 3:
        attempts += 1
        try:
            if args.verified_traces:
                structure = "queue" if len(questions) % 2 else "stack"
                trace = ask_ollama(args, questions, GeneratedTrace, (
                    f"Propose one original operation sequence for a {structure}. Set the structure field to {structure}. "
                    "Use 6 to 10 operations named "
                    "add:13 (with a different small integer for each add), remove, or peek. Use at least "
                    "four adds with distinct values, and at least one remove before the final operation. "
                    "The last operation must be remove or peek. Never remove or peek from empty. "
                    "Avoid repeating numbers or sequences from recent questions. Return only the JSON object."
                ))
                if trace.structure != structure:
                    raise ValueError("The question did not cover its assigned data structure.")
                item = mcq_from_trace(trace)
            else:
                item = ask_ollama(args, questions, GeneratedMCQ, (
                    "Write one original, self-contained campus-placement MCQ that tests reasoning. "
                    "Use exactly four distinct, plausible options with one unambiguous answer. "
                    "Derive the answer first, then choose its letter. Supply a concise rationale and four "
                    "different explanations aligned to options A, B, C, D. State assumptions explicitly "
                    "and return only the JSON object. Do not claim the question came from any company."
                ))
        except HTTPError as error:
            parser.exit(1, f"Ollama rejected the request (HTTP {error.code}). Check that {args.model} is installed.\n")
        except (URLError, TimeoutError):
            parser.exit(1, "Could not complete a request to local Ollama. Check that Ollama is running.\n")
        except (ValueError, KeyError, TypeError):
            print(f"Skipped invalid response on attempt {attempts}.", flush=True)
            continue
        key = normalize_prompt(item.prompt)
        if key in seen:
            print(f"Skipped duplicate prompt on attempt {attempts}.", flush=True)
            continue
        seen.add(key)
        questions.append(bank_record(item, args))
        print(f"Drafted {len(questions)}/{args.count} questions.", flush=True)
    if len(questions) != args.count:
        parser.exit(1, f"Only {len(questions)} valid, distinct drafts after {attempts} attempts. No bundle was written.\n")

    batch_key = hashlib.sha256("\n".join(row["id"] for row in questions).encode("utf-8")).hexdigest()[:16]
    bundle = {
        "metadata": {
            "batch_id": f"ollama-{batch_key}", "source": f"Local Ollama model {args.model}",
            "source_count": attempts, "review_status": "Pending Review",
        },
        "questions": questions,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(bundle, output, indent=2, ensure_ascii=False)
        output.write("\n")
    print(f"Wrote {len(questions)} pending-review drafts to {args.output.resolve()}")


if __name__ == "__main__":
    main()
