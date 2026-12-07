import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/* --------------------------------------------------------------- line chart */

export type LinePoint = {
  id: string;
  value: number; // 0..1
  xLabel: string;
  title: string;
  passed: boolean;
};

const M = { top: 14, right: 18, bottom: 28, left: 44 };
const Y_TICKS = [0, 0.25, 0.5, 0.75, 1];

/**
 * Single-series score line on a fixed 0–100% axis. Crosshair snaps to the
 * nearest run; arrow keys move it; click or Enter opens the run.
 */
export function ScoreLineChart({
  points,
  threshold,
  onSelect,
  height = 230,
  label,
}: {
  points: LinePoint[];
  threshold?: number;
  onSelect: (id: string) => void;
  height?: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    if (active !== null && active >= points.length) setActive(null);
  }, [points.length, active]);

  const plotW = Math.max(0, width - M.left - M.right);
  const plotH = height - M.top - M.bottom;
  const x = (i: number) => M.left + (points.length <= 1 ? plotW / 2 : (i / (points.length - 1)) * plotW);
  const y = (v: number) => M.top + (1 - v) * plotH;

  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`).join(" ");
  const area = points.length > 1 ? `${path} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z` : "";

  function nearest(clientX: number, svg: SVGSVGElement) {
    const left = svg.getBoundingClientRect().left;
    const rel = clientX - left;
    let best = 0;
    let bestDist = Infinity;
    points.forEach((_, i) => {
      const d = Math.abs(x(i) - rel);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    return best;
  }

  const activePoint = active !== null ? points[active] : undefined;
  const tooltipLeft = activePoint ? Math.min(Math.max(x(active!) , 90), width - 90) : 0;

  return (
    <div className="chart" ref={ref}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
          tabIndex={0}
          className="chartSvg"
          onPointerMove={(e) => setActive(nearest(e.clientX, e.currentTarget))}
          onPointerLeave={() => setActive(null)}
          onClick={() => activePoint && onSelect(activePoint.id)}
          onKeyDown={(e) => {
            if (!points.length) return;
            if (e.key === "ArrowRight") setActive((a) => Math.min(points.length - 1, (a ?? -1) + 1));
            else if (e.key === "ArrowLeft") setActive((a) => Math.max(0, (a ?? points.length) - 1));
            else if (e.key === "Enter" && activePoint) onSelect(activePoint.id);
            else if (e.key === "Escape") setActive(null);
            else return;
            e.preventDefault();
          }}
          onBlur={() => setActive(null)}
          style={{ cursor: activePoint ? "pointer" : "default" }}
        >
          {Y_TICKS.map((t) => (
            <g key={t}>
              <line className="gridline" x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
              <text className="axisText" x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {Math.round(t * 100)}%
              </text>
            </g>
          ))}
          <line className="baseline" x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} />

          {threshold !== undefined && (
            <g>
              <line className="refLine" x1={M.left} x2={width - M.right} y1={y(threshold)} y2={y(threshold)} />
            </g>
          )}

          {area && <path d={area} className="seriesArea" />}
          {points.length > 1 && <path d={path} className="seriesLine" />}

          {activePoint && (
            <line className="crosshair" x1={x(active!)} x2={x(active!)} y1={M.top} y2={y(0)} />
          )}

          {points.map((p, i) => (
            <circle
              key={p.id}
              cx={x(i)}
              cy={y(p.value)}
              r={i === active ? 6 : 4}
              className="seriesDot"
            />
          ))}

          {/* Drawn after the series so its halo masks the line where they cross. */}
          {threshold !== undefined && (
            <text className="refText" x={width - M.right} y={y(threshold) - 6} textAnchor="end">
              Gate {Math.round(threshold * 100)}%
            </text>
          )}

          {points.length > 0 && (
            <>
              <text className="axisText" x={x(0)} y={height - 8} textAnchor={points.length > 1 ? "start" : "middle"}>
                {points[0].xLabel}
              </text>
              {points.length > 1 && (
                <text className="axisText" x={x(points.length - 1)} y={height - 8} textAnchor="end">
                  {points[points.length - 1].xLabel}
                </text>
              )}
            </>
          )}
        </svg>
      )}
      {activePoint && (
        <div className="chartTooltip" style={{ left: tooltipLeft, top: 0 }}>
          <div className="ttValue">
            <span className="ttKey" aria-hidden />
            {Math.round(activePoint.value * 100)}%
          </div>
          <div className="ttTitle">{activePoint.title}</div>
          <div className={`ttMeta ${activePoint.passed ? "tone-good" : "tone-bad"}`}>
            {activePoint.passed ? <CheckCircle2 size={12} aria-hidden /> : <XCircle size={12} aria-hidden />}
            {activePoint.passed ? "passed" : "failed"} · {activePoint.xLabel}
          </div>
          <div className="ttHint">Click to open run</div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- bar list */

export type BarItem = { key: string; label: string; value: number; tooltip: string };

/** Horizontal single-series bars, value at the tip, tooltip on hover/focus. */
export function BarList({ items, max, onSelect }: { items: BarItem[]; max?: number; onSelect?: (key: string) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="barList" role="list">
      {items.map((item) => {
        const Tag = onSelect ? "button" : "div";
        return (
          <Tag
            key={item.key}
            role="listitem"
            className={`barRow ${hover === item.key ? "barRowHover" : ""}`}
            tabIndex={onSelect ? undefined : 0}
            onPointerEnter={() => setHover(item.key)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(item.key)}
            onBlur={() => setHover(null)}
            onClick={onSelect ? () => onSelect(item.key) : undefined}
            aria-label={item.tooltip}
          >
            <span className="barLabel">{item.label}</span>
            <span className="barTrack">
              <span className="barFill" style={{ width: `${(item.value / top) * 100}%` }} />
              <span className="barValue">{item.value}</span>
            </span>
            {hover === item.key && <span className="barTooltip">{item.tooltip}</span>}
          </Tag>
        );
      })}
    </div>
  );
}
