import type { MetricChange } from "../api";
import { signed } from "../format";

const CHANGE_LABEL: Record<MetricChange, string> = {
  regressed: "Regressed",
  fixed: "Fixed",
  unchanged: "Unchanged",
  added: "New",
  removed: "Removed",
};

export function ChangeBadge({ change }: { change: MetricChange }) {
  return <span className={`changeBadge change-${change}`}>{CHANGE_LABEL[change]}</span>;
}

/** Signed change. Arrow shows direction; color shows whether that direction is good. */
export function Delta({
  label,
  value,
  format,
  higherIsBetter = false,
}: {
  label: string;
  value: number;
  format: (v: number) => string;
  higherIsBetter?: boolean;
}) {
  const better = value !== 0 && value > 0 === higherIsBetter;
  const tone = value === 0 ? "" : better ? "tone-good" : "tone-bad";
  return (
    <div className="delta">
      <span className="deltaLabel">{label}</span>
      <span className={`deltaValue ${tone}`}>
        {value > 0 ? "▲ " : value < 0 ? "▼ " : ""}
        {signed(value, format)}
      </span>
      {value !== 0 && <span className={`deltaNote ${tone}`}>{better ? "better" : "worse"}</span>}
    </div>
  );
}
