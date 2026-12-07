export function formatScore(value: number | null | undefined): string {
  return value === null || value === undefined ? "—" : `${Math.round(value * 100)}%`;
}

export function formatMs(ms: number): string {
  if (Math.abs(ms) < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatCost(usd: number): string {
  const abs = Math.abs(usd);
  return `${usd < 0 ? "-" : ""}$${abs.toFixed(abs !== 0 && abs < 0.01 ? 4 : 3)}`;
}

export function formatCount(n: number): string {
  if (Math.abs(n) >= 10_000) return `${(n / 1000).toFixed(1)}K`;
  return n.toLocaleString();
}

export function signed(value: number, fmt: (v: number) => string): string {
  if (value === 0) return fmt(0);
  return value > 0 ? `+${fmt(value)}` : `-${fmt(Math.abs(value))}`;
}

/** Accepts ISO strings and the legacy "YYYY-MM-DD HH:MM:SS" (UTC) format. */
export function parseTime(value: string): Date {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  return new Date(normalized);
}

export function relativeTime(value: string, now = Date.now()): string {
  const then = parseTime(value).getTime();
  if (Number.isNaN(then)) return value;
  const seconds = Math.round((now - then) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["day", 86_400],
    ["hour", 3600],
    ["minute", 60],
  ];
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return rtf.format(-Math.round(seconds / size), unit);
  }
  return "just now";
}

export function absoluteTime(value: string): string {
  const date = parseTime(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function humanize(metric: string): string {
  const text = metric.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
