// ============================================================
// CAREER CHARTS — the arithmetic behind the SVG panels (task 5L)
// ============================================================
//
// Charts are easy to get subtly wrong at the edges: a brand-new account has
// *zero* matches, a single match is a vertical line, and a placement axis runs
// the wrong way (1 is the top). So the maths lives here, pure and tested, and
// `CareerCharts.tsx` only draws what it is given.
//
// Every series is chronological (oldest first, like the history the API
// returns reversed) and every point carries its own value so the chart can
// label the last one.

export interface HistoryPoint {
  /** `#N` placement in that match. */
  placement: number;
  totalTeams: number;
  kills: number;
  damage: number;
  headshots: number;
  accuracy: number;
  won: boolean;
  died: boolean;
  durationSec: number;
  createdAt: string;
}

export interface SeriesPoint {
  /** 0-based index in the series (the x axis). */
  index: number;
  /** The plotted value, normalised to 0..100 (0 = bottom of the axis). */
  value: number;
  /** The raw value, for the tooltip / last-value label. */
  raw: number;
  /** SVG x in a 0..100 box. */
  x: number;
  /** SVG y in a 0..100 box (0 = top). */
  y: number;
}

export interface Series {
  id: "placement" | "kd" | "accuracy";
  label: string;
  /** Unit suffix on the last-value label. */
  unit: string;
  /** Axis bounds, so a flat series is a flat line in the middle, not a crash. */
  min: number;
  max: number;
  points: SeriesPoint[];
  /** Mean of the raw values (0 when the series is empty). */
  average: number;
  /** How many matches the series covers. */
  count: number;
  /** SVG path in a 0..100 × 0..100 space, or `""` when there is nothing to draw. */
  path: string;
}

/** Newest last: the admin endpoint returns newest first, the graph reads forward. */
export function chronological(history: readonly HistoryPoint[]): HistoryPoint[] {
  return [...history].reverse();
}

function buildSeries(
  id: Series["id"],
  label: string,
  unit: string,
  values: readonly number[],
  min: number,
  max: number,
): Series {
  const count = values.length;
  const safeMin = Math.min(min, max);
  const safeMax = Math.max(min, max);
  const span = safeMax - safeMin || 1;
  const points: SeriesPoint[] = values.map((raw, index) => {
    const value = ((raw - safeMin) / span) * 100;
    // One match is a dot in the middle; N matches span the full width.
    const x = count <= 1 ? 50 : (index / (count - 1)) * 100;
    return { index, raw, value, x, y: 100 - value };
  });
  const average = count === 0 ? 0 : values.reduce((a, b) => a + b, 0) / count;
  const path =
    points.length === 0
      ? ""
      : points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
  return { id, label, unit, min: safeMin, max: safeMax, points, average, count, path };
}

/**
 * Placement over time, normalised so 1st is at the top.
 *
 * The raw value plotted is the *placement fraction* (`placement / totalTeams`),
 * because #5 of 60 is a very different match from #5 of 6.
 */
export function placementSeries(history: readonly HistoryPoint[]): Series {
  const ordered = chronological(history);
  const values = ordered.map((h) => {
    const teams = Math.max(1, h.totalTeams);
    return (Math.max(1, Math.min(teams, h.placement)) / teams) * 100;
  });
  // For placement, 0 % (won) is best: invert so a win is the top of the box.
  const inverted = values.map((v) => 100 - v);
  return buildSeries("placement", "PLACEMENT", "%", inverted, 0, 100);
}

/** Kills per match divided by deaths per match, match by match. */
export function kdSeries(history: readonly HistoryPoint[]): Series {
  const ordered = chronological(history);
  let kills = 0;
  let deaths = 0;
  const values = ordered.map((h) => {
    kills += Math.max(0, h.kills);
    // A win is not a death; every other match ends with one.
    if (h.died || !h.won) deaths += 1;
    return deaths === 0 ? kills : kills / deaths;
  });
  const top = Math.max(4, ...values);
  return buildSeries("kd", "K/D", "", values, 0, top);
}

/** Hit rate per match, in percent. */
export function accuracySeries(history: readonly HistoryPoint[]): Series {
  const ordered = chronological(history);
  const values = ordered.map((h) => Math.max(0, Math.min(100, h.accuracy)));
  return buildSeries("accuracy", "ACCURACY", "%", values, 0, 100);
}

export function allSeries(history: readonly HistoryPoint[]): Series[] {
  return [placementSeries(history), kdSeries(history), accuracySeries(history)];
}

/** One-line summary for the panel header. Handles 0..N matches. */
export interface CareerSummary {
  matches: number;
  wins: number;
  kills: number;
  deaths: number;
  kd: number;
  accuracy: number;
  bestPlacement: number | null;
  averagePlacementPct: number | null;
}

export function summarize(history: readonly HistoryPoint[]): CareerSummary {
  const n = history.length;
  let wins = 0;
  let kills = 0;
  let deaths = 0;
  let accuracySum = 0;
  let best: number | null = null;
  let placementSum = 0;
  for (const h of history) {
    if (h.won) wins += 1;
    kills += Math.max(0, h.kills);
    if (h.died || !h.won) deaths += 1;
    accuracySum += Math.max(0, Math.min(100, h.accuracy));
    placementSum += (Math.max(1, h.placement) / Math.max(1, h.totalTeams)) * 100;
    if (best === null || h.placement < best) best = h.placement;
  }
  return {
    matches: n,
    wins,
    kills,
    deaths,
    kd: deaths === 0 ? kills : Math.round((kills / deaths) * 100) / 100,
    accuracy: n === 0 ? 0 : Math.round(accuracySum / n),
    bestPlacement: best,
    averagePlacementPct: n === 0 ? null : Math.round(placementSum / n),
  };
}
