import { useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, Play, RotateCcw } from "lucide-react";
import { api, type AgentMode, type Task } from "../api";
import { href } from "../router";
import { ConfirmButton, useToast } from "./ui";

function useRunAgent(onRan: (runId: string) => void) {
  const toast = useToast();
  const [busy, setBusy] = useState<AgentMode | null>(null);
  async function run(taskId: string, mode: AgentMode) {
    setBusy(mode);
    try {
      const result = await api.runAgent(taskId, mode);
      toast({
        title: `Run ${result.status}`,
        body: `${result.id} · ${mode} mode`,
        tone: result.status === "passed" ? "good" : "bad",
        action: { label: "Open", href: href(`/runs/${result.id}`) },
      });
      onRan(result.id);
    } catch (err) {
      toast({ title: "Agent run failed", body: (err as Error).message, tone: "bad" });
    } finally {
      setBusy(null);
    }
  }
  return { busy, run };
}

/** Compact good/bad buttons, used on task cards. */
export function RunAgentButtons({ taskId, onRan }: { taskId: string; onRan: (runId: string) => void }) {
  const { busy, run } = useRunAgent(onRan);
  return (
    <div className="btnGroup">
      {(["good", "bad"] as const).map((mode) => (
        <button key={mode} className="btn btn-sm" disabled={!!busy} onClick={() => run(taskId, mode)} title={`Run the demo agent in ${mode} mode`}>
          {busy === mode ? <Loader2 size={13} className="spin" aria-hidden /> : <Play size={13} aria-hidden />}
          Run {mode}
        </button>
      ))}
    </div>
  );
}

/** Top-bar menu: pick task + mode, run the demo agent, or reset demo data. */
export function RunAgentMenu({
  tasks,
  onRan,
  onReset,
}: {
  tasks: Task[];
  onRan: (runId: string) => void;
  onReset: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AgentMode>("good");
  const runnable = tasks.filter((t) => t.runnable);
  const [taskId, setTaskId] = useState<string>();
  const [resetting, setResetting] = useState(false);
  const { busy, run } = useRunAgent((id) => {
    setOpen(false);
    onRan(id);
  });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const selectedTask = taskId ?? runnable[0]?.id;

  async function reset() {
    setResetting(true);
    try {
      await api.reseed();
      toast({ title: "Demo data reset", body: "All runs were replaced with the seeded examples.", tone: "info" });
      setOpen(false);
      onReset();
    } catch (err) {
      toast({ title: "Reset failed", body: (err as Error).message, tone: "bad" });
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="menuWrap" ref={ref}>
      <button className="btn btn-primary" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
        <Play size={15} aria-hidden /> Run agent <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="menu" role="dialog" aria-label="Run the demo agent">
          <div className="menuSection">
            <label className="field">
              <span>Task</span>
              <select value={selectedTask} onChange={(e) => setTaskId(e.target.value)} disabled={!runnable.length}>
                {runnable.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="field">
              <span>Mode</span>
              <div className="segmented" role="radiogroup" aria-label="Agent mode">
                {(["good", "bad"] as const).map((m) => (
                  <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
                    {m}
                  </button>
                ))}
              </div>
              <small className="muted">
                {mode === "good"
                  ? "Calls the right tools and cites evidence. Should pass."
                  : "Skips rank_evidence and calls a forbidden tool. Should fail."}
              </small>
            </div>
            <button className="btn btn-primary btn-block" disabled={!!busy || !selectedTask} onClick={() => selectedTask && run(selectedTask, mode)}>
              {busy ? <Loader2 size={15} className="spin" aria-hidden /> : <Play size={15} aria-hidden />}
              {busy ? "Running agent…" : "Start run"}
            </button>
          </div>
          <div className="menuSection menuFooter">
            <span className="muted small">Replace every run with the seeded demo data.</span>
            <ConfirmButton label="Reset demo data" confirmLabel="Confirm reset" icon={<RotateCcw size={14} aria-hidden />} onConfirm={reset} busy={resetting} />
          </div>
        </div>
      )}
    </div>
  );
}
