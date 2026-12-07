import { useCallback, useEffect, useState } from "react";
import { Activity, GitCompare, LayoutDashboard, ListChecks, Moon, PlayCircle, RefreshCw, Sun, WifiOff } from "lucide-react";
import { API_BASE, api } from "./api";
import { RunAgentMenu } from "./components/RunAgent";
import { EmptyState, ErrorNotice, Spinner, useAsync } from "./components/ui";
import { ComparePage } from "./pages/Compare";
import { Overview } from "./pages/Overview";
import { RunsPage } from "./pages/Runs";
import { TasksPage } from "./pages/Tasks";
import { href, navigate, useRoute } from "./router";

type Theme = "light" | "dark";

const PAGES = {
  "": { title: "Overview", subtitle: "Agent eval health across every recorded run.", icon: LayoutDashboard },
  runs: { title: "Runs", subtitle: "Inspect traces, tool calls, and eval results for each run.", icon: PlayCircle },
  compare: { title: "Compare", subtitle: "Diff any two runs: scores, budgets, and tool behavior.", icon: GitCompare },
  tasks: { title: "Tasks", subtitle: "Eval tasks and the criteria each run is scored against.", icon: ListChecks },
} as const;

type PageKey = keyof typeof PAGES;

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme) || "light");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === "dark" ? "light" : "dark";
      localStorage.setItem("tracelab-theme", next);
      return next;
    });
  }, []);
  return [theme, toggle];
}

export function App() {
  const route = useRoute();
  const [theme, toggleTheme] = useTheme();
  const runs = useAsync(() => api.runs(), []);
  const tasks = useAsync(() => api.tasks(), []);

  const reloadAll = useCallback(() => {
    runs.reload();
    tasks.reload();
  }, [runs.reload, tasks.reload]);

  // Pick up runs recorded from the CLI / SDK while the dashboard is open.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") reloadAll();
    }, 15000);
    return () => window.clearInterval(id);
  }, [reloadAll]);

  // "/" focuses the search box on pages that have one.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || (e.target as HTMLElement).closest("input, textarea, select")) return;
      const box = document.querySelector<HTMLInputElement>("[data-global-search]");
      if (box) {
        e.preventDefault();
        box.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pageKey = (route.path[0] ?? "") as PageKey;
  const page = PAGES[pageKey];
  useEffect(() => {
    document.title = page ? `${page.title} · TraceLab` : "TraceLab";
  }, [page]);

  const offline = runs.error && (runs.error as { status?: number }).status === 0;
  const failedCount = runs.data?.filter((r) => r.status === "failed").length ?? 0;
  const onRan = (runId: string) => {
    reloadAll();
    navigate(`/runs/${runId}`);
  };

  function renderPage() {
    if (!page) {
      return (
        <EmptyState title="Page not found">
          <a href={href("/")}>Go to overview</a>
        </EmptyState>
      );
    }
    if (!runs.data || !tasks.data) {
      if (runs.error) return null; // banner explains
      if (tasks.error) return <ErrorNotice error={tasks.error} onRetry={reloadAll} />;
      return (
        <div className="panel">
          <Spinner />
        </div>
      );
    }
    switch (pageKey) {
      case "runs":
        return <RunsPage route={route} runs={runs.data} tasks={tasks.data} onChanged={reloadAll} />;
      case "compare":
        return <ComparePage route={route} runs={runs.data} />;
      case "tasks":
        return <TasksPage route={route} tasks={tasks.data} onRan={onRan} />;
      default:
        return <Overview runs={runs.data} tasks={tasks.data} />;
    }
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href={href("/")}>
          <span className="brandMark" aria-hidden>
            <Activity size={18} />
          </span>
          TraceLab
        </a>
        <nav className="nav" aria-label="Main">
          {(Object.keys(PAGES) as PageKey[]).map((key) => {
            const { title, icon: Icon } = PAGES[key];
            const active = key === pageKey;
            return (
              <a key={key} href={href(`/${key}`)} className={`navItem ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
                <Icon size={17} aria-hidden />
                <span>{title}</span>
                {key === "runs" && failedCount > 0 && (
                  <span className="navBadge" title={`${failedCount} failed runs`}>
                    {failedCount}
                  </span>
                )}
              </a>
            );
          })}
        </nav>
        <div className="sidebarFooter">
          <span className={`apiStatus ${offline ? "down" : runs.data ? "up" : ""}`} title={`API: ${API_BASE}`}>
            <span className="dot" aria-hidden />
            {offline ? "API offline" : runs.data ? "API connected" : "Connecting…"}
          </span>
          <button className="iconBtn" onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} title="Toggle theme">
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <h1>{page?.title ?? "Not found"}</h1>
            {page && <p>{page.subtitle}</p>}
          </div>
          <div className="topbarActions">
            <button className="iconBtn" onClick={reloadAll} aria-label="Refresh data" title="Refresh">
              <RefreshCw size={16} className={runs.loading ? "spin" : ""} />
            </button>
            <RunAgentMenu tasks={tasks.data ?? []} onRan={onRan} onReset={reloadAll} />
          </div>
        </header>

        {runs.error && (
          <div className="notice notice-error offline" role="alert">
            <WifiOff size={18} aria-hidden />
            <div>
              <strong>{offline ? "Can't reach the TraceLab API" : "Failed to load runs"}</strong>
              <p>
                {offline ? (
                  <>
                    Start it from the project root with <code>npm run api</code>, then retry.
                  </>
                ) : (
                  runs.error.message
                )}
              </p>
            </div>
            <button className="btn btn-sm" onClick={reloadAll}>
              Retry
            </button>
          </div>
        )}

        <main className="content">{renderPage()}</main>
      </div>
    </div>
  );
}
