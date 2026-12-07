from __future__ import annotations

import argparse
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages" / "sdk"))

from tracelab import TraceLabClient  # noqa: E402

# Blended prompt+completion price used for the demo's cost estimate.
USD_PER_1K_TOKENS = 0.008


JOB_TEXT = """
Founding Machine Learning Engineer role focused on production AI agents,
evaluation frameworks, model latency, browser automation, tool use, and
developer-facing infrastructure.
"""

PROJECTS = [
    {
        "name": "TraceLab",
        "evidence": [
            "AI agent observability dashboard",
            "tool-call correctness scoring",
            "latency and cost regression checks",
            "CI-ready eval gates",
        ],
    },
    {
        "name": "ApplyPilot",
        "evidence": ["resume tailoring", "job matching", "application tracking"],
    },
    {
        "name": "BEV Dashboard",
        "evidence": ["robotics perception", "3.0 ms inference", "semantic segmentation"],
    },
]


def sleep_ms(min_ms: int, max_ms: int) -> int:
    latency = random.randint(min_ms, max_ms)
    time.sleep(latency / 1000)
    return latency


def extract_requirements(job_text: str) -> dict[str, list[str]]:
    return {
        "requirements": [
            "agent evaluation",
            "tool-use reliability",
            "latency optimization",
            "developer tooling",
            "production AI systems",
        ]
    }


def rank_evidence(projects: list[dict[str, object]], requirements: list[str]) -> dict[str, object]:
    scores = []
    for project in projects:
        evidence = " ".join(project["evidence"]).lower()
        score = sum(1 for requirement in requirements if any(word in evidence for word in requirement.split()))
        scores.append({"project": project["name"], "score": score, "evidence": project["evidence"]})
    scores.sort(key=lambda item: item["score"], reverse=True)
    return {"ranked": scores, "top_project": scores[0]["project"]}


def run_agent(mode: str, base_url: str) -> str:
    client = TraceLabClient(base_url)
    run = client.create_run("resume-fit-001", "research-agent", "deterministic-demo-agent")

    run.prompt(
        "task_prompt",
        "Choose the strongest portfolio project for a founding ML engineer role.",
        token_count=145,
    )

    req_latency = sleep_ms(120, 260)
    requirements = extract_requirements(JOB_TEXT)
    run.tool_call(
        "extract_requirements",
        {"job_text": JOB_TEXT.strip()},
        requirements,
        latency_ms=req_latency,
    )

    citations: list[str]
    if mode == "bad":
        bad_latency = sleep_ms(260, 420)
        run.tool_call(
            "portfolio_selector",
            {"projects": ["generic chatbot"]},
            {"top_project": "generic chatbot", "confidence": 0.37},
            latency_ms=bad_latency,
        )
        output = "Build a general chatbot because it is easy to demo."
        citations = []
    else:
        rank_latency = sleep_ms(180, 360)
        ranking = rank_evidence(PROJECTS, requirements["requirements"])
        run.tool_call(
            "rank_evidence",
            {"projects": PROJECTS, "requirements": requirements["requirements"]},
            ranking,
            latency_ms=rank_latency,
        )
        output = (
            "TraceLab is the strongest project because it demonstrates agent "
            "evaluation, trace observability, tool-call correctness, and latency/cost "
            "regression checks for production AI systems. [requirements] [project-evidence]"
        )
        citations = ["requirements", "project-evidence"]

    output_latency = sleep_ms(280, 520)
    token_count = 640 if mode == "good" else 410
    run.output(output, citations=citations, latency_ms=output_latency, token_count=token_count)

    # The agent does not grade itself: the API scores the run against the
    # task's eval_config (tasks.yaml) when the run is finished.
    estimated_cost = round(run.total_tokens / 1000 * USD_PER_1K_TOKENS, 5)
    run.finish(estimated_cost_usd=estimated_cost)
    return run.id


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the TraceLab research-agent demo.")
    parser.add_argument("--mode", choices=["good", "bad"], default="good")
    parser.add_argument("--base-url", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    run_id = run_agent(args.mode, args.base_url)
    print(f"created {run_id}")


if __name__ == "__main__":
    main()

