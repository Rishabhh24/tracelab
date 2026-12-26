import { useCallback, useEffect, useRef, useState } from "react";
import { FlaskConical, GitCompare, LayoutDashboard, ListChecks, PlayCircle, RefreshCw, WifiOff } from "lucide-react";
import { API_BASE, IS_DEMO, api } from "./api";
import { Brand, ThemeButton, type ThemeControl } from "./components/chrome";
import { RunAgentMenu } from "./components/RunAgent";
import { EmptyState, ErrorNotice, Spinner, useAsync } from "./components/ui";
import { ComparePage } from "./pages/Compare";
import { Overview } from "./pages/Overview";
import { RunsPage } from "./pages/Runs";
import { TasksPage } from "./pages/Tasks";
import { TryPage } from "./pages/Try";
import { href, navigate, useRoute, type Route } from "./router";

type Theme = ThemeControl["theme"];

const PAGES = {
  overview: { title: "Overview", subtitle: "Agent eval health across every recorded run.", icon: LayoutDashboard },
  runs: { title: "Runs", subtitle: "Inspect traces, tool calls, and eval results for each run.", icon: PlayCircle },
  compare: { title: "Compare", subtitle: "Diff any two runs: scores, budgets, and tool behavior.", icon: GitCompare },
  tasks: { title: "Tasks", subtitle: "Eval tasks and the criteria each run is scored against.", icon: ListChecks },
} as const;

type PageKey = keyof typeof PAGES;

function useTheme(): ThemeControl {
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
  return { theme, toggle };
}

export function App() {
  const route = useRoute();
  const theme = useTheme();

  // Hash navigation keeps the previous scroll position; start each page at the top.
  const path = route.path.join("/");
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    window.scrollTo(0, 0);
    // A smooth scroll still in progress lands one more step after that, so reset again on the next frame.
    const frame = requestAnimationFrame(() => window.scrollTo(0, 0));
    return () => cancelAnimationFrame(frame);
  }, [path]);

  return route.path.length ? <Dashboard route={route} theme={theme} /> : <TryPage theme={theme} />;
}

function Dashboard({ route, theme }: { route: Route; theme: ThemeControl }) {
  const runs = useAsync(() => api.runs(), []);
  const tasks = useAsync(() => api.tasks(), []);

  const reloadAll = useCallback(() => Promise.all([runs.reload(), tasks.reload()]), [runs.reload, tasks.reload]);

  // Pick up runs recorded from the CLI / SDK while the dashboard is open.
  useEffect(() => {
    if (IS_DEMO) return; // nothing else can write to the in-browser backend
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

  const pageKey = route.path[0] as PageKey;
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

  const onReset = async () => {
    await reloadAll();
    navigate(`/${pageKey}`, undefined, { replace: true }); // the open run may no longer exist
  };

  function renderPage() {
    if (!page) {
      return (
        <EmptyState title="Page not found">
          <a href={href("/overview")}>Go to overview</a>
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
        <Brand />
        <nav className="nav" aria-label="Main">
          <a className="navItem" href={href("/")}>
            <FlaskConical size={17} aria-hidden />
            <span>Try it</span>
          </a>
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
          {IS_DEMO ? (
            <span className="apiStatus up" title="Runs you record are saved only on this device">
              <span className="dot" aria-hidden />
              Running in browser
            </span>
          ) : (
            <span className={`apiStatus ${offline ? "down" : runs.data ? "up" : ""}`} title={`API: ${API_BASE}`}>
              <span className="dot" aria-hidden />
              {offline ? "API offline" : runs.data ? "API connected" : "Connecting…"}
            </span>
          )}
          <ThemeButton {...theme} />
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <h1>{page?.title ?? "Not found"}</h1>
            {page && (
              <p>
                {IS_DEMO && pageKey === "overview"
                  ? "Comes with hand-written sample runs. The ones you record are added here."
                  : page.subtitle}
              </p>
            )}
          </div>
          <div className="topbarActions">
            <button className="iconBtn" onClick={reloadAll} aria-label="Refresh data" title="Refresh">
              <RefreshCw size={16} className={runs.loading ? "spin" : ""} />
            </button>
            <RunAgentMenu tasks={tasks.data ?? []} onRan={onRan} onReset={onReset} />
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
