import { useEffect, useMemo } from "react";
import { AlertTriangle, ArrowLeftRight, ArrowRight, GitCompare } from "lucide-react";
import { api, type MetricChange, type Run } from "../api";
import { EmptyState, ErrorNotice, PassFail, Spinner, StatusPill, useAsync } from "../components/ui";
import { formatCost, formatMs, formatScore, humanize, parseTime, relativeTime, signed } from "../format";
import { href, navigate, type Route } from "../router";
import { ChangeBadge, Delta } from "../components/deltas";

function RunPicker({
  label,
  value,
  runs,
  onChange,
}: {
  label: string;
  value?: string;
  runs: Run[];
  onChange: (id: string) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, Run[]>();
    runs.forEach((r) => map.set(r.task_name, [...(map.get(r.task_name) ?? []), r]));
    return [...map.entries()];
  }, [runs]);
  return (
    <label className="picker">
      <span>{label}</span>
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>
          Choose a run…
        </option>
        {groups.map(([task, list]) => (
          <optgroup key={task} label={task}>
            {list.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} · {r.status} · {formatScore(r.average_score)} · {relativeTime(r.started_at)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

function ToolSequence({ tools, highlight, kind }: { tools: string[]; highlight: string[]; kind: "added" | "removed" }) {
  if (!tools.length) return <span className="muted">No tool calls</span>;
  return (
    <div className="toolSeq">
      {tools.map((tool, i) => (
        <span key={`${tool}-${i}`} className="toolSeqItem">
          {i > 0 && <ArrowRight size={12} className="muted" aria-hidden />}
          <span className={`chip mono ${highlight.includes(tool) ? `chip-${kind}` : ""}`}>
            {highlight.includes(tool) ? (kind === "added" ? "+ " : "− ") : ""}
            {tool}
          </span>
        </span>
      ))}
    </div>
  );
}

export function ComparePage({ route, runs }: { route: Route; runs: Run[] }) {
  const base = route.query.get("base") ?? undefined;
  const candidate = route.query.get("candidate") ?? undefined;

  // Sensible default: newest run vs the previous run of the same task.
  useEffect(() => {
    if ((base && candidate) || !runs.length) return;
    const byTime = [...runs].sort((a, b) => parseTime(b.started_at).getTime() - parseTime(a.started_at).getTime());
    const cand = candidate ? runs.find((r) => r.id === candidate) : byTime.find((r) => byTime.some((o) => o.task_id === r.task_id && o.id !== r.id)) ?? byTime[0];
    if (!cand) return;
    const prev = byTime.find(
      (r) => r.task_id === cand.task_id && r.id !== cand.id && parseTime(r.started_at) <= parseTime(cand.started_at),
    );
    const fallback = byTime.find((r) => r.id !== cand.id);
    navigate("/compare", { base: base ?? prev?.id ?? fallback?.id, candidate: cand.id }, { replace: true });
  }, [base, candidate, runs]);

  const cmp = useAsync(
    () => (base && candidate && base !== candidate ? api.compare(base, candidate) : Promise.resolve(undefined)),
    [base, candidate],
  );

  const set = (key: "base" | "candidate", id: string) => navigate("/compare", { base, candidate, [key]: id });
  const data = cmp.data;

  return (
    <div className="stack">
      <section className="panel compareBar">
        <RunPicker label="Baseline" value={base} runs={runs} onChange={(id) => set("base", id)} />
        <button
          className="iconBtn swapBtn"
          onClick={() => navigate("/compare", { base: candidate, candidate: base })}
          aria-label="Swap baseline and candidate"
          title="Swap"
        >
          <ArrowLeftRight size={16} />
        </button>
        <RunPicker label="Candidate" value={candidate} runs={runs} onChange={(id) => set("candidate", id)} />
      </section>

      {runs.length < 2 ? (
        <EmptyState icon={<GitCompare size={26} />} title="Need at least two runs">
          Record another run with <strong>Run agent</strong> to compare.
        </EmptyState>
      ) : base && base === candidate ? (
        <EmptyState title="Pick two different runs">Baseline and candidate are the same run.</EmptyState>
      ) : cmp.error ? (
        <ErrorNotice error={cmp.error} onRetry={cmp.reload} />
      ) : !data ? (
        <div className="panel">
          <Spinner label="Comparing" />
        </div>
      ) : (
        <>
          {data.base.task_id !== data.candidate.task_id && (
            <div className="notice notice-warn" role="note">
              <AlertTriangle size={16} aria-hidden />
              These runs are for different tasks, so their metrics and budgets are not directly comparable.
            </div>
          )}

          <div className="grid-2">
            {[data.base, data.candidate].map((r, i) => (
              <section className="panel compareHead" key={r.id}>
                <div className="eyebrow">{i === 0 ? "Baseline" : "Candidate"}</div>
                <div className="detailTitleRow">
                  <div>
                    <a href={href(`/runs/${r.id}`)} className="mono">
                      {r.id}
                    </a>
                    <div className="muted">{r.task_name}</div>
                  </div>
                  <StatusPill status={r.status} />
                </div>
                <div className="miniStats">
                  <span>
                    Score <strong>{formatScore(r.average_score)}</strong>
                  </span>
                  <span>
                    Latency <strong>{formatMs(r.total_latency_ms)}</strong>
                  </span>
                  <span>
                    Cost <strong>{formatCost(r.estimated_cost_usd)}</strong>
                  </span>
                  <span>
                    Tokens <strong>{r.total_tokens.toLocaleString()}</strong>
                  </span>
                </div>
              </section>
            ))}
          </div>

          <section className="panel">
            <header className="panelHeader">
              <div>
                <h3>Change from baseline to candidate</h3>
              </div>
            </header>
            <div className="deltaRow">
              <Delta label="Score" value={Math.round(data.delta.score * 100)} format={(v) => `${v} pts`} higherIsBetter />
              <Delta label="Latency" value={data.delta.latency_ms} format={formatMs} />
              <Delta label="Cost" value={data.delta.cost_usd} format={formatCost} />
              <Delta label="Tokens" value={data.delta.tokens} format={(v) => v.toLocaleString()} />
            </div>
          </section>

          <section className="panel">
            <header className="panelHeader">
              <div>
                <h3>Metrics</h3>
                <p>
                  {data.metrics.filter((m) => m.change === "regressed").length} regressed ·{" "}
                  {data.metrics.filter((m) => m.change === "fixed").length} fixed
                </p>
              </div>
            </header>
            <div className="tableScroll">
              <table className="dataTable metricsTable">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th className="num">Baseline</th>
                    <th className="num">Candidate</th>
                    <th className="num">Change</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.metrics]
                    .sort((a, b) => order(a.change) - order(b.change))
                    .map((m) => (
                      <tr key={m.metric_name} className={m.change === "regressed" ? "rowBad" : ""}>
                        <td>
                          <strong>{humanize(m.metric_name)}</strong>
                          <div className="muted small">{(m.candidate ?? m.base)?.explanation}</div>
                        </td>
                        <td className="num">{m.base ? <>{formatScore(m.base.score)} <PassFail passed={!!m.base.passed} /></> : "—"}</td>
                        <td className="num">
                          {m.candidate ? <>{formatScore(m.candidate.score)} <PassFail passed={!!m.candidate.passed} /></> : "—"}
                        </td>
                        <td className="num">{m.delta === null ? "—" : signed(Math.round(m.delta * 100), (v) => `${v} pts`)}</td>
                        <td>
                          <ChangeBadge change={m.change} />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <header className="panelHeader">
              <div>
                <h3>Tool calls</h3>
                <p>Order of tool calls in each run. Tools only one run called are marked.</p>
              </div>
            </header>
            <div className="toolCompare">
              <div>
                <div className="eyebrow">Baseline</div>
                <ToolSequence tools={data.tools.base} highlight={data.tools.removed} kind="removed" />
              </div>
              <div>
                <div className="eyebrow">Candidate</div>
                <ToolSequence tools={data.tools.candidate} highlight={data.tools.added} kind="added" />
              </div>
            </div>
          </section>

          <div className="grid-2">
            {[data.base, data.candidate].map((r, i) => (
              <section className="panel" key={r.id}>
                <header className="panelHeader">
                  <div>
                    <h3>{i === 0 ? "Baseline" : "Candidate"} answer</h3>
                  </div>
                </header>
                <blockquote className="finalOutput">{r.final_output || <em>No output recorded.</em>}</blockquote>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function order(change: MetricChange) {
  return ["regressed", "fixed", "added", "removed", "unchanged"].indexOf(change);
}
