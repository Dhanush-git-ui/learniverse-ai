import unittest
import json
import os
import sys

backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from services.code_runner.harness import _evaluate_harness_results, build_harness

class TestHarnessClassSolution(unittest.TestCase):

    def test_python_top_level_solve(self):
        code = "def solve(nums):\n    return sorted(nums)"
        test_cases = [{"input": [3, 1, 2], "expected": [1, 2, 3]}]
        harness = build_harness(code, "python", test_cases)
        
        namespace = {}
        exec(harness, namespace)
        # Note: the harness prints json output to stdout or populates namespace if executed directly
        self.assertIn("solve", harness)

    def test_python_class_solution_wrapper(self):
        code = "class Solution:\n    def solve(self, nums):\n        return sorted(nums)"
        test_cases = [{"input": [5, 2, 4], "expected": [2, 4, 5]}]
        harness = build_harness(code, "python", test_cases)
        
        # Intercept print output
        import io
        from contextlib import redirect_stdout
        
        f = io.StringIO()
        with redirect_stdout(f):
            exec(harness, {})
        
        output = f.getvalue().strip()
        results = json.loads(output)
        self.assertEqual(len(results), 1)
        self.assertTrue(_evaluate_harness_results(json.dumps(results), test_cases)[3])
        self.assertEqual(results[0]["actual"], [2, 4, 5])

    def test_python_missing_solve_and_class_solution(self):
        code = "x = 42"
        test_cases = [{"input": [1], "expected": [1]}]
        harness = build_harness(code, "python", test_cases)
        
        import io
        from contextlib import redirect_stdout
        
        f = io.StringIO()
        with redirect_stdout(f):
            exec(harness, {})
            
        output = f.getvalue().strip()
        results = json.loads(output)
        self.assertEqual(len(results), 1)
        self.assertFalse(_evaluate_harness_results(json.dumps(results), test_cases)[3])
        self.assertIn("Entry point 'solve' function or 'class Solution' not found", results[0]["error"])

    def test_server_compares_returned_values_with_catalog_expectations(self):
        test_cases = [{"input": 4, "expected": 8}, {"input": 0, "expected": 0}]
        results, passed, total, accepted = _evaluate_harness_results(
            json.dumps([{"actual": 4}, {"actual": 0}]), test_cases,
        )
        self.assertEqual((passed, total, accepted), (1, 2, False))
        self.assertEqual([result["passed"] for result in results], [False, True])
        self.assertNotIn("81237", build_harness("def solve(n): return n", "python", [{"input": 4, "expected": 81237}]))

    def test_python_debug_prints_do_not_corrupt_harness_json(self):
        code = "print('top level debug')\ndef solve(nums):\n    print('inside solve debug')\n    return sorted(nums)"
        test_cases = [{"input": [3, 1, 2], "expected": [1, 2, 3]}]
        harness = build_harness(code, "python", test_cases)

        import io
        from contextlib import redirect_stdout

        f = io.StringIO()
        with redirect_stdout(f):
            exec(harness, {})

        output = f.getvalue().strip()
        results = json.loads(output)
        self.assertEqual(len(results), 1)
        self.assertTrue(_evaluate_harness_results(json.dumps(results), test_cases)[3])
        self.assertEqual(results[0]["actual"], [1, 2, 3])

if __name__ == "__main__":
    unittest.main()
