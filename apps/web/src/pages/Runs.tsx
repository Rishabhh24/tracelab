import { useEffect, useMemo, useRef } from "react";
import { Search, SearchX } from "lucide-react";
import type { Run, Task } from "../api";
import { EmptyState, StatusPill } from "../components/ui";
import { formatScore, humanize, relativeTime } from "../format";
import { href, navigate, queryObject, type Route } from "../router";
import { RunDetailView } from "./RunDetail";

type Sort = "newest" | "score" | "latency" | "cost";

function listParams(route: Route) {
  const { q, status, task, sort } = queryObject(route.query);
  return { q, status, task, sort };
}

export function RunsPage({
  route,
  runs,
  tasks,
  onChanged,
}: {
  route: Route;
  runs: Run[];
  tasks: Task[];
  onChanged: () => Promise<unknown>;
}) {
  const q = route.query.get("q") ?? "";
  const status = route.query.get("status") ?? "all";
  const task = route.query.get("task") ?? "";
  const sort = (route.query.get("sort") ?? "newest") as Sort;
  const selectedId = route.path[1];
  const searchRef = useRef<HTMLInputElement>(null);

  const setParam = (key: string, value: string | undefined) =>
    navigate(`/${route.path.join("/")}`, { ...queryObject(route.query), [key]: value, event: undefined }, { replace: true });

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = runs.filter(
      (r) =>
        (status === "all" || r.status === status) &&
        (!task || r.task_id === task) &&
        (!needle ||
          [r.id, r.task_name, r.task_id, r.model, r.agent_name, ...r.failed_metric_names]
            .join(" ")
            .toLowerCase()
            .includes(needle)),
    );
    if (sort === "score") list = [...list].sort((a, b) => (b.average_score ?? 0) - (a.average_score ?? 0));
    if (sort === "latency") list = [...list].sort((a, b) => b.total_latency_ms - a.total_latency_ms);
    if (sort === "cost") list = [...list].sort((a, b) => b.estimated_cost_usd - a.estimated_cost_usd);
    return list;
  }, [runs, q, status, task, sort]);

  // Select the first visible run when nothing (or a filtered-out run) is selected on wide screens.
  useEffect(() => {
    const wide = window.matchMedia("(min-width: 1000px)").matches;
    if (wide && !selectedId && visible.length) {
      navigate(`/runs/${visible[0].id}`, listParams(route), { replace: true });
    }
  }, [selectedId, visible, route]);

  // j / k step through the visible list.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== "j" && e.key !== "k") return;
      const index = visible.findIndex((r) => r.id === selectedId);
      const next = visible[e.key === "j" ? Math.min(visible.length - 1, index + 1) : Math.max(0, index - 1)];
      if (next) {
        e.preventDefault();
        navigate(`/runs/${next.id}`, listParams(route));
        document.getElementById(`run-row-${next.id}`)?.scrollIntoView({ block: "nearest" });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, selectedId, route]);

  const counts = useMemo(
    () => ({
      all: runs.length,
      passed: runs.filter((r) => r.status === "passed").length,
      failed: runs.filter((r) => r.status === "failed").length,
    }),
    [runs],
  );

  return (
    <div className={`runsLayout ${selectedId ? "hasSelection" : ""}`}>
      <section className="panel runsList" aria-label="Runs">
        <div className="filters">
          <label className="searchBox">
            <Search size={15} aria-hidden />
            <input
              ref={searchRef}
              data-global-search
              type="search"
              placeholder="Search runs, tasks, metrics…"
              value={q}
              onChange={(e) => setParam("q", e.target.value || undefined)}
              aria-label="Search runs"
            />
            <kbd>/</kbd>
          </label>
          <div className="segmented" role="radiogroup" aria-label="Status filter">
            {(["all", "passed", "failed"] as const).map((s) => (
              <button
                key={s}
                role="radio"
                aria-checked={status === s}
                className={status === s ? "active" : ""}
                onClick={() => setParam("status", s === "all" ? undefined : s)}
              >
                {s} <span className="count">{counts[s]}</span>
              </button>
            ))}
          </div>
          <div className="filterRow">
            <select value={task} onChange={(e) => setParam("task", e.target.value || undefined)} aria-label="Filter by task">
              <option value="">All tasks</option>
              {tasks
                .filter((t) => t.run_count > 0)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
            <select value={sort} onChange={(e) => setParam("sort", e.target.value === "newest" ? undefined : e.target.value)} aria-label="Sort runs">
              <option value="newest">Newest first</option>
              <option value="score">Highest score</option>
              <option value="latency">Slowest</option>
              <option value="cost">Most expensive</option>
            </select>
          </div>
        </div>

        <div className="runRows">
          {visible.length === 0 ? (
            <EmptyState icon={<SearchX size={24} />} title="No matching runs">
              <a href={href("/runs")}>Clear filters</a>
            </EmptyState>
          ) : (
            visible.map((run) => (
              <a
                key={run.id}
                id={`run-row-${run.id}`}
                href={href(`/runs/${run.id}`, listParams(route))}
                className={`runRow ${run.id === selectedId ? "active" : ""}`}
                aria-current={run.id === selectedId ? "page" : undefined}
              >
                <div className="runRowTop">
                  <strong className="runTitle">{run.task_name}</strong>
                  <span className="runScore">{formatScore(run.average_score)}</span>
                </div>
                <div className="runRowMeta">
                  <StatusPill status={run.status} size="sm" />
                  <span className="mono">{run.id}</span>
                  <span>· {relativeTime(run.started_at)}</span>
                </div>
                {run.failed_metric_names.length > 0 && (
                  <div className="chipRow">
                    {run.failed_metric_names.slice(0, 3).map((m) => (
                      <span className="chip chip-bad" key={m}>
                        {humanize(m)}
                      </span>
                    ))}
                    {run.failed_metric_names.length > 3 && <span className="chip">+{run.failed_metric_names.length - 3}</span>}
                  </div>
                )}
              </a>
            ))
          )}
        </div>
        <div className="listFooter">
          {visible.length} of {runs.length} runs · <kbd>j</kbd>/<kbd>k</kbd> to move
        </div>
      </section>

      <div className="runDetailCol">
        {selectedId ? (
          <RunDetailView
            key={selectedId}
            runId={selectedId}
            route={route}
            runs={runs}
            onBack={() => navigate("/runs", listParams(route))}
            onDeleted={async () => {
              // Refresh first, or the stale list would reselect the deleted run.
              await onChanged();
              navigate("/runs", listParams(route), { replace: true });
            }}
          />
        ) : (
          <div className="panel">
            <EmptyState title="Select a run">Pick a run on the left to inspect its trace and evals.</EmptyState>
          </div>
        )}
      </div>
    </div>
  );
}
