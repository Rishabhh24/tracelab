import type { AgentMode } from "../api";
import { round } from "./scoring";

/**
 * Port of examples/research-agent/agent.py. It is a scripted agent: no language
 * model is called, and step latencies are sampled rather than measured.
 */

const USD_PER_1K_TOKENS = 0.008;

const JOB_TEXT = `Founding Machine Learning Engineer role focused on production AI agents,
evaluation frameworks, model latency, browser automation, tool use, and
developer-facing infrastructure.`;

const PROJECTS = [
  {
    name: "TraceLab",
    evidence: [
      "AI agent observability dashboard",
      "tool-call correctness scoring",
      "latency and cost regression checks",
      "CI-ready eval gates",
    ],
  },
  { name: "ApplyPilot", evidence: ["resume tailoring", "job matching", "application tracking"] },
  { name: "BEV Dashboard", evidence: ["robotics perception", "3.0 ms inference", "semantic segmentation"] },
];

const REQUIREMENTS = [
  "agent evaluation",
  "tool-use reliability",
  "latency optimization",
  "developer tooling",
  "production AI systems",
];

export type AgentEvent = {
  event_type: string;
  name: string;
  input_json: Record<string, unknown>;
  output_json: Record<string, unknown>;
  latency_ms: number;
  token_count: number;
};

export type AgentResult = {
  events: AgentEvent[];
  run: { final_output: string; total_latency_ms: number; total_tokens: number; estimated_cost_usd: number };
};

const randomBetween = (low: number, high: number) => low + Math.floor(Math.random() * (high - low + 1));

function rankEvidence() {
  const ranked = PROJECTS.map(({ name, evidence }) => {
    const text = evidence.join(" ").toLowerCase();
    const score = REQUIREMENTS.filter((r) => r.split(" ").some((word) => text.includes(word))).length;
    return { project: name, score, evidence };
  }).sort((a, b) => b.score - a.score);
  return { ranked, top_project: ranked[0].project };
}

export function runDemoAgent(mode: AgentMode, latency: (low: number, high: number) => number = randomBetween): AgentResult {
  const events: AgentEvent[] = [];
  const tool = (name: string, input: Record<string, unknown>, output: Record<string, unknown>, ms: number) =>
    events.push({ event_type: "tool_call", name, input_json: input, output_json: output, latency_ms: ms, token_count: 0 });

  events.push({
    event_type: "prompt",
    name: "task_prompt",
    input_json: { text: "Choose the strongest portfolio project for a founding ML engineer role." },
    output_json: { estimated_tokens: 145 },
    latency_ms: 0,
    token_count: 145,
  });
  tool("extract_requirements", { job_text: JOB_TEXT }, { requirements: REQUIREMENTS }, latency(120, 260));

  let text: string;
  let citations: string[];
  if (mode === "bad") {
    tool(
      "portfolio_selector",
      { projects: ["generic chatbot"] },
      { top_project: "generic chatbot", confidence: 0.37 },
      latency(260, 420),
    );
    text = "Build a general chatbot because it is easy to demo.";
    citations = [];
  } else {
    tool("rank_evidence", { projects: PROJECTS, requirements: REQUIREMENTS }, rankEvidence(), latency(180, 360));
    text =
      "TraceLab is the strongest project because it demonstrates agent evaluation, trace observability, " +
      "tool-call correctness, and latency/cost regression checks for production AI systems. [requirements] [project-evidence]";
    citations = ["requirements", "project-evidence"];
  }
  events.push({
    event_type: "model_output",
    name: "final_answer",
    input_json: {},
    output_json: { text, citations },
    latency_ms: latency(280, 520),
    token_count: mode === "good" ? 640 : 410,
  });

  const totalTokens = events.reduce((sum, e) => sum + e.token_count, 0);
  return {
    events,
    run: {
      final_output: text,
      total_latency_ms: events.reduce((sum, e) => sum + e.latency_ms, 0),
      total_tokens: totalTokens,
      estimated_cost_usd: round((totalTokens / 1000) * USD_PER_1K_TOKENS, 5),
    },
  };
}
