import { describe, expect, it } from 'vitest';
import { changePercent, dailySales, shareOf, shortAmount } from './sales-summary';

describe('sales summary', () => {
  it('fills days without sales so the chart keeps its calendar', () => {
    const days = dailySales(
      [
        { date: '2026-12-06', sales: '100.00' },
        { date: '2026-12-08', sales: '50.00' },
      ],
      { from: '2026-12-06', to: '2026-12-08' },
    );
    expect(days.map((day) => [day.date, day.sales])).toEqual([
      ['2026-12-06', 100],
      ['2026-12-07', 0],
      ['2026-12-08', 50],
    ]);
    expect(days[0]?.weekday).toBe('Sun');
  });

  it('keeps only returned days when the range is longer than the API limit', () => {
    const days = dailySales([{ date: '2026-03-01', sales: '5' }], {
      from: '2026-01-01',
      to: '2026-12-01',
    });
    expect(days).toHaveLength(1);
  });

  it('hides the change when there is no earlier amount', () => {
    expect(changePercent('100', undefined)).toBeNull();
    expect(changePercent('100', '0.00')).toBeNull();
    expect(changePercent('109', '100')).toBe(9);
    expect(changePercent('50', '100')).toBe(-50);
  });

  it('formats shares and bar labels', () => {
    expect(shareOf(68, 100)).toBe('68%');
    expect(shareOf(1, 1000)).toBe('<1%');
    expect(shareOf(0, 0)).toBe('0%');
    expect(shortAmount(950)).toBe('950');
    expect(shortAmount(18_200)).toBe('18.2k');
    expect(shortAmount(2_000_000)).toBe('2M');
  });
});
