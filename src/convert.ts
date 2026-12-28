import { isCryptoCode } from './crypto';
import { ASSET_BY_CODE } from './currencies';
import { formatCurrencyAmount } from './formatter';
import type { Rounding } from './settings';
import type { ConvertedPrice, DetectedPrice, ExchangeRates } from './types';

function usableRate(rates: ExchangeRates, code: string): number | null {
  const rate = rates[code];
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null;
}

/** What a bank adds when the user pays in a currency that is not `base`. */
export interface BankFee { percent: number; base: string }

/**
 * A price abroad costs the fee on top, and the user's own money buys that much
 * less abroad. Two foreign currencies side by side are a comparison, not a
 * payment, and no bank stands behind a crypto rate.
 */
function feeFactor(from: string, to: string, fee?: BankFee): number {
  if (!fee?.percent || from === to || isCryptoCode(from) || isCryptoCode(to)) return 1;
  const factor = 1 + fee.percent / 100;
  if (to === fee.base) return factor;
  return from === fee.base ? 1 / factor : 1;
}

/**
 * Converts one detected price into every requested currency, keeping the order
 * it was given. The caller puts the user's own currency first, and the tooltip
 * relies on that to know which row to emphasise.
 */
export function convertPrice(
  detected: DetectedPrice,
  rates: ExchangeRates,
  targetCodes: readonly string[],
  rounding: Rounding = 'exact',
  fee?: BankFee
): ConvertedPrice[] {
  const sourceRate = usableRate(rates, detected.currencyCode);
  if (sourceRate === null) return [];

  const out: ConvertedPrice[] = [];
  for (const code of targetCodes) {
    if (code === detected.currencyCode) continue;

    const targetRate = usableRate(rates, code);
    const currency = ASSET_BY_CODE.get(code);
    if (targetRate === null || !currency) continue;

    const charged = feeFactor(detected.currencyCode, code, fee);
    const factor = (targetRate / sourceRate) * charged;
    const amount = detected.amount * factor;

    out.push({
      currency,
      amount,
      formatted: formatCurrencyAmount(amount, code, rounding),
      ...(detected.amountMax === undefined
        ? {}
        : { formattedMax: formatCurrencyAmount(detected.amountMax * factor, code, rounding) }),
      ...(charged === 1 ? {} : { feeIncluded: true }),
    });
  }
  return out;
}
