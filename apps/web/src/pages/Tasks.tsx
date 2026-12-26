import { useMemo } from "react";
import { Ban, CircleDollarSign, Clock3, ListOrdered, Quote, Search, SearchX, Wrench } from "lucide-react";
import type { Task } from "../api";
import { EmptyState, StatusPill } from "../components/ui";
import { formatCost, formatMs } from "../format";
import { href, navigate, type Route } from "../router";
import { RunAgentButtons } from "../components/RunAgent";

export function TasksPage({ route, tasks, onRan }: { route: Route; tasks: Task[]; onRan: (runId: string) => void }) {
  const q = route.query.get("q") ?? "";
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    // Tasks you can run come first.
    const ordered = [...tasks].sort((a, b) => Number(b.runnable) - Number(a.runnable));
    if (!needle) return ordered;
    return ordered.filter((t) =>
      [t.id, t.name, t.input, t.expected_behavior, ...(t.eval_config.required_tools ?? [])].join(" ").toLowerCase().includes(needle),
    );
  }, [tasks, q]);

  return (
    <div className="stack">
      <div className="filters filters-inline">
        <label className="searchBox">
          <Search size={15} aria-hidden />
          <input
            data-global-search
            type="search"
            placeholder="Search tasks, tools…"
            value={q}
            onChange={(e) => navigate("/tasks", { q: e.target.value || undefined }, { replace: true })}
            aria-label="Search tasks"
          />
          <kbd>/</kbd>
        </label>
        <span className="muted small">
          {visible.length} of {tasks.length} tasks · defined in <code>examples/research-agent/tasks.yaml</code>
        </span>
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={<SearchX size={24} />} title="No matching tasks">
          <a href={href("/tasks")}>Clear search</a>
        </EmptyState>
      ) : (
        <div className="taskGrid">
          {visible.map((task) => {
            const cfg = task.eval_config;
            return (
              <article className="panel taskCard" key={task.id}>
                <header className="taskCardHead">
                  <div>
                    <div className="eyebrow mono">{task.id}</div>
                    <h3>{task.name}</h3>
                  </div>
                  <StatusPill status={task.latest_status} size="sm" />
                </header>
                <p className="taskInput">{task.input}</p>
                <p className="muted small">{task.expected_behavior}</p>
                <div className="chipRow">
                  {cfg.required_tools?.map((tool) => (
                    <span className="chip mono" key={tool} title="Required tool">
                      <Wrench size={11} aria-hidden /> {tool}
                    </span>
                  ))}
                  {cfg.forbidden_tools?.map((tool) => (
                    <span className="chip mono chip-bad" key={tool} title="Forbidden tool">
                      <Ban size={11} aria-hidden /> {tool}
                    </span>
                  ))}
                  {cfg.enforce_tool_order && (
                    <span className="chip">
                      <ListOrdered size={11} aria-hidden /> ordered
                    </span>
                  )}
                  {cfg.max_latency_ms != null && (
                    <span className="chip" title="Latency budget">
                      <Clock3 size={11} aria-hidden /> ≤ {formatMs(cfg.max_latency_ms)}
                    </span>
                  )}
                  {cfg.max_cost_usd != null && (
                    <span className="chip" title="Cost budget">
                      <CircleDollarSign size={11} aria-hidden /> ≤ {formatCost(cfg.max_cost_usd)}
                    </span>
                  )}
                  {!!cfg.required_citations && (
                    <span className="chip" title="Required citations">
                      <Quote size={11} aria-hidden /> {cfg.required_citations} citation{cfg.required_citations === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
                <footer className="taskCardFoot">
                  {task.run_count ? (
                    <a className="btn btn-ghost btn-sm" href={href("/runs", { task: task.id })}>
                      {task.run_count} run{task.run_count === 1 ? "" : "s"}
                    </a>
                  ) : (
                    <span className="muted small">No runs yet</span>
                  )}
                  <span className="spacer" />
                  {task.runnable ? (
                    <RunAgentButtons taskId={task.id} onRan={onRan} />
                  ) : (
                    <span className="muted small" title="The bundled demo agent only implements resume-fit-001">
                      Not runnable by demo agent
                    </span>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
