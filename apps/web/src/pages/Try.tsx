import { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Circle, Loader2, Play, XCircle } from "lucide-react";
import { IS_DEMO, api, type AgentMode, type EvalConfig, type RunDetail, type TraceEvent } from "../api";
import { Brand, GITHUB_URL, ThemeButton, type ThemeControl } from "../components/chrome";
import { ErrorNotice, JsonView, Spinner, useAsync } from "../components/ui";
import { formatCost, formatMs } from "../format";
import { href } from "../router";

const AGENTS: { mode: AgentMode; name: string; blurb: string }[] = [
  { mode: "bad", name: "Broken agent", blurb: "Picks a project without ranking the evidence, and cites nothing." },
  { mode: "good", name: "Working agent", blurb: "Ranks the evidence first, then answers with citations." },
];

const MIN_STEP_MS = 450;
const scrollTo = (el: HTMLElement | null) =>
  el?.scrollIntoView({
    block: "nearest",
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** The task's pass criteria in plain words, in the order the scorer checks them. */
function rules(config: EvalConfig): { metric: string; text: string }[] {
  const list = (items: string[]) => new Intl.ListFormat("en").format(items);
  const out: { metric: string; text: string }[] = [];
  if (config.required_tools?.length) {
    out.push({ metric: "required_tool_used", text: `Calls ${list(config.required_tools)}` });
    if (config.enforce_tool_order) out.push({ metric: "tool_order_correct", text: "Calls those tools in order" });
  }
  if (config.forbidden_tools?.length) {
    out.push({ metric: "forbidden_tool_not_used", text: `Never calls ${list(config.forbidden_tools)}` });
  }
  if (config.expected_facts?.length) {
    out.push({ metric: "answer_contains_expected_facts", text: `Answer mentions ${list(config.expected_facts)}` });
  }
  if (config.required_citations) {
    out.push({ metric: "contains_required_citations", text: `Cites at least ${config.required_citations} sources` });
  }
  if (config.max_latency_ms != null) {
    out.push({ metric: "latency_under_budget", text: `Finishes within ${formatMs(config.max_latency_ms)}` });
  }
  if (config.max_cost_usd != null) {
    out.push({ metric: "cost_under_budget", text: `Costs no more than ${formatCost(config.max_cost_usd)}` });
  }
  return out;
}

function Step({ event, forbidden, answer }: { event: TraceEvent; forbidden: boolean; answer: string }) {
  return (
    <li className={`tryStep ${forbidden ? "tryStepBad" : ""}`}>
      <span className="tryStepNum" aria-hidden>
        {event.sequence_index}
      </span>
      <div className="tryStepBody">
        <div className="tryStepHead">
          <strong>
            {event.event_type === "prompt" ? (
              "Received the task"
            ) : event.event_type === "tool_call" ? (
              <>
                Called <code>{event.name}</code>
              </>
            ) : (
              "Gave its answer"
            )}
          </strong>
          {forbidden && <span className="chip chip-bad">Forbidden tool</span>}
          <span className="tryStepTime">{formatMs(event.latency_ms)}</span>
        </div>
        {event.event_type === "model_output" && <blockquote>{answer}</blockquote>}
        <details>
          <summary>Input and output</summary>
          <div className="tryJson">
            <JsonView title="Input" value={event.input_json} />
            <JsonView title="Output" value={event.output_json} />
          </div>
        </details>
      </div>
    </li>
  );
}

export function TryPage({ theme }: { theme: ThemeControl }) {
  const tasks = useAsync(() => api.tasks(), []);
  const task = tasks.data?.find((t) => t.runnable);

  const [mode, setMode] = useState<AgentMode>("bad");
  const [run, setRun] = useState<RunDetail>();
  const [shown, setShown] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<Error>();
  const [finished, setFinished] = useState<Partial<Record<AgentMode, string>>>({});
  const resultsRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    document.title = "TraceLab: find out why an AI agent failed";
    return () => {
      mounted.current = false;
    };
  }, []);

  async function start(next: AgentMode) {
    if (!task || running) return;
    setMode(next);
    setRunning(true);
    setError(undefined);
    setRun(undefined);
    setShown(0);
    try {
      const { id } = await api.runAgent(task.id, next);
      const detail = await api.run(id);
      if (!mounted.current) return;
      setRun(detail);
      // Replay the recorded steps one at a time so the trace is easy to follow.
      for (let i = 0; i < detail.events.length; i++) {
        await wait(Math.max(MIN_STEP_MS, detail.events[i].latency_ms));
        if (!mounted.current) return;
        setShown(i + 1);
      }
      await wait(MIN_STEP_MS);
      if (!mounted.current) return;
      setFinished((f) => ({ ...f, [next]: id }));
    } catch (err) {
      if (mounted.current) setError(err as Error);
    } finally {
      if (mounted.current) setRunning(false);
    }
  }

  const scored = run && !running ? run : undefined;
  const failed = scored?.evals.filter((e) => !e.passed).length ?? 0;
  const other = AGENTS.find((a) => a.mode !== mode)!;

  // On small screens the results sit below the fold: follow the run, then the verdict.
  useEffect(() => {
    if (running) scrollTo(resultsRef.current);
  }, [running]);
  useEffect(() => {
    if (!scored) return;
    scrollTo(nextRef.current);
    // The button that started this run was disabled or removed, which drops keyboard focus.
    if (document.activeElement === document.body) {
      nextRef.current?.querySelector<HTMLElement>(".btn")?.focus({ preventScroll: true });
    }
  }, [scored?.id]);

  return (
    <div className="tryPage">
      <header className="tryHeader">
        <Brand />
        <nav aria-label="Main">
          <a href={href("/overview")}>Dashboard</a>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <ThemeButton {...theme} />
        </nav>
      </header>

      <main>
        <section className="tryHero">
          <h1>Find out why an AI agent failed</h1>
          <p>
            TraceLab records every step an agent takes, then checks the result against fixed rules. Run one of these two
            agents and see what it catches.
          </p>
        </section>

        {tasks.error ? (
          <ErrorNotice error={tasks.error} onRetry={tasks.reload} />
        ) : !task ? (
          <Spinner />
        ) : (
          <>
            <section className="panel trySetup" aria-label="Set up a run">
              <p className="tryTask">
                <strong>The task:</strong> {task.input}
              </p>
              <div className="tryAgents" role="radiogroup" aria-label="Agent">
                {AGENTS.map((agent) => (
                  <label key={agent.mode} className={`tryAgent ${mode === agent.mode ? "active" : ""}`}>
                    <input
                      type="radio"
                      name="agent"
                      checked={mode === agent.mode}
                      disabled={running}
                      onChange={() => setMode(agent.mode)}
                    />
                    <span>
                      <strong>{agent.name}</strong>
                      <span>{agent.blurb}</span>
                    </span>
                  </label>
                ))}
              </div>
              <button className="btn btn-primary tryRun" disabled={running} onClick={() => start(mode)}>
                {running ? <Loader2 size={16} className="spin" aria-hidden /> : <Play size={16} aria-hidden />}
                {running ? "Running…" : "Run agent"}
              </button>
            </section>

            {error && <ErrorNotice error={error} onRetry={() => start(mode)} />}

            <div className="tryResults" ref={resultsRef}>
              <section className="panel">
                <h2>What the agent did</h2>
                {run || running ? (
                  <ol className="trySteps">
                    {run?.events.slice(0, shown).map((event) => (
                      <Step
                        key={event.id}
                        event={event}
                        answer={run.final_output}
                        forbidden={!!scored && !!task.eval_config.forbidden_tools?.includes(event.name)}
                      />
                    ))}
                    {running && (!run || shown < run.events.length) && (
                      <li className="tryStep tryStepPending">
                        <Loader2 size={16} className="spin" aria-hidden /> Working…
                      </li>
                    )}
                  </ol>
                ) : (
                  <p className="tryIdle">Press Run agent and its steps will appear here.</p>
                )}
              </section>

              <section className="panel">
                <h2 aria-live="polite">
                  {scored ? (
                    <span className={failed ? "tone-bad" : "tone-good"}>
                      {failed ? `Failed ${failed} of ${scored.evals.length} checks` : `Passed all ${scored.evals.length} checks`}
                    </span>
                  ) : (
                    "What it must do to pass"
                  )}
                </h2>
                <ul className="tryChecks">
                  {rules(task.eval_config).map(({ metric, text }) => {
                    const result = scored?.evals.find((e) => e.metric_name === metric);
                    return (
                      <li key={metric}>
                        {!result ? (
                          <Circle size={18} className="tryPending" aria-hidden />
                        ) : result.passed ? (
                          <CheckCircle2 size={18} className="tone-good" aria-label="Passed" />
                        ) : (
                          <XCircle size={18} className="tone-bad" aria-label="Failed" />
                        )}
                        <span>
                          <strong>{text}</strong>
                          {result && !result.passed && <span className="tone-bad">{result.explanation}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>

            {scored && (
              <div className="tryNext" ref={nextRef}>
                {finished.good && finished.bad ? (
                  <a className="btn btn-primary" href={href("/compare", { base: finished.bad, candidate: finished.good })}>
                    Compare the two runs <ArrowRight size={15} aria-hidden />
                  </a>
                ) : (
                  <button className="btn btn-primary" onClick={() => start(other.mode)}>
                    <Play size={15} aria-hidden /> Now run the {other.name.toLowerCase()}
                  </button>
                )}
                <a className="btn" href={href(`/runs/${scored.id}`)}>
                  Open this run in the dashboard
                </a>
              </div>
            )}
          </>
        )}
      </main>

      <footer className="tryFooter">
        <p>
          Both agents are scripted and don’t call a language model, so step times are simulated. The scoring is real: it
          is computed from each run’s trace.
          {IS_DEMO && " This demo runs entirely in your browser, and your runs are saved only on this device."}
        </p>
      </footer>
    </div>
  );
}
