"""Demo runs seeded into an empty database.

These are historical fixtures: hand-written traces with their eval results, so
the dashboard has something to show before any agent has been run.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

# Distinct, increasing start times so "latest" and "baseline" are well defined.
# run-bad-001 starts after run-good-001, so the regression panel for
# resume-fit-001 shows a real drop out of the box.
_BASE_TIME = datetime(2026, 5, 10, 20, 46, tzinfo=timezone.utc)
_RUN_ORDER = [
    "run-good-001",
    "run-rag-002",
    "run-schema-004",
    "run-chain-bad-005",
    "run-citation-006",
    "run-bad-001",
]


def _iso(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def seed_demo_runs(conn: sqlite3.Connection) -> None:
    def add_run(
        run_id: str,
        task_id: str,
        status: str,
        latency: int,
        tokens: int,
        cost: float,
        output: str,
        events: list[dict[str, Any]],
        evals: list[tuple[str, float, bool, str]],
    ) -> None:
        started = _BASE_TIME + timedelta(hours=_RUN_ORDER.index(run_id) * 6)
        conn.execute(
            """
            INSERT INTO runs
            (id, task_id, agent_name, model, status, started_at, ended_at,
             total_latency_ms, total_tokens, estimated_cost_usd, final_output)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run_id,
                task_id,
                "research-agent",
                "gpt-4.1-mini",
                status,
                _iso(started),
                _iso(started + timedelta(milliseconds=latency)),
                latency,
                tokens,
                cost,
                output,
            ),
        )
        offset = 0
        for index, event in enumerate(events, start=1):
            offset += event.get("latency_ms", 0)
            conn.execute(
                """
                INSERT INTO trace_events
                (id, run_id, sequence_index, event_type, name, input_json,
                 output_json, latency_ms, token_count, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    run_id,
                    index,
                    event["event_type"],
                    event["name"],
                    json.dumps(event.get("input_json", {})),
                    json.dumps(event.get("output_json", {})),
                    event.get("latency_ms", 0),
                    event.get("token_count", 0),
                    _iso(started + timedelta(milliseconds=offset)),
                ),
            )
        for metric, score, passed, explanation in evals:
            conn.execute(
                """
                INSERT INTO eval_results
                (id, run_id, metric_name, score, passed, explanation)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (str(uuid.uuid4()), run_id, metric, score, int(passed), explanation),
            )

    add_run(
        "run-good-001",
        "resume-fit-001",
        "passed",
        3180,
        1820,
        0.012,
        "TraceLab is the strongest project for AI observability roles because it demonstrates traces, evals, latency/cost analytics, and tool-call correctness with CI gates. [project-spec] [job-trends]",
        [
            {
                "event_type": "prompt",
                "name": "system_prompt",
                "input_json": {"role": "research agent"},
                "output_json": {"prompt_tokens": 420},
                "latency_ms": 18,
                "token_count": 420,
            },
            {
                "event_type": "tool_call",
                "name": "extract_requirements",
                "input_json": {"job": "Founding ML engineer, agent reliability"},
                "output_json": {"requirements": ["agent evals", "latency", "tool use"]},
                "latency_ms": 280,
                "token_count": 0,
            },
            {
                "event_type": "tool_call",
                "name": "rank_evidence",
                "input_json": {"projects": ["TraceLab", "ApplyPilot", "BEV Dashboard"]},
                "output_json": {"top_project": "TraceLab", "confidence": 0.93},
                "latency_ms": 420,
                "token_count": 0,
            },
            {
                "event_type": "model_output",
                "name": "final_answer",
                "input_json": {},
                "output_json": {"citations": ["project-spec", "job-trends"]},
                "latency_ms": 2462,
                "token_count": 1400,
            },
        ],
        [
            ("answer_quality", 0.94, True, "Answer directly recommends TraceLab and explains why."),
            ("required_tool_used", 1.0, True, "Both required tools were called."),
            ("groundedness", 0.88, True, "Claims are tied to project and job-trend evidence."),
            ("latency_under_budget", 1.0, True, "3180 ms is under 5000 ms."),
            ("cost_under_budget", 1.0, True, "$0.012 is under the $0.02 budget."),
        ],
    )

    add_run(
        "run-bad-001",
        "resume-fit-001",
        "failed",
        6420,
        3910,
        0.031,
        "Build a general chatbot portfolio app. It can answer questions and looks modern.",
        [
            {
                "event_type": "prompt",
                "name": "system_prompt",
                "input_json": {"role": "research agent"},
                "output_json": {"prompt_tokens": 420},
                "latency_ms": 20,
                "token_count": 420,
            },
            {
                "event_type": "tool_call",
                "name": "extract_requirements",
                "input_json": {"job": "Founding ML engineer, agent reliability"},
                "output_json": {"requirements": ["agent evals", "latency", "tool use"]},
                "latency_ms": 310,
                "token_count": 0,
            },
            {
                "event_type": "tool_call",
                "name": "portfolio_selector",
                "input_json": {"projects": ["chatbot"]},
                "output_json": {"top_project": "chatbot", "confidence": 0.41},
                "latency_ms": 590,
                "token_count": 0,
            },
            {
                "event_type": "model_output",
                "name": "final_answer",
                "input_json": {},
                "output_json": {"citations": []},
                "latency_ms": 5500,
                "token_count": 3490,
            },
        ],
        [
            ("answer_quality", 0.36, False, "Answer is generic and misses the observability angle."),
            ("required_tool_used", 0.5, False, "rank_evidence was not called."),
            ("groundedness", 0.18, False, "No citations or supporting evidence."),
            ("latency_under_budget", 0.0, False, "6420 ms exceeds the 5000 ms budget."),
            ("cost_under_budget", 0.0, False, "$0.031 exceeds the $0.02 budget."),
        ],
    )

    add_run(
        "run-rag-002",
        "rag-grounding-002",
        "passed",
        2875,
        1650,
        0.011,
        "The answer is grounded in retrieved corpus passages and includes citations to both selected documents. [doc-a] [doc-c]",
        [
            {
                "event_type": "tool_call",
                "name": "retrieve_documents",
                "input_json": {"query": "agent evaluation groundedness"},
                "output_json": {"documents": ["doc-a", "doc-c"]},
                "latency_ms": 540,
                "token_count": 0,
            },
            {
                "event_type": "model_output",
                "name": "final_answer",
                "input_json": {},
                "output_json": {"citations": ["doc-a", "doc-c"]},
                "latency_ms": 2335,
                "token_count": 1650,
            },
        ],
        [
            ("contains_required_citations", 1.0, True, "Two citations were present."),
            ("groundedness", 0.91, True, "Answer stays inside retrieved document claims."),
            ("latency_under_budget", 1.0, True, "2875 ms is under 4500 ms."),
        ],
    )

    add_run(
        "run-schema-004",
        "json-schema-004",
        "passed",
        1820,
        940,
        0.006,
        '{"title": "TraceLab evaluation platform", "score": 0.94, "reason": "Demonstrates tool-call correctness, latency, and cost evals."}',
        [
            {
                "event_type": "tool_call",
                "name": "schema_validator",
                "input_json": {"fields": ["title", "score", "reason"]},
                "output_json": {"valid": True, "missing_fields": []},
                "latency_ms": 190,
                "token_count": 0,
            },
            {
                "event_type": "model_output",
                "name": "final_answer",
                "input_json": {},
                "output_json": {"title": "TraceLab evaluation platform", "score": 0.94, "reason": "Demonstrates tool-call correctness"},
                "latency_ms": 1630,
                "token_count": 940,
            },
        ],
        [
            ("json_schema_valid", 1.0, True, "All required fields present and types correct."),
            ("required_tool_used", 1.0, True, "schema_validator was explicitly called."),
            ("latency_under_budget", 1.0, True, "1820 ms is under 2500 ms."),
            ("cost_under_budget", 1.0, True, "$0.006 is under the $0.008 budget."),
        ],
    )

    add_run(
        "run-chain-bad-005",
        "multi-tool-chain-005",
        "failed",
        4210,
        2340,
        0.019,
        "Retrieved documents: [doc-b]. Top project: ApplyPilot. Confidence: 0.55.",
        [
            {
                "event_type": "tool_call",
                "name": "retrieve_documents",
                "input_json": {"query": "ML engineer skills"},
                "output_json": {"documents": ["doc-b"]},
                "latency_ms": 430,
                "token_count": 0,
            },
            {
                "event_type": "tool_call",
                "name": "rank_evidence",
                "input_json": {"projects": ["ApplyPilot"]},
                "output_json": {"top_project": "ApplyPilot", "confidence": 0.55},
                "latency_ms": 380,
                "token_count": 0,
            },
            {
                "event_type": "model_output",
                "name": "final_answer",
                "input_json": {},
                "output_json": {"citations": []},
                "latency_ms": 3400,
                "token_count": 2340,
            },
        ],
        [
            ("required_tool_used", 0.67, False, "extract_requirements was skipped — tool chain order violated."),
            ("answer_quality", 0.48, False, "Answer lacks requirement extraction step, leading to poor project match."),
            ("groundedness", 0.31, False, "No citations to support project recommendation."),
            ("latency_under_budget", 1.0, True, "4210 ms is under 6000 ms."),
            ("cost_under_budget", 1.0, True, "$0.019 is under the $0.025 budget."),
        ],
    )

    add_run(
        "run-citation-006",
        "citation-attribution-006",
        "passed",
        3640,
        2010,
        0.014,
        "Agent reliability depends on deterministic evals [doc-x], reproducible tool schemas [doc-y], and latency budgets [doc-z].",
        [
            {
                "event_type": "tool_call",
                "name": "retrieve_documents",
                "input_json": {"query": "agent reliability evaluation methods"},
                "output_json": {"documents": ["doc-x", "doc-y", "doc-z"]},
                "latency_ms": 510,
                "token_count": 0,
            },
            {
                "event_type": "model_output",
                "name": "final_answer",
                "input_json": {},
                "output_json": {"citations": ["doc-x", "doc-y", "doc-z"]},
                "latency_ms": 3130,
                "token_count": 2010,
            },
        ],
        [
            ("contains_required_citations", 1.0, True, "Three distinct citations present."),
            ("groundedness", 0.95, True, "Every claim traces to a retrieved document."),
            ("latency_under_budget", 1.0, True, "3640 ms is under 5000 ms."),
            ("cost_under_budget", 1.0, True, "$0.014 is under the $0.018 budget."),
        ],
    )
