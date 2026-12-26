import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, Loader2, Trash2, X, XCircle } from "lucide-react";
import type { RunStatus } from "../api";

/* ------------------------------------------------------------------ data hook */

export type Async<T> = {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  /** Resolves once the refreshed data is in. */
  reload: () => Promise<void>;
};

/** Fetch on mount and whenever deps change. Keeps the previous data while refetching. */
export function useAsync<T>(fn: () => Promise<T>, deps: React.DependencyList): Async<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const pending = useRef<(() => void)[]>([]);

  useEffect(() => {
    let cancelled = false;
    const waiters = pending.current.splice(0);
    setLoading(true);
    fn()
      .then((value) => {
        if (cancelled) return;
        setData(value);
        setError(undefined);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        waiters.splice(0).forEach((done) => done());
      });
    return () => {
      cancelled = true;
      pending.current.unshift(...waiters); // superseded: the next fetch answers them
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(
    () =>
      new Promise<void>((resolve) => {
        pending.current.push(resolve);
        setNonce((n) => n + 1);
      }),
    [],
  );
  return { data, error, loading, reload };
}

/* ---------------------------------------------------------------- primitives */

export function StatusPill({ status, size = "md" }: { status: RunStatus | null; size?: "sm" | "md" }) {
  if (!status) return <span className={`pill pill-${size} pill-none`}>no runs</span>;
  const Icon = status === "passed" ? CheckCircle2 : status === "failed" ? XCircle : Loader2;
  return (
    <span className={`pill pill-${size} pill-${status}`}>
      <Icon size={size === "sm" ? 12 : 14} aria-hidden />
      {status}
    </span>
  );
}

export function StatTile({
  label,
  value,
  detail,
  tone,
  children,
}: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  tone?: "good" | "bad";
  children?: React.ReactNode;
}) {
  return (
    <div className="statTile">
      <div className="statLabel">{label}</div>
      <div className="statValue">{value}</div>
      {detail ? <div className={`statDetail ${tone ? `tone-${tone}` : ""}`}>{detail}</div> : null}
      {children}
    </div>
  );
}

/** Horizontal meter of actual vs budget. Over budget fills red and says so in text. */
export function BudgetMeter({ actual, budget, label }: { actual: number; budget?: number; label: string }) {
  if (budget === undefined || budget === null || budget <= 0) return null;
  const ratio = actual / budget;
  const over = ratio > 1;
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuenow={actual} aria-valuemax={budget}>
      <div className="meterTrack">
        <div className={`meterFill ${over ? "meterOver" : ratio > 0.8 ? "meterWarn" : ""}`} style={{ width: `${Math.min(1, ratio) * 100}%` }} />
      </div>
      <span className={`meterText ${over ? "tone-bad" : ""}`}>
        {Math.round(ratio * 100)}% of budget
      </span>
    </div>
  );
}

export function ScoreBar({ score, passed }: { score: number; passed: boolean }) {
  return (
    <div className="scoreBar" aria-hidden>
      <div className={`scoreBarFill ${passed ? "" : "scoreBarFail"}`} style={{ width: `${Math.max(0, Math.min(1, score)) * 100}%` }} />
    </div>
  );
}

export function PassFail({ passed }: { passed: boolean }) {
  return passed ? (
    <span className="passFail tone-good">
      <CheckCircle2 size={14} aria-hidden /> pass
    </span>
  ) : (
    <span className="passFail tone-bad">
      <XCircle size={14} aria-hidden /> fail
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  children,
}: {
  icon?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="emptyState">
      {icon ? <div className="emptyIcon">{icon}</div> : null}
      <strong>{title}</strong>
      {children ? <div className="emptyBody">{children}</div> : null}
    </div>
  );
}

