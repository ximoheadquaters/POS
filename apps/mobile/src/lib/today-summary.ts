import { formatMoney } from './format';

export function greeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  return hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** Rounded pesos for headline numbers. */
export function wholePesos(value: string | number): string {
  return formatMoney(Math.round(Number(value) || 0)).replace(/\.00$/, '');
}

/** The same weekday last week, from midnight until this time of day. */
export function lastWeekRange(now: Date): { from: string; to: string } {
  const to = new Date(now);
  to.setDate(to.getDate() - 7);
  const from = new Date(to);
  from.setHours(0, 0, 0, 0);
  return { from: from.toISOString(), to: to.toISOString() };
}

function hourLabel(hour: number): string {
  return `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`;
}

export interface HourBar {
  hour: number;
  label: string;
  total: number;
  height: number;
  future: boolean;
}

/** One bar per hour of the trading day (8 AM to 5 PM, longer when there were sales outside it). */
export function hourlyBars(
  rows: Array<{ hour: number; total: string }>,
  currentHour: number,
  maxHeight = 56,
): HourBar[] {
  const totals = new Map(rows.map((row) => [row.hour, Number(row.total) || 0]));
  const highest = Math.max(0, ...totals.values());
  if (!highest) return [];
  const first = Math.min(8, ...totals.keys());
  const last = Math.max(17, ...totals.keys());
  return Array.from({ length: last - first + 1 }, (_, index) => {
    const hour = first + index;
    const total = totals.get(hour) ?? 0;
    return {
      hour,
      label: hourLabel(hour),
      total,
      height: total ? Math.max(8, Math.round((total / highest) * maxHeight)) : 4,
      future: hour > currentHour,
    };
  });
}
