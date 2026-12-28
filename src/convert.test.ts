import { describe, expect, test } from 'bun:test';
import { convertPrice } from './convert';
import type { DetectedPrice, ExchangeRates } from './types';

/** `Intl` separates a currency code from its number with a non-breaking space. */
const plain = (value: string): string => value.replace(/[  ]/g, ' ');

// One USD buys this many units, the shape both endpoints are normalised into.
const RATES: ExchangeRates = {
  USD: 1,
  EUR: 0.9,
  JPY: 160,
  BTC: 1 / 50000,
  DOGE: 5,
  SHIB: 200000,
};

const price = (amount: number, currencyCode: string): DetectedPrice => ({ amount, currencyCode });

describe('crypto is just another column in the rate table', () => {
  test('fiat converts into crypto', () => {
    const [row] = convertPrice(price(45, 'EUR'), RATES, ['BTC']);
    expect(row.currency.code).toBe('BTC');
    expect(row.amount).toBeCloseTo(0.001, 9);
    expect(plain(row.formatted)).toBe('0.001 BTC');
  });

  test('crypto converts into fiat', () => {
    const [row] = convertPrice(price(0.05, 'BTC'), RATES, ['EUR']);
    expect(row.amount).toBeCloseTo(2250, 6);
    expect(row.formatted).toBe('€2,250.00');
  });

  test('a price worth a fraction of a cent still says so', () => {
    // 1 SHIB is five millionths of a dollar. Every mode used to print €0.00.
    const [row] = convertPrice(price(1, 'SHIB'), RATES, ['EUR'], 'smart');
    expect(row.formatted).toBe('€0.0000045');
  });

  test('a range keeps both bounds in the target asset', () => {
    const [row] = convertPrice(
      { amount: 45, currencyCode: 'EUR', amountMax: 90 }, RATES, ['BTC']
    );
    expect(plain(row.formatted)).toBe('0.001 BTC');
    expect(plain(row.formattedMax ?? '')).toBe('0.002 BTC');
  });

  test('a target with no rate is skipped rather than shown empty', () => {
    // Exactly what a revoked permission leaves behind: the code is still in the
    // user's list, the rate is gone.
    expect(convertPrice(price(45, 'EUR'), RATES, ['XMR'])).toEqual([]);
  });

  test('the order asked for is the order returned', () => {
    const rows = convertPrice(price(45, 'EUR'), RATES, ['USD', 'BTC', 'DOGE']);
    expect(rows.map((r) => r.currency.code)).toEqual(['USD', 'BTC', 'DOGE']);
  });
});

describe('the bank fee', () => {
  const fee = { percent: 2.5, base: 'EUR' };
  const amounts = (from: DetectedPrice, to: string[], charged = fee) =>
    convertPrice(from, RATES, to, 'exact', charged).map((c) => [c.currency.code, +c.amount.toFixed(4), c.feeIncluded]);

  test('is added to what the user pays, and to nothing else', () => {
    expect(amounts(price(100, 'USD'), ['EUR', 'JPY'])).toEqual([
      ['EUR', 92.25, true], ['JPY', 16000, undefined],
    ]);
  });

  test('comes off what the user\'s own money buys', () => {
    expect(amounts(price(92.25, 'EUR'), ['USD'])).toEqual([['USD', 100, true]]);
  });

  test('covers both ends of a range', () => {
    const [row] = convertPrice({ ...price(100, 'USD'), amountMax: 200 }, RATES, ['EUR'], 'exact', fee);
    expect([row.formatted, row.formattedMax]).toEqual(['€92.25', '€184.50']);
  });

  test('has nothing to do with crypto', () => {
    expect(amounts(price(1, 'BTC'), ['EUR'])).toEqual([['EUR', 45000, undefined]]);
  });

  test('changes nothing at zero', () => {
    expect(amounts(price(100, 'USD'), ['EUR'], { percent: 0, base: 'EUR' })).toEqual([['EUR', 90, undefined]]);
  });
});
