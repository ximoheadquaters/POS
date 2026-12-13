export interface DailySales {
  date: string;
  weekday: string;
  label: string;
  sales: number;
}

const DAY_MS = 86_400_000;

/** Percent change against the earlier period, or null when there is nothing to compare with. */
export function changePercent(current: string, previous?: string): number | null {
  if (previous === undefined) return null;
  const now = Number(current);
  const before = Number(previous);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before <= 0) return null;
  return Math.round(((now - before) / before) * 100);
}

/** Share as a whole percent. Small but real amounts read "<1%" instead of "0%". */
export function shareOf(value: number, total: number): string {
  if (!(total > 0)) return '0%';
  const percent = (value / total) * 100;
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`;
}

/** Compact bar label: 950, 18.2k, 1.4M. */
export function shortAmount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(value));
}

/**
 * One entry per calendar day so closed days show as gaps. The API returns at most
 * 31 days, so longer ranges keep only the days it sent.
 */
export function dailySales(
  trend: Array<{ date: string; sales: string }>,
  range: { from: string; to: string },
): DailySales[] {
  const byDate = new Map(trend.map((row) => [row.date.slice(0, 10), Number(row.sales) || 0]));
  const start = Date.parse(`${range.from}T00:00:00Z`);
  const end = Date.parse(`${range.to}T00:00:00Z`);
  const count = Math.round((end - start) / DAY_MS) + 1;
  const dates =
    count >= 1 && count <= 31
      ? Array.from({ length: count }, (_, index) =>
          new Date(start + index * DAY_MS).toISOString().slice(0, 10),
        )
      : [...byDate.keys()].sort();
  return dates.map((date) => {
    const day = new Date(`${date}T00:00:00Z`);
    return {
      date,
      weekday: day.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
      label: day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      sales: byDate.get(date) ?? 0,
    };
  });
}
