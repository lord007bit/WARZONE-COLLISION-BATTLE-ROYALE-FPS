"use client";

// ============================================================
// CAREER CHARTS — three lifetime SVG trends (task 5L)
// ============================================================
//
// SVG, not canvas: no second WebGL context, no resize listener, and the whole
// chart is inspectable in the DOM. The arithmetic lives in
// `src/lib/career-charts.ts` (pure and tested); this file draws it.
//
// The empty state is deliberate: a player with no matches sees an axis and a
// sentence, never a broken path or a divide-by-zero.

import { useMemo } from "react";
import { allSeries, summarize, type HistoryPoint, type Series } from "@/lib/career-charts";

interface Props {
  history: readonly HistoryPoint[];
}

const RARITY_COLOUR: Record<Series["id"], string> = {
  placement: "var(--hazard)",
  kd: "var(--good)",
  accuracy: "var(--info)",
};

function lastLabel(series: Series): string {
  const last = series.points.at(-1);
  if (!last) return "—";
  if (series.id === "placement") return `${Math.round(last.value)}%`;
  return `${last.raw.toFixed(series.id === "kd" ? 2 : 0)}${series.unit}`;
}

function Chart({ series }: { series: Series }) {
  const colour = RARITY_COLOUR[series.id];
  const last = series.points.at(-1);
  return (
    <div className="rounded border border-white/10 bg-black/25 p-2.5">
      <div className="flex items-baseline justify-between mb-1">
        <div className="text-[10px] tracking-[0.28em] text-white/45 font-semibold">{series.label}</div>
        <div className="flex items-baseline gap-2">
          <span className="text-[10px] text-white/35">
            AVG {series.id === "placement" ? `${Math.round(series.average)}%` : series.average.toFixed(series.id === "kd" ? 2 : 0)}
          </span>
          <span className="font-display text-lg leading-none" style={{ color: colour }}>
            {lastLabel(series)}
          </span>
        </div>
      </div>
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="w-full h-20"
        role="img"
        aria-label={`${series.label} over the last ${series.count} matches`}
      >
        {/* gridlines */}
        {[25, 50, 75].map((y) => (
          <line key={y} x1={0} y1={y} x2={100} y2={y} stroke="rgba(255,255,255,0.07)" strokeWidth={0.5} />
        ))}
        {series.path !== "" && (
          <path d={series.path} fill="none" stroke={colour} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
        )}
        {series.points.map((p) => (
          <circle key={p.index} cx={p.x} cy={p.y} r={series.count === 1 ? 1.8 : 1.1} fill={colour} />
        ))}
        {last && <circle cx={last.x} cy={last.y} r={2.1} fill={colour} stroke="black" strokeWidth={0.6} />}
      </svg>
      <div className="flex justify-between text-[9px] text-white/25 mt-0.5">
        <span>OLDEST</span>
        <span>{series.count === 0 ? "NO MATCHES" : `LAST ${series.count}`}</span>
        <span>NEWEST</span>
      </div>
    </div>
  );
}

export default function CareerCharts({ history }: Props) {
  const series = useMemo(() => allSeries(history), [history]);
  const summary = useMemo(() => summarize(history), [history]);

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-4 gap-2">
        {[
          { label: "MATCHES", value: String(summary.matches) },
          { label: "K/D", value: summary.kd.toFixed(2) },
          { label: "ACCURACY", value: `${summary.accuracy}%` },
          { label: "BEST", value: summary.bestPlacement === null ? "—" : `#${summary.bestPlacement}` },
        ].map((cell) => (
          <div key={cell.label} className="rounded border border-white/10 bg-black/20 px-2 py-1.5">
            <div className="text-[9px] tracking-[0.25em] text-white/35">{cell.label}</div>
            <div className="font-display text-xl text-white/90 leading-tight">{cell.value}</div>
          </div>
        ))}
      </div>
      {summary.matches === 0 ? (
        <div className="rounded border border-white/10 bg-black/20 p-4 text-xs text-white/45">
          No matches yet. Deploy once and these three lines start drawing themselves — placement, K/D and
          accuracy, oldest on the left.
        </div>
      ) : (
        series.map((s) => <Chart key={s.id} series={s} />)
      )}
    </div>
  );
}
