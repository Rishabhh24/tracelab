"""Deterministic eval metrics computed from a task's eval_config and a run's trace.

These run server-side when a run finishes, so pass/fail is decided by the task
definition rather than by the agent grading itself.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class Metric:
    metric_name: str
    score: float
    passed: bool
    explanation: str


def _tool_calls(events: list[dict[str, Any]]) -> list[str]:
    return [e["name"] for e in events if e.get("event_type") == "tool_call"]


def _citations(events: list[dict[str, Any]]) -> list[str]:
    for event in reversed(events):
        if event.get("event_type") == "model_output":
            cites = (event.get("output_json") or {}).get("citations") or []
            return list(dict.fromkeys(str(c) for c in cites))
    return []


def _is_subsequence(needle: list[str], haystack: list[str]) -> bool:
    it = iter(haystack)
    return all(item in it for item in needle)


def _budget_metric(name: str, actual: float, budget: float, fmt: str) -> Metric:
    passed = actual <= budget
    # Graded score: 1.0 under budget, shrinking proportionally the further over it goes.
    score = 1.0 if passed or actual <= 0 else round(max(0.0, budget / actual), 3)
    verb = "is under" if passed else "exceeds"
    return Metric(name, score, passed, f"{fmt.format(actual)} {verb} the {fmt.format(budget)} budget.")


def score_run(
    config: dict[str, Any],
    run: dict[str, Any],
    events: list[dict[str, Any]],
) -> list[Metric]:
    metrics: list[Metric] = []
    called = _tool_calls(events)
    called_set = set(called)

    required = list(config.get("required_tools") or [])
    if required:
        missing = [t for t in required if t not in called_set]
        score = round((len(required) - len(missing)) / len(required), 3)
        explanation = (
            "All required tools were called."
            if not missing
            else f"Missing required tool(s): {', '.join(missing)}."
        )
        metrics.append(Metric("required_tool_used", score, not missing, explanation))

        if config.get("enforce_tool_order") and not missing:
            in_order = _is_subsequence(required, called)
            metrics.append(
                Metric(
                    "tool_order_correct",
                    1.0 if in_order else 0.0,
                    in_order,
                    "Tools were called in the required order."
                    if in_order
                    else f"Expected order {' → '.join(required)}, got {' → '.join(called)}.",
                )
            )

    forbidden = list(config.get("forbidden_tools") or [])
    if forbidden:
        used = [t for t in forbidden if t in called_set]
        metrics.append(
            Metric(
                "forbidden_tool_not_used",
                0.0 if used else 1.0,
                not used,
                f"Forbidden tool(s) called: {', '.join(used)}." if used else "No forbidden tools were called.",
            )
        )

    facts = list(config.get("expected_facts") or [])
    if facts:
        output = (run.get("final_output") or "").lower()
        missing_facts = [f for f in facts if f.lower() not in output]
        score = round((len(facts) - len(missing_facts)) / len(facts), 3)
        threshold = float(config.get("min_fact_coverage", 1.0))
        metrics.append(
            Metric(
                "answer_contains_expected_facts",
                score,
                score >= threshold,
                "Answer mentions every expected fact."
                if not missing_facts
                else f"Answer is missing: {', '.join(missing_facts)}.",
            )
        )

    required_citations = int(config.get("required_citations") or 0)
    if required_citations > 0:
        cites = _citations(events)
        passed = len(cites) >= required_citations
        metrics.append(
            Metric(
                "contains_required_citations",
                round(min(1.0, len(cites) / required_citations), 3),
                passed,
                f"{len(cites)} of {required_citations} required citation(s) present.",
            )
        )

    if config.get("max_latency_ms") is not None:
        metrics.append(
            _budget_metric(
                "latency_under_budget",
                float(run.get("total_latency_ms") or 0),
                float(config["max_latency_ms"]),
                "{:.0f} ms",
            )
        )

    if config.get("max_cost_usd") is not None:
        metrics.append(
            _budget_metric(
                "cost_under_budget",
                float(run.get("estimated_cost_usd") or 0),
                float(config["max_cost_usd"]),
                "${:.4f}",
            )
        )

    return metrics
