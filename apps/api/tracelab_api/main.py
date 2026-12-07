from __future__ import annotations

import json
import os
import sqlite3
import subprocess
import sys
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal, Optional

import yaml
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .scoring import score_run
from .seed import seed_demo_runs

ROOT = Path(__file__).resolve().parents[3]
DB_PATH = Path(os.environ.get("TRACELAB_DB_PATH", ROOT / "data" / "tracelab.sqlite3"))
TASKS_PATH = Path(os.environ.get("TRACELAB_TASKS_PATH", ROOT / "examples" / "research-agent" / "tasks.yaml"))
AGENT_PATH = ROOT / "examples" / "research-agent" / "agent.py"

# Tasks the bundled demo agent knows how to run from the dashboard.
RUNNABLE_TASKS = ["resume-fit-001"]

NOW_ISO = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
TASK_META_KEYS = {"id", "name", "input", "expected_behavior"}


@asynccontextmanager
async def lifespan(_: FastAPI):
    seed_db()
    yield


app = FastAPI(title="TraceLab API", version="0.2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://127.0.0.1:4173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class EventIn(BaseModel):
    event_type: str
    name: str
    input_json: dict[str, Any] = {}
    output_json: dict[str, Any] = {}
    latency_ms: int = 0
    token_count: int = 0


class RunIn(BaseModel):
    task_id: str
    agent_name: str
    model: str
    status: str = "running"
    final_output: str = ""


class RunUpdate(BaseModel):
    final_output: str
    total_latency_ms: int
    total_tokens: int
    estimated_cost_usd: float
    # Ignored when the run has evals: status is then derived from them.
    status: Optional[str] = None


class EvalIn(BaseModel):
    metric_name: str
    score: float
    passed: bool
    explanation: str


class AgentRunIn(BaseModel):
    mode: Literal["good", "bad"] = "good"
    task_id: str = "resume-fit-001"


# --------------------------------------------------------------------------- db


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    for key in ("input_json", "output_json", "eval_config"):
        if key in item and isinstance(item[key], str):
            item[key] = json.loads(item[key])
    return item


def init_db() -> None:
    with connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS tasks (
              id TEXT PRIMARY KEY,
              name TEXT NOT NULL,
              input TEXT NOT NULL,
              expected_behavior TEXT NOT NULL,
              eval_config TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS runs (
              id TEXT PRIMARY KEY,
              task_id TEXT NOT NULL,
              agent_name TEXT NOT NULL,
              model TEXT NOT NULL,
              status TEXT NOT NULL,
              started_at TEXT NOT NULL,
              ended_at TEXT NOT NULL,
              total_latency_ms INTEGER NOT NULL,
              total_tokens INTEGER NOT NULL,
              estimated_cost_usd REAL NOT NULL,
              final_output TEXT NOT NULL,
              FOREIGN KEY(task_id) REFERENCES tasks(id)
            );

            CREATE TABLE IF NOT EXISTS trace_events (
              id TEXT PRIMARY KEY,
              run_id TEXT NOT NULL,
              sequence_index INTEGER NOT NULL,
              event_type TEXT NOT NULL,
              name TEXT NOT NULL,
              input_json TEXT NOT NULL,
              output_json TEXT NOT NULL,
              latency_ms INTEGER NOT NULL,
              token_count INTEGER NOT NULL,
              created_at TEXT NOT NULL,
              FOREIGN KEY(run_id) REFERENCES runs(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS eval_results (
              id TEXT PRIMARY KEY,
              run_id TEXT NOT NULL,
              metric_name TEXT NOT NULL,
              score REAL NOT NULL,
              passed INTEGER NOT NULL,
              explanation TEXT NOT NULL,
              FOREIGN KEY(run_id) REFERENCES runs(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_runs_task_started ON runs(task_id, started_at);
            CREATE INDEX IF NOT EXISTS idx_events_run ON trace_events(run_id, sequence_index);
            CREATE INDEX IF NOT EXISTS idx_evals_run ON eval_results(run_id);
            """
        )


def load_tasks() -> list[dict[str, Any]]:
    data = yaml.safe_load(TASKS_PATH.read_text(encoding="utf-8")) or {}
    tasks = []
    for raw in data.get("tasks", []):
        tasks.append(
            {
                "id": raw["id"],
                "name": raw["name"],
                "input": " ".join(str(raw["input"]).split()),
                "expected_behavior": " ".join(str(raw.get("expected_behavior", "")).split()),
                "eval_config": {k: v for k, v in raw.items() if k not in TASK_META_KEYS},
            }
        )
    return tasks


def upsert_tasks(conn: sqlite3.Connection) -> None:
    conn.executemany(
        """
        INSERT INTO tasks (id, name, input, expected_behavior, eval_config)
        VALUES (:id, :name, :input, :expected_behavior, :eval_config)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          input = excluded.input,
          expected_behavior = excluded.expected_behavior,
          eval_config = excluded.eval_config
        """,
        [{**t, "eval_config": json.dumps(t["eval_config"])} for t in load_tasks()],
    )


def seed_db(force: bool = False) -> None:
    init_db()
    with connect() as conn:
        if force:
            conn.executescript("DELETE FROM eval_results; DELETE FROM trace_events; DELETE FROM runs;")
        upsert_tasks(conn)
        count = conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0]
        if count == 0:
            seed_demo_runs(conn)


def require_run(conn: sqlite3.Connection, run_id: str) -> sqlite3.Row:
    run = conn.execute(
        """
        SELECT r.*, t.name AS task_name, t.input AS task_input,
          t.expected_behavior, t.eval_config
        FROM runs r
        JOIN tasks t ON t.id = r.task_id
        WHERE r.id = ?
        """,
        (run_id,),
    ).fetchone()
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    return run


def load_run_detail(conn: sqlite3.Connection, run_id: str) -> dict[str, Any]:
    run = row_to_dict(require_run(conn, run_id))
    events = conn.execute(
        "SELECT * FROM trace_events WHERE run_id = ? ORDER BY sequence_index", (run_id,)
    ).fetchall()
    evals = [
        row_to_dict(row)
        for row in conn.execute(
            "SELECT * FROM eval_results WHERE run_id = ? ORDER BY passed, metric_name", (run_id,)
        ).fetchall()
    ]
    run["events"] = [row_to_dict(row) for row in events]
    run["evals"] = evals
    run["average_score"] = round(sum(e["score"] for e in evals) / len(evals), 4) if evals else None
    run["failed_metrics"] = sum(1 for e in evals if not e["passed"])
    return run


def compare_details(base: dict[str, Any], candidate: dict[str, Any]) -> dict[str, Any]:
    base_evals = {e["metric_name"]: e for e in base["evals"]}
    cand_evals = {e["metric_name"]: e for e in candidate["evals"]}
    metrics = []
    for name in sorted(base_evals.keys() | cand_evals.keys()):
        b, c = base_evals.get(name), cand_evals.get(name)
        if b and c:
            if bool(b["passed"]) and not c["passed"]:
                change = "regressed"
            elif not b["passed"] and c["passed"]:
                change = "fixed"
            else:
                change = "unchanged"
        else:
            change = "added" if c else "removed"
        metrics.append(
            {
                "metric_name": name,
                "base": b,
                "candidate": c,
                "delta": round(c["score"] - b["score"], 3) if b and c else None,
                "change": change,
            }
        )

    def tools(detail: dict[str, Any]) -> list[str]:
        return [e["name"] for e in detail["events"] if e["event_type"] == "tool_call"]

    base_tools, cand_tools = tools(base), tools(candidate)
    return {
        "base": base,
        "candidate": candidate,
        "delta": {
            "score": round((candidate["average_score"] or 0) - (base["average_score"] or 0), 3),
            "latency_ms": candidate["total_latency_ms"] - base["total_latency_ms"],
            "cost_usd": round(candidate["estimated_cost_usd"] - base["estimated_cost_usd"], 4),
            "tokens": candidate["total_tokens"] - base["total_tokens"],
        },
        "metrics": metrics,
        "tools": {
            "base": base_tools,
            "candidate": cand_tools,
            "added": [t for t in cand_tools if t not in base_tools],
            "removed": [t for t in base_tools if t not in cand_tools],
        },
    }


# ----------------------------------------------------------------------- routes


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/seed")
def reseed() -> dict[str, str]:
    seed_db(force=True)
    return {"status": "seeded"}


@app.get("/tasks")
def tasks() -> list[dict[str, Any]]:
    with connect() as conn:
        rows = conn.execute(
            """
            SELECT t.*,
              (SELECT COUNT(*) FROM runs r WHERE r.task_id = t.id) AS run_count,
              (SELECT r.status FROM runs r WHERE r.task_id = t.id
                 ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1) AS latest_status,
              (SELECT r.id FROM runs r WHERE r.task_id = t.id
                 ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1) AS latest_run_id
            FROM tasks t
            ORDER BY t.id
            """
        ).fetchall()
    return [{**row_to_dict(row), "runnable": row["id"] in RUNNABLE_TASKS} for row in rows]


@app.get("/runs")
def runs(task_id: Optional[str] = None, status: Optional[str] = None) -> list[dict[str, Any]]:
    clauses, params = [], []
    if task_id:
        clauses.append("r.task_id = ?")
        params.append(task_id)
    if status:
        clauses.append("r.status = ?")
        params.append(status)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with connect() as conn:
        rows = conn.execute(
            f"""
            SELECT r.*, t.name AS task_name,
              AVG(e.score) AS average_score,
              COALESCE(SUM(CASE WHEN e.passed = 0 THEN 1 ELSE 0 END), 0) AS failed_metrics,
              (SELECT GROUP_CONCAT(metric_name) FROM eval_results f
                 WHERE f.run_id = r.id AND f.passed = 0) AS failed_metric_names
            FROM runs r
            JOIN tasks t ON t.id = r.task_id
            LEFT JOIN eval_results e ON e.run_id = r.id
            {where}
            GROUP BY r.id
            ORDER BY r.started_at DESC, r.rowid DESC
            """,
            params,
        ).fetchall()
    out = []
    for row in rows:
        item = row_to_dict(row)
        names = item.pop("failed_metric_names")
        item["failed_metric_names"] = names.split(",") if names else []
        out.append(item)
    return out


@app.get("/runs/{run_id}")
def run_detail(run_id: str) -> dict[str, Any]:
    with connect() as conn:
        return load_run_detail(conn, run_id)


@app.post("/runs")
def create_run(run: RunIn) -> dict[str, str]:
    run_id = f"run-{uuid.uuid4().hex[:10]}"
    with connect() as conn:
        task = conn.execute("SELECT id FROM tasks WHERE id = ?", (run.task_id,)).fetchone()
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        conn.execute(
            f"""
            INSERT INTO runs
            (id, task_id, agent_name, model, status, started_at, ended_at,
             total_latency_ms, total_tokens, estimated_cost_usd, final_output)
            VALUES (?, ?, ?, ?, ?, {NOW_ISO}, {NOW_ISO}, 0, 0, 0, ?)
            """,
            (run_id, run.task_id, run.agent_name, run.model, run.status, run.final_output),
        )
    return {"id": run_id}


@app.patch("/runs/{run_id}")
def finish_run(run_id: str, update: RunUpdate) -> dict[str, Any]:
    """Record final run totals, score the run against its task, and set status."""
    with connect() as conn:
        task_config = json.loads(require_run(conn, run_id)["eval_config"])
        conn.execute(
            f"""
            UPDATE runs
            SET final_output = ?, total_latency_ms = ?, total_tokens = ?,
                estimated_cost_usd = ?, ended_at = {NOW_ISO}
            WHERE id = ?
            """,
            (update.final_output, update.total_latency_ms, update.total_tokens, update.estimated_cost_usd, run_id),
        )
        run = row_to_dict(require_run(conn, run_id))
        events = [
            row_to_dict(r)
            for r in conn.execute(
                "SELECT * FROM trace_events WHERE run_id = ? ORDER BY sequence_index", (run_id,)
            ).fetchall()
        ]
        metrics = score_run(task_config, run, events)
        # Re-finishing a run replaces its computed metrics rather than duplicating them.
        conn.executemany(
            "DELETE FROM eval_results WHERE run_id = ? AND metric_name = ?",
            [(run_id, m.metric_name) for m in metrics],
        )
        conn.executemany(
            """
            INSERT INTO eval_results (id, run_id, metric_name, score, passed, explanation)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            [(str(uuid.uuid4()), run_id, m.metric_name, m.score, int(m.passed), m.explanation) for m in metrics],
        )
        passed_flags = [r["passed"] for r in conn.execute("SELECT passed FROM eval_results WHERE run_id = ?", (run_id,))]
        if passed_flags:
            status = "passed" if all(passed_flags) else "failed"
        else:
            status = update.status or "passed"
        conn.execute("UPDATE runs SET status = ? WHERE id = ?", (status, run_id))
    return {"id": run_id, "status": status}


@app.delete("/runs/{run_id}")
def delete_run(run_id: str) -> dict[str, str]:
    with connect() as conn:
        require_run(conn, run_id)
        # Explicit child deletes: databases created before ON DELETE CASCADE lack it.
        conn.execute("DELETE FROM eval_results WHERE run_id = ?", (run_id,))
        conn.execute("DELETE FROM trace_events WHERE run_id = ?", (run_id,))
        conn.execute("DELETE FROM runs WHERE id = ?", (run_id,))
    return {"id": run_id, "status": "deleted"}


@app.post("/runs/{run_id}/events")
def add_event(run_id: str, event: EventIn) -> dict[str, str]:
    with connect() as conn:
        require_run(conn, run_id)
        next_index = conn.execute(
            "SELECT COALESCE(MAX(sequence_index), 0) + 1 FROM trace_events WHERE run_id = ?",
            (run_id,),
        ).fetchone()[0]
        event_id = str(uuid.uuid4())
        conn.execute(
            f"""
            INSERT INTO trace_events
            (id, run_id, sequence_index, event_type, name, input_json, output_json,
             latency_ms, token_count, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, {NOW_ISO})
            """,
            (
                event_id,
                run_id,
                next_index,
                event.event_type,
                event.name,
                json.dumps(event.input_json),
                json.dumps(event.output_json),
                event.latency_ms,
                event.token_count,
            ),
        )
    return {"id": event_id}


@app.post("/runs/{run_id}/evals")
def add_eval(run_id: str, result: EvalIn) -> dict[str, str]:
    with connect() as conn:
        require_run(conn, run_id)
        eval_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO eval_results (id, run_id, metric_name, score, passed, explanation)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (eval_id, run_id, result.metric_name, result.score, int(result.passed), result.explanation),
        )
    return {"id": eval_id}


@app.get("/compare")
def compare(base: str, candidate: str) -> dict[str, Any]:
    with connect() as conn:
        return compare_details(load_run_detail(conn, base), load_run_detail(conn, candidate))


@app.get("/regression/{task_id}")
def regression(task_id: str) -> dict[str, Any]:
    """Compare the latest run of a task against the run immediately before it."""
    with connect() as conn:
        ids = [
            r["id"]
            for r in conn.execute(
                "SELECT id FROM runs WHERE task_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 2",
                (task_id,),
            ).fetchall()
        ]
        if len(ids) < 2:
            raise HTTPException(status_code=404, detail="Need two runs for regression comparison")
        result = compare_details(load_run_detail(conn, ids[1]), load_run_detail(conn, ids[0]))
    return {"task_id": task_id, **result}


@app.get("/agent")
def agent_info() -> dict[str, Any]:
    return {"runnable_tasks": RUNNABLE_TASKS, "modes": ["good", "bad"]}


@app.post("/agent/runs")
def trigger_agent_run(body: AgentRunIn, request: Request) -> dict[str, Any]:
    """Run the bundled demo agent, which reports its trace back to this API.

    Declared sync so FastAPI runs it in a worker thread, leaving the event loop
    free to serve the agent's own callbacks while we wait.
    """
    if body.task_id not in RUNNABLE_TASKS:
        raise HTTPException(status_code=400, detail=f"The demo agent cannot run task {body.task_id}")
    # Use the socket this server is bound to, not the Host header: behind the
    # Vite dev proxy the Host header names the proxy, not the API.
    host, port = request.scope.get("server") or ("127.0.0.1", 8000)
    if host in ("0.0.0.0", "::"):
        host = "127.0.0.1"
    base_url = f"http://{host}:{port}"
    try:
        result = subprocess.run(
            [sys.executable, str(AGENT_PATH), "--mode", body.mode, "--base-url", base_url],
            cwd=ROOT,
            text=True,
            capture_output=True,
            timeout=60,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="Agent run timed out") from exc
    if result.returncode != 0:
        raise HTTPException(status_code=500, detail=(result.stderr or result.stdout).strip()[-800:])
    run_id = result.stdout.strip().split()[-1]
    with connect() as conn:
        status = require_run(conn, run_id)["status"]
    return {"id": run_id, "status": status}
