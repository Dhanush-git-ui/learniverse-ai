"""Example test cases for practice problems, read from the topic files and the Top 100 catalog."""
import ast
import json
import logging
import os
import re

logger = logging.getLogger("learniverse.backend")
BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

def _parse_example_value(value: str):
    normalized = value.strip()
    if normalized.lower() == "true":
        return True
    if normalized.lower() == "false":
        return False
    if normalized.lower() == "null":
        return None
    try:
        return ast.literal_eval(normalized)
    except Exception:
        return normalized

def _load_top100_catalog() -> dict[str, dict]:
    from utils.cache_manager import topic_cache
    cached = topic_cache.get("top100_catalog_map")
    if cached is not None:
        return cached
    catalog_path = os.path.join(BACKEND_DIR, "data", "top100_catalog.json")
    mapping: dict[str, dict] = {}
    if os.path.exists(catalog_path):
        try:
            with open(catalog_path, "r", encoding="utf-8") as handle:
                items = json.load(handle)
            if isinstance(items, list):
                for item in items:
                    if isinstance(item, dict) and item.get("id") is not None:
                        mapping[str(item["id"])] = item
        except Exception as exc:
            logger.warning("Failed to load top100_catalog.json (%s)", type(exc).__name__)
    topic_cache.set("top100_catalog_map", mapping, 3600 * 24)
    return mapping


def get_test_cases_for_problem(problem_id: str) -> tuple[list, dict, dict]:
    from utils.cache_manager import topic_cache
    cache_key = f"test_cases_{problem_id}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached[0], cached[1], cached[2]
    topics_dir = os.path.join(BACKEND_DIR, "data", "topics")
    if os.path.exists(topics_dir):
        for file_name in os.listdir(topics_dir):
            if not file_name.endswith(".json"):
                continue
            try:
                with open(os.path.join(topics_dir, file_name), "r", encoding="utf-8") as f:
                    data = json.load(f)
                    for problem in data.get("coding_problems", []):
                        if problem.get("id") == problem_id or problem.get("title") == problem_id:
                            tc = parse_examples_into_test_cases(problem.get("examples", []))
                            reg = problem.get("solution_regular", {})
                            opt = problem.get("solution_optimal", {})
                            topic_cache.set(cache_key, (tc, reg, opt), 3600*24)
                            return tc, reg, opt
            except Exception as e:
                print(f"Error loading topic file {file_name}: {e}")

    top100_item = _load_top100_catalog().get(str(problem_id))
    if top100_item:
        tc = parse_examples_into_test_cases(top100_item.get("examples", []))
        if tc:
            topic_cache.set(cache_key, (tc, {}, {}), 3600 * 24)
            return tc, {}, {}

    return [], {}, {}

def parse_examples_into_test_cases(examples: list) -> list:
    test_cases = []
    for example in examples or []:
        raw_input = str(example.get("input", ""))
        pairs = {}
        matches = list(re.finditer(r"(\w+)\s*=", raw_input))
        for idx, match in enumerate(matches):
            start = match.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(raw_input)
            raw_value = raw_input[start:end].strip().rstrip(",").strip()
            pairs[match.group(1)] = _parse_example_value(raw_value)

        parsed_input = pairs if pairs else _parse_example_value(raw_input)
        test_cases.append({
            "input": parsed_input,
            "expected": _parse_example_value(str(example.get("output", "")))
        })
    return test_cases
