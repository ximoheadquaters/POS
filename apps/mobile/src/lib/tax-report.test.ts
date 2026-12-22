import { describe, expect, it } from 'vitest';
import { taxPeriodRange, taxReportCsv, type TaxReport } from './tax-report';

describe('tax report', () => {
  it('covers whole months and quarters, also across a new year', () => {
    const day = new Date(2027, 1, 10);
    expect(taxPeriodRange('today', day)).toEqual({ from: '2027-02-10', to: '2027-02-10' });
    expect(taxPeriodRange('month', day)).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(taxPeriodRange('last-month', day)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(taxPeriodRange('quarter', day)).toEqual({ from: '2027-01-01', to: '2027-03-31' });
    expect(taxPeriodRange('last-quarter', day)).toEqual({ from: '2026-10-01', to: '2026-12-31' });
  });

  it('does not export names as spreadsheet formulas', () => {
    const report = {
      summary: { invoices: 1 },
      registers: [],
      discounts: [{ name: '=1+1', kind: 'pwd', status: 'completed', completedAt: 'x' }],
      reversals: [],
    } as unknown as TaxReport;
    const info = { business: 'Shop "A"', branch: 'B', from: 'x', to: 'y' };
    const csv = taxReportCsv(report, info, (value) => value);
    expect(csv).toContain('"\'=1+1"');
    expect(csv).toContain('"Shop ""A"""');
  });
});
