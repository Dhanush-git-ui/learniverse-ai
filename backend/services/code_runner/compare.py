"""Output comparison and stdin formatting used when grading code runs."""
import json
import logging
import re

logger = logging.getLogger("learniverse.code_runner")

# Output normalization & STDIN formatting helpers
def _normalize_output_text(s: str) -> str:
    if s is None:
        return ""
    s = s.replace('\r\n', '\n').strip()
    s = re.sub(r"\s+", " ", s)
    return s




def safe_literal_eval(val):
    """Safely parse literals without risk of arbitrary code execution."""
    if not isinstance(val, str):
        return val
    try:
        return json.loads(val)
    except (json.JSONDecodeError, ValueError):
        pass
    try:
        import ast
        node = ast.parse(val, mode='eval').body
        allowed_nodes = (
            ast.List, ast.Tuple, ast.Dict, ast.Set,
            ast.Constant, ast.UnaryOp, ast.BinOp
        )
        for child in ast.walk(node):
            if not isinstance(child, allowed_nodes):
                raise ValueError("Unsafe node detected in literal")
        return ast.literal_eval(val)
    except Exception:
        return val


def format_stdin_adapter(tc: dict) -> str:
    # 1. Direct explicit stdin string matching documented input format
    if tc.get("stdin") is not None and str(tc.get("stdin")).strip():
        s = str(tc["stdin"])
        return s if s.endswith("\n") else s + "\n"

    # 2. Legacy fallback logging
    raw_input = tc.get("displayInput") if tc.get("displayInput") is not None else tc.get("input", "")
    tc_id = tc.get("id", "unknown")
    logger.warning("[STDIN FALLBACK] Test case ID %s missing explicit stdin. Inferring from display input: %s", tc_id, raw_input)

    if isinstance(raw_input, dict):
        lines = [str(v) for v in raw_input.values()]
        return "\n".join(lines) + "\n"
    elif isinstance(raw_input, list):
        return " ".join(map(str, raw_input)) + "\n"

    s_raw = str(raw_input)
    matches = list(re.finditer(r"(\w+)\s*=", s_raw))
    if matches:
        extracted = []
        for idx, match in enumerate(matches):
            start = match.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(s_raw)
            val = s_raw[start:end].strip().rstrip(",").strip()
            if val.startswith("[") and val.endswith("]"):
                try:
                    arr = safe_literal_eval(val)
                    if isinstance(arr, list):
                        extracted.append(" ".join(map(str, arr)))
                    else:
                        extracted.append(val)
                except Exception:
                    extracted.append(val)
            else:
                extracted.append(val)
        return "\n".join(extracted) + "\n"

    return s_raw if s_raw.endswith("\n") else s_raw + "\n"


def type_aware_compare(expected, actual, output_type: str = "auto") -> bool:
    if expected is None or actual is None:
        return expected == actual

    # 1. Exact text mode: compare text without modifying actual output
    if output_type == "exact_text":
        exp_t = str(expected).replace("\r\n", "\n")
        act_t = str(actual).replace("\r\n", "\n")
        return exp_t == act_t

    act_str = str(actual).replace("\r\n", "\n").strip()
    exp_str = str(expected).replace("\r\n", "\n").strip()

    # Legacy compatibility fallback ONLY for malformed expected values starting with "output =" or "result ="
    if exp_str.lower().startswith("output =") or exp_str.lower().startswith("result ="):
        exp_str = exp_str.split("=", 1)[1].strip()

    # 2. Integer comparison
    if output_type == "integer":
        try:
            return int(exp_str) == int(act_str)
        except Exception:
            pass

    # 3. Float comparison with 1e-6 tolerance
    if output_type == "float":
        try:
            return abs(float(exp_str) - float(act_str)) < 1e-6
        except Exception:
            pass

    # 4. Boolean comparison
    if output_type == "boolean":
        return exp_str.lower() == act_str.lower()

    # 5. Array / Matrix comparison
    if output_type in ["integer_array", "string_array", "matrix", "array", "list"] or exp_str.startswith("["):
        exp_parsed = safe_literal_eval(exp_str) if isinstance(expected, str) else expected
        act_parsed = safe_literal_eval(act_str) if isinstance(actual, str) else actual
        if exp_parsed is not None and act_parsed is not None and type(exp_parsed) == type(act_parsed):
            return exp_parsed == act_parsed

    # 6. Default / Auto comparison
    try:
        exp_parsed = safe_literal_eval(exp_str) if isinstance(expected, str) else expected
        act_parsed = safe_literal_eval(act_str) if isinstance(actual, str) else actual
        if type(exp_parsed) == type(act_parsed) and type(exp_parsed) in (list, dict, int, float, bool):
            return exp_parsed == act_parsed
    except Exception:
        pass

    return _normalize_output_text(exp_str) == _normalize_output_text(act_str)




def _compare_expected_actual(expected, actual, language: str | None = None) -> bool:
    return type_aware_compare(expected, actual, "auto")

def format_io_input(raw_input) -> str:
    if isinstance(raw_input, dict):
        return "\n".join(str(v) for v in raw_input.values())
    elif isinstance(raw_input, list):
        return " ".join(str(v) for v in raw_input)
    return str(raw_input)
