# TraceLab

AI agent evaluation and observability dashboard.

**[Try the live demo](https://rishabhh24.github.io/tracelab/)**: run a working or a broken agent and see which checks it fails. No install or sign-up.

[![Try it page: the broken agent's steps next to the four checks it failed](docs/tracelab-try.png)](https://rishabhh24.github.io/tracelab/)

TraceLab is a portfolio-grade developer tool for inspecting AI agent runs. It captures model prompts, tool calls, observations, final outputs, latency, token usage, estimated cost, and eval results so agent failures are easy to debug.

## Why This Exists

AI agents fail in ways normal app logs do not explain: wrong tool arguments, unsupported claims, hidden latency spikes, excessive cost, and regressions that only appear after a prompt or model change. TraceLab makes those failures inspectable and testable.

## What It Shows

- **Try it** (home page): run a working or a broken agent, watch each step, and see which checks pass or fail
- **Overview**: pass rate, average score, latency and cost tiles, an eval-score-by-run chart against the 75% gate, the most frequently failing metrics, recent failures, and per-task health
- **Runs**: searchable, filterable run list (status, task, sort) with a run detail view: latency/cost budget meters, a trace waterfall, a JSON event inspector, eval results, final vs expected answer, and a diff against the previous run of the same task
- **Compare**: pick any two runs and see score/latency/cost/token deltas, per-metric regressions and fixes, and tool-call sequence differences
- **Tasks**: every eval task with its criteria (required/forbidden tools, budgets, citations), latest result, and one-click demo agent runs
- **Run agent from the UI**: trigger good or bad demo runs and reset demo data without leaving the dashboard
- Shareable URLs for every view (a run, a trace step, a comparison, a filtered list), light/dark theme, keyboard shortcuts (`/` search, `j`/`k` move through runs)
- Server-side deterministic scoring and a CLI quality gate for CI

![Overview: headline numbers, eval score by run, most failed metrics, and task health](docs/tracelab-overview.png)

## Architecture

```text
example agent
    |
    | emits prompts, tool calls, outputs, evals
    v
TraceLab Python SDK
    |
    | POST /runs, /events, /evals
    v
FastAPI + SQLite
    |
    | GET /runs, /runs/{id}, /regression/{task}
    v
React dashboard
```

## Demo Flow

1. Start everything with `npm run dev` and open the dashboard at http://127.0.0.1:5173/#/overview.
2. Click **Run agent** → **good**: a passing trace appears and opens.
3. Click **Run agent** → **bad**: a failing trace appears, with the failed metrics and the regression vs the good run.
4. Open **Compare** to diff the two runs metric by metric and tool by tool.
5. Run the eval gate and watch the bad run fail CI-style.

## Live Demo

The [public site](https://rishabhh24.github.io/tracelab/) is this same React app, built with `vite build --mode demo`. That build has no server. The code in `apps/web/src/demo` stands in for the API: it runs the scripted agent, scores the run, and saves it in the visitor's own `localStorage`, so visitors never see or change each other's runs. The agents don't call a language model, and their step times are sampled rather than measured.

The in-browser agent, scorer, and comparison are TypeScript ports of the Python code. CI keeps the two in step:

- `scripts/export_demo.py` writes the demo data, plus the Python code's own results, to JSON. CI fails if the committed files are out of date.
- `npm run test:web` runs the TypeScript ports on the same inputs and requires identical results.

After changing `tasks.yaml`, `scoring.py`, `seed.py`, or the demo agent, regenerate the files:

```bash
.venv/bin/python scripts/export_demo.py
```

Preview the public version with `npm run demo` at http://127.0.0.1:5174. Every push to `main` that passes CI is deployed to GitHub Pages.

## Stack

- Frontend: React, TypeScript, Vite (no UI framework; hand-rolled SVG charts)
- Backend: FastAPI, SQLite, PyYAML
- Data: tasks in `examples/research-agent/tasks.yaml`, seeded demo traces, and runs recorded by the SDK

![Run detail: budgets, trace waterfall, event inspector](docs/tracelab-runs.png)

![Compare two runs: deltas, regressed metrics, tool-call diff](docs/tracelab-compare.png)

## Run Locally

Requirements: Python 3.10+ and Node 20+.

Create a virtualenv in the project root and install backend dependencies (the launcher picks up `.venv` automatically):

```bash
# with uv
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r apps/api/requirements-dev.txt

# or with plain venv
python3 -m venv .venv
.venv/bin/python -m pip install -r apps/api/requirements-dev.txt
```

On Windows use `.venv\Scripts\python.exe` in place of `.venv/bin/python`.

Install frontend dependencies:

```bash
npm --prefix apps/web install
```

Start the API and the dashboard together:

```bash
npm run dev
```

Open http://127.0.0.1:5173 for the Try it page, or http://127.0.0.1:5173/#/overview for the dashboard. The app talks to the API through a Vite proxy at `/api`.

If port 8000 is already taken, move the API; the dashboard proxy follows it:

```bash
TRACELAB_API_PORT=8001 npm run dev
```

Other scripts: `npm run api`, `npm run web`, `npm test` (backend tests), `npm run test:web` (live demo tests), `npm run build`.

## Generate A New Trace

Click **Run agent** in the dashboard and choose **good** or **bad** mode. Or, with the API running, use the CLI:

```bash
.venv/bin/python examples/research-agent/agent.py --mode good
.venv/bin/python examples/research-agent/agent.py --mode bad
```

Pass `--base-url http://127.0.0.1:8001` if the API is on another port.

## How Runs Are Scored

The agent does not grade itself. When a run finishes, the API scores it against the task's `eval_config` from `tasks.yaml` and derives the run status from the results:

| Metric | Config key | Passes when |
| --- | --- | --- |
| `required_tool_used` | `required_tools` | every required tool was called |
| `tool_order_correct` | `enforce_tool_order` | required tools were called in the listed order |
| `forbidden_tool_not_used` | `forbidden_tools` | none of the forbidden tools were called |
| `answer_contains_expected_facts` | `expected_facts` | the final answer contains every expected phrase |
| `contains_required_citations` | `required_citations` | the final answer has at least that many distinct citations |
| `latency_under_budget` | `max_latency_ms` | total run latency is within budget |
| `cost_under_budget` | `max_cost_usd` | estimated cost is within budget |

Agents can still post extra metrics (for example LLM-as-judge scores) with `run.eval(...)`. Any failing metric fails the run.

## Run The Eval Gate

This command runs the example agent, fetches the stored eval results, prints a quality report, and exits nonzero if the run fails the configured gate.

```bash
PYTHONPATH=packages/evals .venv/bin/python -m tracelab_evals.run_eval --mode good --min-score 0.75 --max-failed 0
```

Deliberately fail the gate:

```bash
PYTHONPATH=packages/evals .venv/bin/python -m tracelab_evals.run_eval --mode bad --min-score 0.75 --max-failed 0
```

This is the core production signal of the project: AI behavior can be regression-tested before release. CI runs the backend tests, builds the dashboard, checks that the gate passes the good agent and fails the bad one, and then deploys the live demo from `main`.

## API

- `GET /health`
- `GET /tasks`: tasks with run count and latest result
- `GET /runs?task_id=&status=`: runs with average score and failed metric names
- `GET /runs/{run_id}`: run detail with trace events and eval results
- `POST /runs`, `POST /runs/{run_id}/events`, `POST /runs/{run_id}/evals`: used by the SDK while a run is in progress
- `PATCH /runs/{run_id}`: finish a run; scores it and returns its status
- `DELETE /runs/{run_id}`
- `GET /compare?base=&candidate=`: diff any two runs
- `GET /regression/{task_id}`: latest run of a task vs the run before it
- `GET /agent`, `POST /agent/runs`: run the bundled demo agent
- `POST /seed`: reset to the seeded demo data

## What Makes This Different From A Chatbot

TraceLab is not the agent. TraceLab is the reliability layer around the agent. It records what happened, scores whether it was acceptable, and makes failures visible enough to debug.

That distinction matters for AI infrastructure roles because production teams need evals, traces, and regression gates more than another demo chat box.

## Resume Positioning

Built TraceLab, an AI agent observability and evaluation platform with trace replay, tool-call correctness scoring, latency/cost analytics, and regression checks for production AI systems.

Additional bullets:

- Implemented a Python tracing SDK and FastAPI backend to capture model prompts, tool calls, observations, token usage, latency, and evaluation results.
- Built deterministic agent eval gates for answer quality, groundedness, required tool use, citation coverage, latency, and cost budgets.
- Designed a React dashboard for inspecting trace timelines, JSON event payloads, eval failures, and baseline-vs-latest regressions.

## Next Improvements

- Add an animated walkthrough GIF
- Make the demo agent implement more than `resume-fit-001` so every task is runnable
- Add OpenAI-compatible live model mode
- Add RAG-specific groundedness examples
- Add trace export to JSON/OpenTelemetry-style format
