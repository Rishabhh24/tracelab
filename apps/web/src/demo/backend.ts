import type { Api, Comparison, MetricChange, Run, RunDetail, Task } from "../api";
import { ApiError } from "../errors";
import { runDemoAgent } from "./agent";
import { round, scoreRun, toolCalls } from "./scoring";
import seedJson from "./seed.json";

/**
 * In-browser stand-in for the FastAPI backend, used by the public demo build.
 * Seeded runs ship with the page; runs a visitor records live in their own
 * localStorage, so visitors never see or affect each other's data.
 */

const seed = seedJson as unknown as { tasks: Task[]; runs: RunDetail[] };
const RUNNABLE = ["resume-fit-001"];
const STORAGE_KEY = "tracelab-demo-v1";
const MAX_ADDED = 50;

type Sandbox = { added: RunDetail[]; deleted: string[] };

let sandbox: Sandbox = load();

function load(): Sandbox {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (Array.isArray(saved?.added) && Array.isArray(saved?.deleted)) return saved;
  } catch {
    /* storage blocked or corrupt: start fresh, in memory */
  }
  return { added: [], deleted: [] };
}

function save(next: Sandbox) {
  sandbox = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked or full: the sandbox still works until the tab closes */
  }
}

/** Newest first, like the API. */
function allRuns(): RunDetail[] {
  return [...sandbox.added, ...seed.runs]
    .filter((r) => !sandbox.deleted.includes(r.id))
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

function find(id: string): RunDetail {
  const run = allRuns().find((r) => r.id === id);
  if (!run) throw new ApiError("Run not found", 404);
  return run;
}

function summarize(run: RunDetail): Run {
  const { task_input, expected_behavior, eval_config, events, evals, ...rest } = run;
  return { ...rest, failed_metric_names: evals.filter((e) => !e.passed).map((e) => e.metric_name) };
}

export function compareRuns(base: RunDetail, candidate: RunDetail): Comparison {
  const names = [...new Set([...base.evals, ...candidate.evals].map((e) => e.metric_name))].sort();
  const baseTools = toolCalls(base.events);
  const candidateTools = toolCalls(candidate.events);
  return {
    base,
    candidate,
    delta: {
      score: round((candidate.average_score ?? 0) - (base.average_score ?? 0), 3),
      latency_ms: candidate.total_latency_ms - base.total_latency_ms,
      cost_usd: round(candidate.estimated_cost_usd - base.estimated_cost_usd, 4),
      tokens: candidate.total_tokens - base.total_tokens,
    },
    metrics: names.map((metric_name) => {
      const b = base.evals.find((e) => e.metric_name === metric_name) ?? null;
      const c = candidate.evals.find((e) => e.metric_name === metric_name) ?? null;
      let change: MetricChange = "unchanged";
      if (!b) change = "added";
      else if (!c) change = "removed";
      else if (b.passed && !c.passed) change = "regressed";
      else if (!b.passed && c.passed) change = "fixed";
      return { metric_name, base: b, candidate: c, delta: b && c ? round(c.score - b.score, 3) : null, change };
    }),
    tools: {
      base: baseTools,
      candidate: candidateTools,
      added: candidateTools.filter((t) => !baseTools.includes(t)),
      removed: baseTools.filter((t) => !candidateTools.includes(t)),
    },
  };
}

export const demoApi: Api = {
  runs: async () => allRuns().map(summarize),
  run: async (id) => find(id),
  tasks: async () => {
    const runs = allRuns();
    return seed.tasks.map((task) => {
      const mine = runs.filter((r) => r.task_id === task.id);
      return {
        ...task,
        run_count: mine.length,
        latest_status: mine[0]?.status ?? null,
        latest_run_id: mine[0]?.id ?? null,
      };
    });
  },
  compare: async (base, candidate) => compareRuns(find(base), find(candidate)),
  deleteRun: async (id) => {
    find(id);
    save({ added: sandbox.added.filter((r) => r.id !== id), deleted: [...sandbox.deleted, id] });
    return { id };
  },
  runAgent: async (taskId, mode) => {
    const task = seed.tasks.find((t) => t.id === taskId);
    if (!task || !RUNNABLE.includes(taskId)) throw new ApiError(`The demo agent cannot run task ${taskId}`, 400);

    const result = runDemoAgent(mode);
    const metrics = scoreRun(task.eval_config, result.run, result.events);
    const failed = metrics.filter((m) => !m.passed).length;
    const id = `run-${Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
    const started = Date.now();
    let elapsed = 0;
    const run: RunDetail = {
      id,
      task_id: task.id,
      task_name: task.name,
      task_input: task.input,
      expected_behavior: task.expected_behavior,
      eval_config: task.eval_config,
      agent_name: "research-agent",
      model: "deterministic-demo-agent",
      status: failed ? "failed" : "passed",
      started_at: new Date(started).toISOString(),
      ended_at: new Date(started + result.run.total_latency_ms).toISOString(),
      ...result.run,
      events: result.events.map((event, i) => {
        elapsed += event.latency_ms;
        return {
          ...event,
          id: `${id}-event-${i + 1}`,
          sequence_index: i + 1,
          created_at: new Date(started + elapsed).toISOString(),
        };
      }),
      evals: metrics
        .map((m, i) => ({ ...m, id: `${id}-eval-${i + 1}`, passed: Number(m.passed) }))
        .sort((a, b) => a.passed - b.passed || a.metric_name.localeCompare(b.metric_name)),
      average_score: round(metrics.reduce((sum, m) => sum + m.score, 0) / metrics.length, 4),
      failed_metrics: failed,
      failed_metric_names: [],
    };
    save({ ...sandbox, added: [run, ...sandbox.added].slice(0, MAX_ADDED) });
    return { id, status: run.status };
  },
  reseed: async () => {
    save({ added: [], deleted: [] });
    return { status: "seeded" };
  },
};
