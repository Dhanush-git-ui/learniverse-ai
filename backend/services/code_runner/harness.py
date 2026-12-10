"""Function-style test harnesses: wrap user code, then read the per-case results it prints."""
import json

from services.code_runner.compare import type_aware_compare

def _evaluate_harness_results(stdout: str, test_cases: list) -> tuple[list, int, int, bool]:
    """Validate harness stdout against expected test cases and fail closed on empty/malformed results."""
    total_cases = len(test_cases)
    if total_cases == 0:
        return (
            [{"testcase": "Output", "expected": "Configured test cases", "actual": "No test cases configured for problem.", "passed": False}],
            0,
            0,
            False,
        )

    try:
        parsed = json.loads(stdout)
    except Exception:
        return (
            [{
                "testcase": "Output",
                "expected": "JSON-formatted test results",
                "actual": stdout if stdout else "Executed successfully, but no valid test case markers found.",
                "passed": False,
            }],
            0,
            total_cases,
            False,
        )

    if not isinstance(parsed, list) or len(parsed) != total_cases or not all(isinstance(item, dict) for item in parsed):
        return (
            [{
                "testcase": "Output",
                "expected": f"{total_cases} JSON-formatted test case result(s)",
                "actual": stdout if stdout else "Empty or incomplete harness output.",
                "passed": False,
            }],
            0,
            total_cases,
            False,
        )

    results = []
    for index, (item, test_case) in enumerate(zip(parsed, test_cases), start=1):
        expected = test_case["expected"]
        output_type = test_case.get("outputType") or test_case.get("output_type") or "auto"
        actual = item.get("actual")
        error = item.get("error")
        passed = "actual" in item and "error" not in item and type_aware_compare(expected, actual, output_type)
        results.append({
            "testcase": f"Case {index}",
            "expected": f"Output: {expected}",
            "actual": f"Error: {error}" if isinstance(error, str) else (
                f"Output: {actual}" if "actual" in item else "No result returned."
            ),
            "passed": passed,
        })

    passed_cases = sum(item["passed"] for item in results)
    return results, passed_cases, total_cases, passed_cases == total_cases


