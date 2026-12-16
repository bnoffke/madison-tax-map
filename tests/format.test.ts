import { describe, expect, it } from 'vitest';
import { area, compactCurrency, currency, formatDelta, percent, signedPercent } from '../src/ui/format';

describe('format', () => {
  it('formats money and missing values', () => {
    expect(currency(1234.5)).toBe('$1,235');
    expect(currency(-12, 2)).toBe('−$12.00');
    expect(currency(null)).toBe('—');
    expect(currency(NaN)).toBe('—');
  });
  it('compacts', () => {
    expect(compactCurrency(6_500_000)).toBe('$6.5M');
    expect(compactCurrency(77_000_000)).toBe('$77M');
    expect(compactCurrency(835_000)).toBe('$835K');
    expect(compactCurrency(9_999)).toBe('$9,999');
  });
  it('uses one minus sign everywhere', () => {
    expect(formatDelta(100, 40, 'area')).toBe('−60 sq ft');
    expect(formatDelta(1, 3.5, 'currency', 2)).toBe('+$2.50');
    expect(formatDelta(1, 1, 'number', 1)).toBe('0.0');
    expect(signedPercent(-0.034)).toBe('−3.4%');
    expect(signedPercent(0.07)).toBe('+7.0%');
    expect(area(-5)).toBe('−5 sq ft');
    expect(percent(0.129)).toBe('12.9%');
  });
});