export function ErrorNotice({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="notice notice-error" role="alert">
      <AlertTriangle size={16} aria-hidden />
      <span>{error.message}</span>
      {onRetry ? (
        <button className="btn btn-sm" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span className="spinner" role="status">
      <Loader2 size={16} className="spin" aria-hidden />
      <span>{label}…</span>
    </span>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="btn btn-ghost btn-sm"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
      aria-label={label}
      title={label}
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? "Copied" : label}
    </button>
  );
}

/** Destructive action that needs a second click within 4 s to confirm. */
export function ConfirmButton({
  onConfirm,
  label,
  confirmLabel = "Click to confirm",
  icon = <Trash2 size={14} aria-hidden />,
  busy,
}: {
  onConfirm: () => void;
  label: string;
  confirmLabel?: string;
  icon?: React.ReactNode;
  busy?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      className={`btn btn-sm ${armed ? "btn-danger" : "btn-ghost"}`}
      disabled={busy}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
          timer.current = window.setTimeout(() => setArmed(false), 4000);
        }
      }}
    >
      {busy ? <Loader2 size={14} className="spin" aria-hidden /> : icon}
      {armed ? confirmLabel : label}
    </button>
  );
}

/* -------------------------------------------------------------------- JSON */

function JsonValue({ value, indent }: { value: unknown; indent: number }): React.ReactElement {
  const pad = "  ".repeat(indent);
  const padInner = "  ".repeat(indent + 1);
  if (value === null) return <span className="j-null">null</span>;
  if (typeof value === "string") return <span className="j-str">{JSON.stringify(value)}</span>;
  if (typeof value === "number") return <span className="j-num">{value}</span>;
  if (typeof value === "boolean") return <span className="j-bool">{String(value)}</span>;
  if (Array.isArray(value)) {
    if (!value.length) return <span>[]</span>;
    return (
      <>
        {"[\n"}
        {value.map((item, i) => (
          <React.Fragment key={i}>
            {padInner}
            <JsonValue value={item} indent={indent + 1} />
            {i < value.length - 1 ? ",\n" : "\n"}
          </React.Fragment>
        ))}
        {pad}]
      </>
    );
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return <span>{"{}"}</span>;
    return (
      <>
        {"{\n"}
        {entries.map(([key, item], i) => (
          <React.Fragment key={key}>
            {padInner}
            <span className="j-key">{JSON.stringify(key)}</span>
            {": "}
            <JsonValue value={item} indent={indent + 1} />
            {i < entries.length - 1 ? ",\n" : "\n"}
          </React.Fragment>
        ))}
        {pad}
        {"}"}
      </>
    );
  }
  return <span>{String(value)}</span>;
}

export function JsonView({ title, value }: { title: string; value: unknown }) {
  const text = JSON.stringify(value, null, 2);
  return (
    <div className="jsonView">
      <div className="jsonHeader">
        <span>{title}</span>
        <CopyButton text={text} label="Copy JSON" />
      </div>
      <pre className="jsonBlock">
        <JsonValue value={value} indent={0} />
      </pre>
    </div>
  );
}

/* ------------------------------------------------------------------ toasts */

type Toast = {
  id: number;
  title: string;
  body?: string;
  tone?: "good" | "bad" | "info";
  action?: { label: string; href: string };
};

const ToastContext = createContext<(toast: Omit<Toast, "id">) => void>(() => {});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const push = useCallback(
    (toast: Omit<Toast, "id">) => {
      const id = nextId.current++;
      setToasts((list) => [...list.slice(-3), { ...toast, id }]);
      window.setTimeout(() => dismiss(id), 6000);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toastStack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone ?? "info"}`}>
            <div className="toastBody">
              <strong>{toast.title}</strong>
              {toast.body ? <span>{toast.body}</span> : null}
            </div>
            {toast.action ? (
              <a className="btn btn-sm" href={toast.action.href} onClick={() => dismiss(toast.id)}>
                {toast.action.label}
              </a>
            ) : null}
            <button className="iconBtn" onClick={() => dismiss(toast.id)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