def build_harness(user_code: str, language: str, test_cases: list) -> str:
    lang = language.lower()
    inputs_json = json.dumps([case["input"] for case in test_cases])
    
    if lang in ["python", "py"]:
        return f"""
import io
import json
import sys

_orig_stdout = sys.stdout
_captured_stdout = io.StringIO()
sys.stdout = _captured_stdout

# USER CODE
{user_code}

# RESOLVE SOLVE ENTRY POINT
_target_fn = None
try:
    _target_fn = solve
except NameError:
    try:
        if 'Solution' in globals():
            _sol_inst = Solution()
            if hasattr(_sol_inst, 'solve'):
                _target_fn = _sol_inst.solve
    except Exception:
        pass

if _target_fn is None:
    def _missing_solve(*args, **kwargs):
        raise NameError("Entry point 'solve' function or 'class Solution' not found. Please define a top-level solve() function or a Solution class with a solve method.")
    _target_fn = _missing_solve

# DRIVER
inputs = json.loads({inputs_json!r})
results = []
for args in inputs:
    try:
        import inspect
        has_args = False
        try:
            sig = inspect.signature(_target_fn)
            has_args = len(sig.parameters) > 0
        except Exception:
            has_args = True

        if not has_args:
            actual = _target_fn()
        elif isinstance(args, dict):
            actual = _target_fn(**args)
        elif isinstance(args, list) or isinstance(args, tuple):
            actual = _target_fn(args)
        else:
            actual = _target_fn(args)

        results.append({{"actual": actual}})
    except Exception as e:
        results.append({{"error": str(e)}})
sys.stdout = _orig_stdout
print(json.dumps(results))
"""
    elif lang in ["javascript", "js"]:
        return f"""
const _origConsoleLog = console.log;
const _userLogs = [];
console.log = (..._args) => _userLogs.push(_args.map(String).join(' '));
let results = [];
try {{
// USER CODE
{user_code}

// RESOLVE SOLVE ENTRY POINT
let targetFn = typeof solve === 'function' ? solve : null;
if (!targetFn && typeof Solution !== 'undefined') {{
    try {{
        const sol = new Solution();
        if (typeof sol.solve === 'function') targetFn = sol.solve.bind(sol);
    }} catch (e) {{}}
}}
if (!targetFn) {{
    targetFn = () => {{ throw new Error("Entry point 'solve' function or 'class Solution' not found."); }};
}}

const inputs = {inputs_json};
for (const args of inputs) {{
    try {{
        let actual;
        const hasArgs = typeof targetFn === 'function' && targetFn.length > 0;
        if (!hasArgs && typeof targetFn === 'function') {{
            actual = targetFn();
        }} else if (Array.isArray(args)) {{
            actual = targetFn(args);
        }} else if (typeof args === 'object' && args !== null) {{
            actual = targetFn(...Object.values(args));
        }} else {{
            actual = targetFn(args);
        }}

        results.push({{actual}});
    }} catch (e) {{
        results.push({{error: e.message}});
    }}
}}
}} finally {{
    console.log = _origConsoleLog;
}}
console.log(JSON.stringify(results));
"""
    elif lang in ["cpp", "c++"]:
        inputs_str = []
        for tc in test_cases:
            inp = tc['input']
            if isinstance(inp, list):
                inputs_str.append("{" + ", ".join(map(str, inp)) + "}")
            else:
                inputs_str.append(f"{{{str(inp)}}}")

        inputs_cpp = "{" + ", ".join(inputs_str) + "}"
        
        # Support both 'solve' and 'sortBinaryArray' by wrapping it if needed
        wrapper = ""
        if "sortBinaryArray" in user_code and "solve" not in user_code:
            wrapper = "\nvector<int> solve(vector<int>& nums) { return sortBinaryArray(nums); }\n"
            
        return f"""
#include <iostream>
#include <vector>
#include <string>
#include <sstream>
#include <algorithm>

using namespace std;

{user_code}
{wrapper}

int main() {{
    vector<vector<int>> inputs = {inputs_cpp};
    
    cout << "[";
    for (size_t i = 0; i < inputs.size(); ++i) {{
        vector<int> actual = solve(inputs[i]);
        if (i > 0) cout << ",";
        cout << "{{\\"actual\\": [";
        for (size_t j = 0; j < actual.size(); ++j) {{
            if (j > 0) cout << ",";
            cout << actual[j];
        }}
        cout << "]}}";
    }}
    cout << "]" << endl;
    return 0;
}}
"""
    elif lang == "java":
        inputs_str = []
        for tc in test_cases:
            inp = tc['input']
            if isinstance(inp, list):
                inputs_str.append("new int[]{" + ", ".join(map(str, inp)) + "}")
            else:
                inputs_str.append(f"new int[]{{{str(inp)}}}")

        inputs_java = "new int[][]{" + ", ".join(inputs_str) + "}"
        
        return f"""
import java.util.*;

{user_code}

public class Main {{
    public static void main(String[] args) {{
        Solution sol = new Solution();
        int[][] inputs = {inputs_java};
        
        System.out.print("[");
        for (int i = 0; i < inputs.length; i++) {{
            int[] actual = sol.solve(inputs[i]);
            if (i > 0) System.out.print(",");
            System.out.print("{{\\"actual\\": " + Arrays.toString(actual) + "}}");
        }}
        System.out.println("]");
    }}
}}
"""


    return user_code

def detect_io_mode(code: str, language: str) -> bool:
    code_str = code.lower()
    lang = language.lower()
    if lang in ["python", "py"]:
        return "def solve" not in code_str or "input(" in code_str or "print(" in code_str
    elif lang in ["cpp", "c++"]:
        return "int main" in code_str or "solve" not in code_str
    elif lang == "java":
        return "public static void main" in code_str or "solve" not in code_str
    elif lang in ["javascript", "js"]:
        return "function solve" not in code_str and "const solve" not in code_str and "let solve" not in code_str and "var solve" not in code_str
    return True
