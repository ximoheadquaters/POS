import { describe, expect, it } from 'vitest';
import { greeting, hourlyBars, lastWeekRange, wholePesos } from './today-summary';

describe('today summary', () => {
  it('greets by time of day', () => {
    expect([0, 11, 12, 17, 18].map(greeting)).toEqual([
      'Good morning',
      'Good morning',
      'Good afternoon',
      'Good afternoon',
      'Good evening',
    ]);
  });

  it('rounds headline amounts to pesos', () => {
    expect(wholePesos('18420.49')).toBe('₱18,420');
    expect(wholePesos('0.00')).toBe('₱0');
  });

  it('compares with last week only up to the same time', () => {
    const now = new Date(2026, 11, 11, 13, 30);
    const range = lastWeekRange(now);
    expect(new Date(range.from)).toEqual(new Date(2026, 11, 4, 0, 0));
    expect(new Date(range.to)).toEqual(new Date(2026, 11, 4, 13, 30));
  });

  it('draws the trading day and stretches for early or late sales', () => {
    const bars = hourlyBars(
      [
        { hour: 9, total: '50.00' },
        { hour: 20, total: '100.00' },
      ],
      20,
    );
    expect(bars[0]).toMatchObject({ hour: 8, label: '8 AM', total: 0, future: false });
    expect(bars[1]?.height).toBe(28);
    expect(bars.at(-1)).toMatchObject({ hour: 20, label: '8 PM', height: 56 });
    expect(hourlyBars([], 10)).toEqual([]);
  });
});
