import { useMemo } from "react";
import { ArrowRight, Inbox, XCircle } from "lucide-react";
import type { Run, Task } from "../api";
import { BarList, ScoreLineChart } from "../components/charts";
import { EmptyState, StatTile, StatusPill } from "../components/ui";
import { formatCost, formatMs, formatScore, humanize, median, parseTime, relativeTime } from "../format";
import { href, navigate } from "../router";

const GATE = 0.75;

export function Overview({ runs, tasks }: { runs: Run[]; tasks: Task[] }) {
  const chronological = useMemo(
    () => [...runs].sort((a, b) => parseTime(a.started_at).getTime() - parseTime(b.started_at).getTime()),
    [runs],
  );

  const stats = useMemo(() => {
    const scored = runs.filter((r) => r.average_score !== null);
    const passed = runs.filter((r) => r.status === "passed").length;
    return {
      total: runs.length,
      passed,
      failed: runs.filter((r) => r.status === "failed").length,
      passRate: runs.length ? passed / runs.length : 0,
      avgScore: scored.length ? scored.reduce((s, r) => s + (r.average_score ?? 0), 0) / scored.length : null,
      medianLatency: median(runs.map((r) => r.total_latency_ms)),
      totalCost: runs.reduce((s, r) => s + r.estimated_cost_usd, 0),
      totalTokens: runs.reduce((s, r) => s + r.total_tokens, 0),
    };
  }, [runs]);

  const failingMetrics = useMemo(() => {
    const counts = new Map<string, number>();
    runs.forEach((r) => r.failed_metric_names.forEach((m) => counts.set(m, (counts.get(m) ?? 0) + 1)));
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(([metric, count]) => ({
        key: metric,
        label: humanize(metric),
        value: count,
        tooltip: `${humanize(metric)}: failed in ${count} of ${runs.length} runs`,
      }));
  }, [runs]);

  const taskHealth = useMemo(
    () =>
      tasks
        .map((task) => {
          const taskRuns = runs.filter((r) => r.task_id === task.id);
          const passed = taskRuns.filter((r) => r.status === "passed").length;
          return { task, count: taskRuns.length, passRate: taskRuns.length ? passed / taskRuns.length : null };
        })
        .sort((a, b) => b.count - a.count),
    [tasks, runs],
  );

  const recentFailures = runs.filter((r) => r.status === "failed").slice(0, 5);

  if (!runs.length) {
    return (
      <EmptyState icon={<Inbox size={28} />} title="No runs yet">
        Use <strong>Run agent</strong> in the top bar to record a trace, or reset the demo data.
      </EmptyState>
    );
  }

  return (
    <div className="stack">
      <div className="statGrid">
        <StatTile label="Runs" value={stats.total} detail={`${stats.passed} passed · ${stats.failed} failed`} />
        <StatTile
          label="Pass rate"
          value={formatScore(stats.passRate)}
          detail={stats.failed ? `${stats.failed} run${stats.failed === 1 ? "" : "s"} need attention` : "All runs passing"}
          tone={stats.failed ? "bad" : "good"}
        />
        <StatTile label="Average eval score" value={formatScore(stats.avgScore)} detail={`Gate is ${formatScore(GATE)}`} />
        <StatTile label="Median latency" value={formatMs(stats.medianLatency)} detail="Per run, end to end" />
        <StatTile label="Total cost" value={formatCost(stats.totalCost)} detail={`${stats.totalTokens.toLocaleString()} tokens`} />
      </div>

      <div className="grid-2-1">
        <section className="panel">
          <header className="panelHeader">
            <div>
              <h2>Eval score by run</h2>
              <p>Average metric score per run, oldest to newest. Click a point to open the run.</p>
            </div>
          </header>
          <ScoreLineChart
            label={`Line chart of average eval score for ${chronological.length} runs`}
            threshold={GATE}
            onSelect={(id) => navigate(`/runs/${id}`)}
            points={chronological.map((r) => ({
              id: r.id,
              value: r.average_score ?? 0,
              xLabel: parseTime(r.started_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
              title: `${r.task_name} · ${r.id}`,
              passed: r.status === "passed",
            }))}
          />
          <details className="tableView">
            <summary>View as table</summary>
            <div className="tableScroll">
              <table className="dataTable">
                <thead>
                  <tr>
                    <th>Run</th>
                    <th>Task</th>
                    <th>Started</th>
                    <th className="num">Score</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {chronological.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <a href={href(`/runs/${r.id}`)}>{r.id}</a>
                      </td>
                      <td>{r.task_name}</td>
                      <td>{relativeTime(r.started_at)}</td>
                      <td className="num">{formatScore(r.average_score)}</td>
                      <td>
                        <StatusPill status={r.status} size="sm" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </section>

        <section className="panel">
          <header className="panelHeader">
            <div>
              <h2>Most failed metrics</h2>
              <p>Number of runs where each metric failed.</p>
            </div>
          </header>
          {failingMetrics.length ? (
            <BarList items={failingMetrics} />
          ) : (
            <EmptyState title="No failing metrics">Every recorded run passes all of its checks.</EmptyState>
          )}
        </section>
      </div>

      <div className="grid-2">
        <section className="panel">
          <header className="panelHeader">
            <div>
              <h2>Recent failures</h2>
              <p>Newest failed runs and what broke.</p>
            </div>
            <a className="btn btn-ghost btn-sm" href={href("/runs", { status: "failed" })}>
              All failures <ArrowRight size={14} aria-hidden />
            </a>
          </header>
          {recentFailures.length ? (
            <ul className="linkList">
              {recentFailures.map((r) => (
                <li key={r.id}>
                  <a href={href(`/runs/${r.id}`)} className="linkRow">
                    <XCircle size={16} className="tone-bad" aria-label="failed" />
                    <span className="linkMain">
                      <strong>{r.task_name}</strong>
                      <small>
                        {r.id} · {relativeTime(r.started_at)}
                      </small>
                    </span>
                    <span className="chipRow">
                      {r.failed_metric_names.slice(0, 2).map((m) => (
                        <span className="chip chip-bad" key={m}>
                          {humanize(m)}
                        </span>
                      ))}
                      {r.failed_metric_names.length > 2 && <span className="chip">+{r.failed_metric_names.length - 2}</span>}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No failures">Nothing is failing right now.</EmptyState>
          )}
        </section>

        <section className="panel">
          <header className="panelHeader">
            <div>
              <h2>Task health</h2>
              <p>Latest result and pass rate per eval task.</p>
            </div>
            <a className="btn btn-ghost btn-sm" href={href("/tasks")}>
              All tasks <ArrowRight size={14} aria-hidden />
            </a>
          </header>
          <table className="dataTable healthTable">
            <thead>
              <tr>
                <th>Task</th>
                <th className="num">Runs</th>
                <th className="num">Pass rate</th>
                <th>Latest</th>
              </tr>
            </thead>
            <tbody>
              {taskHealth.map(({ task, count, passRate }) => (
                <tr key={task.id}>
                  <td>
                    <a href={href("/runs", { task: task.id })}>{task.name}</a>
                  </td>
                  <td className="num">{count}</td>
                  <td className="num">{formatScore(passRate)}</td>
                  <td>
                    {task.latest_run_id ? (
                      <a href={href(`/runs/${task.latest_run_id}`)}>
                        <StatusPill status={task.latest_status} size="sm" />
                      </a>
                    ) : (
                      <StatusPill status={null} size="sm" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
