#!/usr/bin/env python3
"""Export data for the browser-only demo from the real Python backend.

Writes two files:
  apps/web/src/demo/seed.json       tasks and seeded runs shown on the live site
  apps/web/tests/parity.json        inputs plus the Python code's own results, which
                                    the TypeScript port must reproduce exactly

Run after changing tasks.yaml, seed.py, scoring.py or the demo agent:
  .venv/bin/python scripts/export_demo.py
CI runs it with --check and fails if the committed files are stale.
"""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
from dataclasses import asdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
os.environ["TRACELAB_DB_PATH"] = str(Path(tempfile.mkdtemp(prefix="tracelab-export-")) / "demo.sqlite3")
sys.path.insert(0, str(ROOT / "apps" / "api"))

from tracelab_api import main as api  # noqa: E402
from tracelab_api.scoring import score_run  # noqa: E402

SEED_PATH = ROOT / "apps" / "web" / "src" / "demo" / "seed.json"
PARITY_PATH = ROOT / "apps" / "web" / "tests" / "parity.json"


def load_agent():
    spec = importlib.util.spec_from_file_location("demo_agent", api.AGENT_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def record_agent_run(agent, mode: str) -> dict:
    """Run the real demo agent against an in-memory client instead of HTTP."""
    events: list[dict] = []
    totals: dict = {}

    class RecordingClient:
        def __init__(self, _base_url):
            pass

        def create_run(self, task_id, agent_name, model):
            from tracelab import TraceRun

            return TraceRun(self, f"agent-{mode}", task_id, agent_name, model)

        def add_event(self, _run_id, payload):
            events.append(payload)

        def update_run(self, _run_id, payload):
            totals.update(payload)
            return {}

    agent.TraceLabClient = RecordingClient
    agent.sleep_ms = lambda low, _high: low  # deterministic latencies
    agent.run_agent(mode, "")
    totals["total_latency_ms"] = sum(e["latency_ms"] for e in events)
    totals.pop("status")
    return {"events": events, "run": totals}


def build() -> tuple[dict, dict]:
    api.seed_db(force=True)
    tasks = api.tasks()
    runs = []
    for summary in api.runs():
        run = api.run_detail(summary["id"])
        # uuid4 ids change on every seed; replace them so the output is stable.
        for i, event in enumerate(run["events"], start=1):
            event["id"] = f"{run['id']}-event-{i}"
        run["evals"].sort(key=lambda e: (e["passed"], e["metric_name"]))
        for i, item in enumerate(run["evals"], start=1):
            item["id"] = f"{run['id']}-eval-{i}"
        runs.append(run)
    seed = {"tasks": tasks, "runs": runs}

    by_id = {t["id"]: t for t in tasks}
    agent = load_agent()
    agent_runs = {mode: record_agent_run(agent, mode) for mode in ("good", "bad")}

    cases = [
        {"name": f"seed {r['id']}", "config": r["eval_config"], "run": r, "events": r["events"]} for r in runs
    ]
    cases += [
        {"name": f"agent {mode}", "config": by_id["resume-fit-001"]["eval_config"], **recorded}
        for mode, recorded in agent_runs.items()
    ]
    ordered = {"required_tools": ["a", "b"], "enforce_tool_order": True, "min_fact_coverage": 0.5, "expected_facts": ["x", "zebra"]}
    for name, tools in (("in order", ["a", "c", "b"]), ("out of order", ["b", "a"])):
        cases.append(
            {
                "name": f"tool order: {name}",
                "config": ordered,
                "run": {"final_output": "only X"},
                "events": [{"event_type": "tool_call", "name": t, "output_json": {}} for t in tools],
            }
        )
    parity = {
        "scoring": [
            {
                "name": c["name"],
                "config": c["config"],
                "run": {k: c["run"].get(k) for k in ("final_output", "total_latency_ms", "estimated_cost_usd")},
                "events": [{k: e[k] for k in ("event_type", "name", "output_json")} for e in c["events"]],
                "expected": [asdict(m) for m in score_run(c["config"], c["run"], c["events"])],
            }
            for c in cases
        ],
        "agent": agent_runs,
        "compare": [
            {"base": b, "candidate": c, "expected": strip(api.compare_details(find(runs, b), find(runs, c)))}
            for b, c in (("run-good-001", "run-bad-001"), ("run-bad-001", "run-citation-006"))
        ],
    }
    return seed, parity


def find(runs: list[dict], run_id: str) -> dict:
    return next(r for r in runs if r["id"] == run_id)


def strip(comparison: dict) -> dict:
    """Drop the two full runs: they are inputs, already in seed.json."""
    return {k: v for k, v in comparison.items() if k not in ("base", "candidate")}


def main() -> None:
    check = "--check" in sys.argv
    stale = []
    for path, data in zip((SEED_PATH, PARITY_PATH), build()):
        text = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
        if check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                stale.append(path.relative_to(ROOT))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
            print(f"wrote {path.relative_to(ROOT)}")
    if stale:
        print(f"Stale: {', '.join(map(str, stale))}. Run scripts/export_demo.py and commit the result.", file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
