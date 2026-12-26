import type { EvalConfig } from "../api";

/**
 * Port of apps/api/tracelab_api/scoring.py for the browser-only demo.
 * tests/parity.mjs checks it against results produced by the Python version.
 */

export type Metric = { metric_name: string; score: number; passed: boolean; explanation: string };
export type ScoredEvent = { event_type: string; name: string; output_json: Record<string, unknown> };
export type ScoredRun = {
  final_output?: string | null;
  total_latency_ms?: number | null;
  estimated_cost_usd?: number | null;
};

export const round = (value: number, digits: number) => Number(value.toFixed(digits));

export function toolCalls(events: ScoredEvent[]): string[] {
  return events.filter((e) => e.event_type === "tool_call").map((e) => e.name);
}

function citations(events: ScoredEvent[]): string[] {
  const output = [...events].reverse().find((e) => e.event_type === "model_output");
  const cites = output?.output_json.citations;
  return Array.isArray(cites) ? [...new Set(cites.map(String))] : [];
}

function isSubsequence(needle: string[], haystack: string[]): boolean {
  let i = 0;
  for (const item of haystack) if (item === needle[i]) i++;
  return i === needle.length;
}

function budgetMetric(name: string, actual: number, budget: number, format: (v: number) => string): Metric {
  const passed = actual <= budget;
  return {
    metric_name: name,
    score: passed || actual <= 0 ? 1 : round(Math.max(0, budget / actual), 3),
    passed,
    explanation: `${format(actual)} ${passed ? "is under" : "exceeds"} the ${format(budget)} budget.`,
  };
}

export function scoreRun(config: EvalConfig, run: ScoredRun, events: ScoredEvent[]): Metric[] {
  const metrics: Metric[] = [];
  const called = toolCalls(events);

  const required = config.required_tools ?? [];
  if (required.length) {
    const missing = required.filter((t) => !called.includes(t));
    metrics.push({
      metric_name: "required_tool_used",
      score: round((required.length - missing.length) / required.length, 3),
      passed: !missing.length,
      explanation: missing.length ? `Missing required tool(s): ${missing.join(", ")}.` : "All required tools were called.",
    });
    if (config.enforce_tool_order && !missing.length) {
      const inOrder = isSubsequence(required, called);
      metrics.push({
        metric_name: "tool_order_correct",
        score: inOrder ? 1 : 0,
        passed: inOrder,
        explanation: inOrder
          ? "Tools were called in the required order."
          : `Expected order ${required.join(" → ")}, got ${called.join(" → ")}.`,
      });
    }
  }

  const forbidden = config.forbidden_tools ?? [];
  if (forbidden.length) {
    const used = forbidden.filter((t) => called.includes(t));
    metrics.push({
      metric_name: "forbidden_tool_not_used",
      score: used.length ? 0 : 1,
      passed: !used.length,
      explanation: used.length ? `Forbidden tool(s) called: ${used.join(", ")}.` : "No forbidden tools were called.",
    });
  }

  const facts = config.expected_facts ?? [];
  if (facts.length) {
    const output = (run.final_output ?? "").toLowerCase();
    const missing = facts.filter((f) => !output.includes(f.toLowerCase()));
    const score = round((facts.length - missing.length) / facts.length, 3);
    metrics.push({
      metric_name: "answer_contains_expected_facts",
      score,
      passed: score >= (config.min_fact_coverage ?? 1),
      explanation: missing.length ? `Answer is missing: ${missing.join(", ")}.` : "Answer mentions every expected fact.",
    });
  }

  const requiredCitations = config.required_citations ?? 0;
  if (requiredCitations > 0) {
    const count = citations(events).length;
    metrics.push({
      metric_name: "contains_required_citations",
      score: round(Math.min(1, count / requiredCitations), 3),
      passed: count >= requiredCitations,
      explanation: `${count} of ${requiredCitations} required citation(s) present.`,
    });
  }

  if (config.max_latency_ms != null) {
    metrics.push(
      budgetMetric("latency_under_budget", run.total_latency_ms ?? 0, config.max_latency_ms, (v) => `${v.toFixed(0)} ms`),
    );
  }
  if (config.max_cost_usd != null) {
    metrics.push(
      budgetMetric("cost_under_budget", run.estimated_cost_usd ?? 0, config.max_cost_usd, (v) => `$${v.toFixed(4)}`),
    );
  }
  return metrics;
}
