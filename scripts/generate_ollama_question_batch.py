"""Generate a local MCQ draft bundle for the Learniverse question bank."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from pathlib import Path
from typing import Annotated, Literal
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


def normalize_option(text: str) -> str:
    return " ".join(text.casefold().split())


def normalize_prompt(text: str) -> str:
    return re.sub(r"[\W_]+", " ", text.casefold()).strip()


def known_prompts(additional: list[Path]) -> set[str]:
    paths = [*(ROOT / "backend" / "data").glob("admin_*.json"), *additional]
    return {
        normalize_prompt(question["prompt"])
        for path in paths
        for question in json.loads(path.read_text(encoding="utf-8-sig")).get("questions", [])
        if isinstance(question.get("prompt"), str)
    }


def ask_ollama(args: argparse.Namespace, recent: list[dict]) -> GeneratedMCQ:
    schema = GeneratedMCQ.model_json_schema()
    task = {
        "category": args.category, "topic": args.topic, "role": args.role,
        "difficulty": args.difficulty, "recent_questions_to_avoid": [question["prompt"][:250] for question in recent[-4:]],
    }
    payload = {
        "model": args.model, "stream": False, "think": False, "format": schema,
        "options": {"temperature": 0.45, "num_ctx": 4096, "num_predict": 1200},
        "messages": [
            {"role": "system", "content": (
                "Write one original campus-placement multiple choice question for Learniverse. "
                "Use a self-contained scenario and test reasoning. Avoid cloning familiar interview prompts, "
                "claiming a company asked this question, or repeating a recent question. Supply exactly four "
                "distinct plausible options with one unambiguous answer. Derive the answer before choosing "
                "its letter. Explain the correct result and the misconception behind each distractor. "
                "The four option explanations must align with options A, B, C, and D in that order. "
                "State assumptions explicitly and produce only the requested JSON object."
            )},
            {"role": "user", "content": json.dumps({"task": task, "schema": schema}, ensure_ascii=False)},
        ],
    }
    request = Request(OLLAMA_CHAT, data=json.dumps(payload).encode("utf-8"), headers={"Content-Type": "application/json"})
    # Use loopback directly even when the machine has an HTTP proxy configured.
    with build_opener(ProxyHandler({})).open(request, timeout=180) as response:
        result = json.load(response)
    if result.get("done_reason") == "length":
        raise ValueError("Ollama truncated the response.")
    return GeneratedMCQ.model_validate_json(result["message"]["content"])


def bank_record(item: GeneratedMCQ, args: argparse.Namespace) -> dict:
    content = item.model_dump()
    identity = json.dumps([content, args.category, args.topic, args.role, args.difficulty], sort_keys=True)
    question_id = "ollama-" + hashlib.sha256(identity.encode("utf-8")).hexdigest()[:24]
    return {
        **content, "id": question_id, "answer": item.options[OPTIONS.index(item.correctAnswer)],
        "questionType": "MCQ", "category": args.category, "topic": args.topic, "subTopic": args.topic,
        "role": args.role, "difficulty": args.difficulty, "tags": ["ollama", args.topic.casefold()],
        "provenance": "AI-Generated Practice Question", "source": f"Local Ollama model {args.model}",
        "verificationStatus": "Response schema, distinct options, and answer-key alignment checked.",
        "reviewStatus": "Pending Review", "structuralStatus": "Structurally Validated",
        "answerStatus": "Unverified", "sourceStatus": "No External Source", "expertReviewStatus": "Pending",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default="qwen3.5:4b")
    parser.add_argument("--category", choices=CATEGORIES, default="Data Structures and Algorithms")
    parser.add_argument("--topic", required=True)
    parser.add_argument("--role", default="Software Engineer")
    parser.add_argument("--difficulty", choices=["Easy", "Medium", "Hard"], default="Medium")
    parser.add_argument("--count", type=int, default=5)
    parser.add_argument("--against", type=Path, action="append", default=[], help="Additional question bundles to check for duplicates")
    parser.add_argument("--output", type=Path, required=True, help="New JSON file to write")
    args = parser.parse_args()
    args.topic = args.topic.strip()
    args.role = args.role.strip()
    if not (1 <= args.count <= 50 and 1 <= len(args.topic) <= 100 and 1 <= len(args.role) <= 160):
        parser.error("Choose 1–50 questions, a topic of 1–100 characters, and a role of 1–160 characters.")
    if args.output.exists():
        parser.error("The output file already exists. Choose a new filename.")

    seen = known_prompts(args.against)
    questions = []
    attempts = 0
    while len(questions) < args.count and attempts < args.count * 3:
        attempts += 1
        try:
            item = ask_ollama(args, questions)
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
