import { demoApi } from "./demo/backend";
import { ApiError } from "./errors";

export const API_BASE: string = import.meta.env.VITE_API_URL ?? "/api";

/** True in the public build (`vite build --mode demo`), which has no server behind it. */
export const IS_DEMO = import.meta.env.MODE === "demo";

export type RunStatus = "passed" | "failed" | "running";

export type Run = {
  id: string;
  task_id: string;
  task_name: string;
  agent_name: string;
  model: string;
  status: RunStatus;
  started_at: string;
  ended_at: string;
  total_latency_ms: number;
  total_tokens: number;
  estimated_cost_usd: number;
  final_output: string;
  average_score: number | null;
  failed_metrics: number;
  failed_metric_names: string[];
};

export type TraceEvent = {
  id: string;
  sequence_index: number;
  event_type: string;
  name: string;
  input_json: Record<string, unknown>;
  output_json: Record<string, unknown>;
  latency_ms: number;
  token_count: number;
  created_at: string;
};

export type EvalResult = {
  id: string;
  metric_name: string;
  score: number;
  passed: number;
  explanation: string;
};

export type EvalConfig = {
  required_tools?: string[];
  forbidden_tools?: string[];
  enforce_tool_order?: boolean;
  min_fact_coverage?: number;
  expected_facts?: string[];
  max_latency_ms?: number;
  max_cost_usd?: number;
  required_citations?: number;
};

export type RunDetail = Run & {
  task_input: string;
  expected_behavior: string;
  eval_config: EvalConfig;
  events: TraceEvent[];
  evals: EvalResult[];
};

export type Task = {
  id: string;
  name: string;
  input: string;
  expected_behavior: string;
  eval_config: EvalConfig;
  run_count: number;
  latest_status: RunStatus | null;
  latest_run_id: string | null;
  runnable: boolean;
};

export type MetricChange = "regressed" | "fixed" | "unchanged" | "added" | "removed";

export type Comparison = {
  base: RunDetail;
  candidate: RunDetail;
  delta: { score: number; latency_ms: number; cost_usd: number; tokens: number };
  metrics: {
    metric_name: string;
    base: EvalResult | null;
    candidate: EvalResult | null;
    delta: number | null;
    change: MetricChange;
  }[];
  tools: { base: string[]; candidate: string[]; added: string[]; removed: string[] };
};

export type AgentMode = "good" | "bad";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError("Cannot reach the TraceLab API.", 0);
  }
  if (!response.ok) {
    let detail: string | undefined;
    try {
      const body = await response.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* non-JSON error body */
    }
    // FastAPI always answers with a JSON {detail}. A non-JSON 5xx comes from the
    // dev proxy, which means the API process itself is down.
    if (detail === undefined && response.status >= 500) {
      throw new ApiError("Cannot reach the TraceLab API.", 0);
    }
    throw new ApiError(detail ?? response.statusText, response.status);
  }
  return response.json() as Promise<T>;
}

/** What the UI needs from a backend; implemented over HTTP and in the browser. */
export type Api = {
  runs: () => Promise<Run[]>;
  run: (id: string) => Promise<RunDetail>;
  deleteRun: (id: string) => Promise<{ id: string }>;
  tasks: () => Promise<Task[]>;
  compare: (base: string, candidate: string) => Promise<Comparison>;
  runAgent: (taskId: string, mode: AgentMode) => Promise<{ id: string; status: RunStatus }>;
  reseed: () => Promise<{ status: string }>;
};

const httpApi: Api = {
  runs: () => request("/runs"),
  run: (id) => request(`/runs/${encodeURIComponent(id)}`),
  deleteRun: (id) => request(`/runs/${encodeURIComponent(id)}`, { method: "DELETE" }),
  tasks: () => request("/tasks"),
  compare: (base, candidate) =>
    request(`/compare?base=${encodeURIComponent(base)}&candidate=${encodeURIComponent(candidate)}`),
  runAgent: (taskId, mode) =>
    request("/agent/runs", { method: "POST", body: JSON.stringify({ task_id: taskId, mode }) }),
  reseed: () => request("/seed", { method: "POST" }),
};

export const api: Api = IS_DEMO ? demoApi : httpApi;
