import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Circle,
  GitCompare,
  MessageSquare,
  Wrench,
} from "lucide-react";
import { api, type Run, type TraceEvent } from "../api";
import {
  BudgetMeter,
  CopyButton,
  ConfirmButton,
  EmptyState,
  ErrorNotice,
  JsonView,
  PassFail,
  ScoreBar,
  Spinner,
  StatTile,
  StatusPill,
  useAsync,
  useToast,
} from "../components/ui";
import { absoluteTime, formatCost, formatMs, formatScore, humanize, parseTime } from "../format";
import { href, navigate, queryObject, type Route } from "../router";
import { ChangeBadge, Delta } from "../components/deltas";

const EVENT_ICONS: Record<string, typeof Circle> = {
  prompt: MessageSquare,
  tool_call: Wrench,
  model_output: Bot,
  error: AlertTriangle,
};

function EventTypeTag({ type }: { type: string }) {
  const Icon = EVENT_ICONS[type] ?? Circle;
  return (
    <span className={`typeTag type-${type}`}>
      <Icon size={12} aria-hidden />
      {type.replace("_", " ")}
    </span>
  );
}

function Waterfall({
  events,
  selected,
  onSelect,
}: {
  events: TraceEvent[];
  selected?: TraceEvent;
  onSelect: (e: TraceEvent) => void;
}) {
  const total = Math.max(1, events.reduce((s, e) => s + e.latency_ms, 0));
  let offset = 0;
  return (
    <ol className="waterfall">
      {events.map((event) => {
        const start = offset;
        offset += event.latency_ms;
        return (
          <li key={event.id}>
            <button
              className={`wfRow ${selected?.id === event.id ? "active" : ""}`}
              onClick={() => onSelect(event)}
              aria-current={selected?.id === event.id ? "step" : undefined}
            >
              <span className="wfIndex">{event.sequence_index}</span>
              <span className="wfName">
                <strong>{event.name}</strong>
                <EventTypeTag type={event.event_type} />
              </span>
              <span className="wfTrack" aria-hidden>
                <span
                  className="wfBar"
                  style={{ left: `${(start / total) * 100}%`, width: `max(3px, ${(event.latency_ms / total) * 100}%)` }}
                />
              </span>
              <span className="wfStats">
                <span>{formatMs(event.latency_ms)}</span>
                <small>{event.token_count ? `${event.token_count.toLocaleString()} tok` : "—"}</small>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function RunDetailView({
  runId,
  route,
  runs,
  onBack,
  onDeleted,
}: {
  runId: string;
  route: Route;
  runs: Run[];
  onBack: () => void;
  onDeleted: () => void;
}) {
  const toast = useToast();
  const detail = useAsync(() => api.run(runId), [runId]);
  const [deleting, setDeleting] = useState(false);

  // Previous run of the same task (by start time) is the natural baseline.
  const previous = useMemo(() => {
    const current = runs.find((r) => r.id === runId);
    if (!current) return undefined;
    const t = parseTime(current.started_at).getTime();
    return runs
      .filter((r) => r.task_id === current.task_id && r.id !== runId && parseTime(r.started_at).getTime() <= t)
      .sort((a, b) => parseTime(b.started_at).getTime() - parseTime(a.started_at).getTime())[0];
  }, [runs, runId]);

  const comparison = useAsync(
    () => (previous ? api.compare(previous.id, runId) : Promise.resolve(undefined)),
    [previous?.id, runId],
  );

  if (detail.error) {
    return (
      <div className="panel">
        <ErrorNotice error={detail.error} onRetry={detail.reload} />
        <button className="btn btn-ghost" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden /> Back to runs
        </button>
      </div>
    );
  }
  if (!detail.data) {
    return (
      <div className="panel">
        <Spinner label="Loading run" />
      </div>
    );
  }

  const run = detail.data;
  const eventIndex = Number(route.query.get("event") ?? NaN);
  const selectedEvent = run.events.find((e) => e.sequence_index === eventIndex) ?? run.events[0];
  const failed = run.evals.filter((e) => !e.passed);
  const cfg = run.eval_config;
  const cmp = comparison.data;

  async function remove() {
    setDeleting(true);
    try {
      await api.deleteRun(run.id);
      toast({ title: "Run deleted", body: run.id, tone: "info" });
      onDeleted();
    } catch (err) {
      toast({ title: "Could not delete run", body: (err as Error).message, tone: "bad" });
      setDeleting(false);
    }
  }

  return (
    <article className="stack">
      <header className="detailHeader panel">
        <button className="btn btn-ghost btn-sm backBtn" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden /> Runs
        </button>
        <div className="detailTitleRow">
          <div>
            <h2 className="detailTitle">{run.task_name}</h2>
            <div className="metaRow">
              <span className="mono">{run.id}</span>
              <span>{run.agent_name}</span>
              <span>{run.model}</span>
              <span title={run.started_at}>{absoluteTime(run.started_at)}</span>
            </div>
          </div>
          <StatusPill status={run.status} />
        </div>
        <p className="taskPrompt">{run.task_input}</p>
        <div className="actionRow">
          <CopyButton text={run.id} label="Copy ID" />
          <a className="btn btn-ghost btn-sm" href={href("/compare", { base: previous?.id, candidate: run.id })}>
            <GitCompare size={14} aria-hidden /> Compare
          </a>
          <a className="btn btn-ghost btn-sm" href={href("/runs", { task: run.task_id })}>
            All runs of this task
          </a>
          <span className="spacer" />
          <ConfirmButton label="Delete" confirmLabel="Confirm delete" onConfirm={remove} busy={deleting} />
        </div>
      </header>

      <div className="statGrid statGrid-4">
        <StatTile
          label="Eval score"
          value={formatScore(run.average_score)}
          detail={failed.length ? `${failed.length} of ${run.evals.length} metrics failed` : `All ${run.evals.length} metrics passed`}
          tone={failed.length ? "bad" : "good"}
        />
        <StatTile label="Latency" value={formatMs(run.total_latency_ms)} detail={cfg.max_latency_ms ? `Budget ${formatMs(cfg.max_latency_ms)}` : undefined}>
          <BudgetMeter actual={run.total_latency_ms} budget={cfg.max_latency_ms} label="Latency vs budget" />
        </StatTile>
        <StatTile label="Cost" value={formatCost(run.estimated_cost_usd)} detail={cfg.max_cost_usd ? `Budget ${formatCost(cfg.max_cost_usd)}` : undefined}>
          <BudgetMeter actual={run.estimated_cost_usd} budget={cfg.max_cost_usd} label="Cost vs budget" />
        </StatTile>
        <StatTile label="Tokens" value={run.total_tokens.toLocaleString()} detail={`${run.events.length} trace events`} />
      </div>

      <div className="grid-trace">
        <section className="panel">
          <header className="panelHeader">
            <div>
              <h3>Trace</h3>
              <p>Each step in order. Bar position and width show when it ran and how long it took.</p>
            </div>
          </header>
          {run.events.length ? (
            <Waterfall
              events={run.events}
              selected={selectedEvent}
              onSelect={(e) =>
                navigate(`/${route.path.join("/")}`, { ...queryObject(route.query), event: e.sequence_index }, { replace: true })
              }
            />
          ) : (
            <EmptyState title="No trace events">This run did not record any steps.</EmptyState>
          )}
        </section>

        <section className="panel inspector">
          <header className="panelHeader">
            <div>
              <h3>{selectedEvent ? selectedEvent.name : "Inspector"}</h3>
              <p>
                {selectedEvent ? (
                  <>
                    <EventTypeTag type={selectedEvent.event_type} /> step {selectedEvent.sequence_index} ·{" "}
                    {formatMs(selectedEvent.latency_ms)} · {selectedEvent.token_count} tokens
                  </>
                ) : (
                  "Select a step"
                )}
              </p>
            </div>
          </header>
          {selectedEvent && (
            <>
              <JsonView title="Input" value={selectedEvent.input_json} />
              <JsonView title="Output" value={selectedEvent.output_json} />
            </>
          )}
        </section>
      </div>

      <div className="grid-2">
        <section className="panel">
          <header className="panelHeader">
            <div>
              <h3>Eval results</h3>
              <p>{failed.length ? "Failed checks are listed first." : "Every check passed."}</p>
            </div>
          </header>
          <ul className="evalList">
            {run.evals.map((item) => (
              <li key={item.id} className={`evalRow ${item.passed ? "" : "evalFail"}`}>
                <div className="evalTop">
                  <strong>{humanize(item.metric_name)}</strong>
                  <span className="evalScore">{formatScore(item.score)}</span>
                  <PassFail passed={!!item.passed} />
                </div>
                <ScoreBar score={item.score} passed={!!item.passed} />
                <p>{item.explanation}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <header className="panelHeader">
            <div>
              <h3>Final answer</h3>
              <p>What the agent returned.</p>
            </div>
            <CopyButton text={run.final_output} />
          </header>
          <blockquote className="finalOutput">{run.final_output || <em>No output recorded.</em>}</blockquote>
          <h4>Expected behavior</h4>
          <p className="muted">{run.expected_behavior}</p>
          {(cfg.required_tools?.length || cfg.expected_facts?.length) && (
            <dl className="criteria">
              {cfg.required_tools?.length ? (
                <>
                  <dt>Required tools</dt>
                  <dd className="chipRow">
                    {cfg.required_tools.map((t) => (
                      <span className="chip mono" key={t}>
                        {t}
                      </span>
                    ))}
                  </dd>
                </>
              ) : null}
              {cfg.expected_facts?.length ? (
                <>
                  <dt>Expected facts</dt>
                  <dd className="chipRow">
                    {cfg.expected_facts.map((t) => (
                      <span className="chip" key={t}>
                        {t}
                      </span>
                    ))}
                  </dd>
                </>
              ) : null}
            </dl>
          )}
        </section>
      </div>

      <section className="panel">
        <header className="panelHeader">
          <div>
            <h3>Compared with previous run</h3>
            <p>
              {previous ? (
                <>
                  Baseline is <a href={href(`/runs/${previous.id}`)}>{previous.id}</a>, the run of this task before this one.
                </>
              ) : (
                "This is the first run of this task, so there is no baseline yet."
              )}
            </p>
          </div>
          {previous && (
            <a className="btn btn-ghost btn-sm" href={href("/compare", { base: previous.id, candidate: run.id })}>
              <GitCompare size={14} aria-hidden /> Full comparison
            </a>
          )}
        </header>
        {cmp && (
          <>
            <div className="deltaRow">
              <Delta label="Score" value={Math.round(cmp.delta.score * 100)} format={(v) => `${v} pts`} higherIsBetter />
              <Delta label="Latency" value={cmp.delta.latency_ms} format={formatMs} />
              <Delta label="Cost" value={cmp.delta.cost_usd} format={formatCost} />
              <Delta label="Tokens" value={cmp.delta.tokens} format={(v) => v.toLocaleString()} />
            </div>
            {cmp.metrics.some((m) => m.change === "regressed" || m.change === "fixed") && (
              <div className="chipRow">
                {cmp.metrics
                  .filter((m) => m.change === "regressed" || m.change === "fixed")
                  .map((m) => (
                    <span key={m.metric_name} className="changeItem">
                      <ChangeBadge change={m.change} /> {humanize(m.metric_name)}
                    </span>
                  ))}
              </div>
            )}
          </>
        )}
      </section>
    </article>
  );
}
