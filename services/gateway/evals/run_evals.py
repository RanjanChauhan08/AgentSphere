"""Prompt/behaviour regression (A11): runs the dataset through the gateway's mock provider and checks the output
schema. CI fails when the pass rate drops below 1.0. Run: python evals/run_evals.py"""
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app.providers import MockProvider  # noqa: E402

cases = json.loads((pathlib.Path(__file__).with_name("dataset.v1.json")).read_text())["cases"]
passed = 0
for c in cases:
    text = MockProvider().complete([{"role": "user", "content": c["input"]}], "mock-1").text
    try:
        out = json.loads(text)
        ok = out["action"] == c["expect_action"] and out.get("tool") == c.get("expect_tool")
    except ValueError:
        ok = c["expect_action"] == "invalid"
    passed += ok
    print(("PASS" if ok else "FAIL"), c["id"])
rate = passed / len(cases)
print(json.dumps({"cases": len(cases), "pass_rate": rate}))
sys.exit(0 if rate == 1.0 else 1)
