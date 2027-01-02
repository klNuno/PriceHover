import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  detectAllFromText, detectPriceFromText, normalizeAmount, setCryptoDetection, writtenCurrencyCounts,
} from './detector';
import { makeTokenResolver } from './locale';

/** Compact helper: the first price found in `text`, or null. */
function detect(text: string) {
  const price = detectPriceFromText(text);
  return price ? { amount: price.amount, code: price.currencyCode } : null;
}

describe('detects real prices', () => {
  const cases: [string, number, string][] = [
    ['$19.99', 19.99, 'USD'],
    ['€12,50', 12.5, 'EUR'],
    ['£1,234.56', 1234.56, 'GBP'],
    ['¥1980', 1980, 'JPY'],
    ['14,036円(税込)', 14036, 'JPY'],
    ['500円', 500, 'JPY'],
    ['1,200 円', 1200, 'JPY'],
    ['28,133Yen (tax included)', 28133, 'JPY'],
    ['14,036 yen (tax included)', 14036, 'JPY'],
    ['500YEN', 500, 'JPY'],
    ['1.234,56 €', 1234.56, 'EUR'],
    ['1 234,56 €', 1234.56, 'EUR'],
    ['199 kr', 199, 'SEK'],
    ['R$ 49,90', 49.9, 'BRL'],
    ['RM 5', 5, 'MYR'],
    ['Rp 746000', 746000, 'IDR'],
    ['₫ 1.500.000', 1500000, 'VND'],
    ['USD 42', 42, 'USD'],
    ['42 USD', 42, 'USD'],
    ['CA$ 30', 30, 'CAD'],
    ['S/. 120', 120, 'PEN'],
    ['R199', 199, 'ZAR'],
    ['zł 89,99', 89.99, 'PLN'],
    ['249 Kč', 249, 'CZK'],
    ['3 990 Ft', 3990, 'HUF'],
    ['Fr. 89.90', 89.9, 'CHF'],
    ['199 kr.', 199, 'SEK'],
    // Indian lakh grouping: two-digit groups above the first thousand.
    ['₹1,49,900', 149900, 'INR'],
    ['₹12,34,567.89', 1234567.89, 'INR'],
    // KWD has three decimals, so a trailing group of three is not thousands.
    ['KD 12.500', 12.5, 'KWD'],
    // The comma is still a thousands separator there: Kuwait writes 1,250.500.
    ['KD 1,250', 1250, 'KWD'],
    ['KWD 1,250.500', 1250.5, 'KWD'],
    // A qualifier one space from its sign used to fall back to a bare $.
    ['CA $30', 30, 'CAD'],
    ['C$30', 30, 'CAD'],
    ['AU$ 19.99', 19.99, 'AUD'],
    // U+2007 figure space groups an amount as surely as U+00A0 does.
    ['1 234,56 €', 1234.56, 'EUR'],
    // A single fraction digit only ever meant a version behind an ISO code.
    ['USD 12.5', 12.5, 'USD'],
    ['12.5 USD', 12.5, 'USD'],
    // Sub-unit prices: the trailing group of three is decimals, not thousands.
    ['$0.001', 0.001, 'USD'],
    ['€0,001', 0.001, 'EUR'],
    // How the Gulf storefronts and Steam actually print these: the letters go
    // behind the amount. Accepted only on a price-shaped one, which is what
    // keeps "error code 500 KD" and "Model X 200 SR" out just below.
    ['44.99 SR', 44.99, 'SAR'],
    ['3.99 KD', 3.99, 'KWD'],
    ['47.49 QR', 47.49, 'QAR'],
    ['49.50 RM', 49.5, 'MYR'],
    ['1,250 SR', 1250, 'SAR'],
    // Same bar for an R that let go of its digits: `R199` needs no help,
    // `R 199.50` does.
    ['R 199.50', 199.5, 'ZAR'],
    ['R 1 299,00', 1299, 'ZAR'],
  ];

  for (const [text, amount, code] of cases) {
    test(text, () => expect(detect(text)).toEqual({ amount, code }));
  }
});

describe('rejects prose that looks like a price', () => {
  const cases = [
    'Chapter r 10',          // bare lowercase r is not ZAR
    'see section R 5',       // a detached R needs an amount shaped like money
    'room R 12',
    'revision R 1.2',        // one fraction digit is a version, not 1.20 rand
    'Version 5 RM',          // behind the amount, these need a price shape too
    'error code 500 KD',
    'Model X 200 SR',
    'gate 12 QR',
    'try 100 times',         // lowercase ISO codes are not currencies
    'requires php 8.2',
    'Requires PHP 8.2',      // one fraction digit after a word token
    'Q4 2024 revenue',
    'RAM 16 GB',
    'covid 19',
    'weight 250 g',
    '半径500円形',          // 円 in a Japanese word is not a yen suffix
    '円500',                // yen character is a suffix, not a prefix
    '500Yenisei',           // a word containing Yen is not a currency suffix
    'EURO 20',               // trailing letter breaks the token
    '€1234.5678',            // rather nothing than a truncated €1234.56
    '$0',                    // zero is not a price
    'Requires PHP 8',        // a version, not eight pesos
    'upgrade to PHP 5',
    'TRY 100 TIMES',         // an all-caps heading defeats case sensitivity alone
    'CRC32 checksum',        // an ISO code glued to digits is never a price
    'COP21 in Paris',
    'R2-D2 is a droid',      // one digit behind a one-character token
    'Model S/ 3',
    '-$5.00 discount',       // a negative line converts to the opposite claim
    '$99999999999999999999', // an id, not twenty digits of money
  ];

  for (const text of cases) {
    test(text, () => expect(detect(text)).toBeNull());
  }
});

describe('does not salvage a partial amount', () => {
  test('1.2345 USD yields nothing', () => {
    expect(detect('1.2345 USD')).toBeNull();
  });

  test('a price inside a longer number is ignored', () => {
    expect(detect('order 12345678')).toBeNull();
  });
});

describe('finds every price in a run of text', () => {
  test('two prices', () => {
    const found = detectAllFromText('Was $49.99, now $29.99');
    expect(found.map((p) => p.amount)).toEqual([49.99, 29.99]);
  });

  test('mixed currencies keep their own code', () => {
    const found = detectAllFromText('€10 / $12 / £9');
    expect(found.map((p) => p.currencyCode)).toEqual(['EUR', 'USD', 'GBP']);
  });

  test('offsets point back at the matched text', () => {
    const text = 'total: $19.99 incl. tax';
    const [price] = detectAllFromText(text);
    expect(text.slice(price.matchStart, price.matchEnd)).toBe(price.matchedText ?? '');
  });

  test('a price never spans a line break', () => {
    expect(detectAllFromText('$\n19.99')).toEqual([]);
  });
});

describe('price ranges', () => {
  const range = (text: string) => {
    const [price] = detectAllFromText(text);
    return price ? [price.amount, price.amountMax, price.currencyCode, text.slice(price.matchStart, price.matchEnd)] : null;
  };

  test('two full matches joined by a dash', () => {
    expect(range('€10 – €20')).toEqual([10, 20, 'EUR', '€10 – €20']);
  });

  test('a bare upper bound after a prefixed price', () => {
    expect(range('€10-20')).toEqual([10, 20, 'EUR', '€10-20']);
  });

  test('a bare lower bound before a suffixed price', () => {
    expect(range('10-20 kr')).toEqual([10, 20, 'SEK', '10-20 kr']);
  });

  test('a percentage is not an upper bound', () => {
    // "€10-20% off" is one price and a discount, not a range.
    expect(range('€10-20% off')).toEqual([10, undefined, 'EUR', '€10']);
  });

  test('a space before the percent sign does not make it one either', () => {
    expect(range('€10-20 % off')).toEqual([10, undefined, 'EUR', '€10']);
  });

  test('a merged range does not leave its upper bound behind as a price', () => {
    // "€10-20 USD" used to yield the range and then 20 USD, two hitboxes over
    // the same digits.
    expect(detectAllFromText('€10-20 USD').length).toBe(1);
  });

  test('a descending pair stays two prices', () => {
    expect(detectAllFromText('$5–$3').map((p) => p.amount)).toEqual([5, 3]);
  });

  test('prices separated by words stay separate', () => {
    expect(detectAllFromText('between $1,000 and $2,000').map((p) => p.amountMax)).toEqual([
      undefined,
      undefined,
    ]);
  });

  test('a bare year range is not a price', () => {
    expect(detectAllFromText('2020–2024 report')).toEqual([]);
  });
});

describe('page context resolves ambiguous tokens', () => {
  test('$ on a .ca domain is Canadian', () => {
    const [price] = detectAllFromText('$49.99', makeTokenResolver('amazon.ca', 'en')!);
    expect([price.currencyCode, price.inferred]).toEqual(['CAD', true]);
  });

  test('kr on a .no domain is Norwegian', () => {
    const [price] = detectAllFromText('1 099 kr', makeTokenResolver('komplett.no', 'nb')!);
    expect(price.currencyCode).toBe('NOK');
  });

  test('¥ on a .cn domain is yuan', () => {
    const [price] = detectAllFromText('¥ 3980', makeTokenResolver('jd.cn', 'zh')!);
    expect(price.currencyCode).toBe('CNY');
  });

  test('an explicit token is never overridden', () => {
    const [price] = detectAllFromText('US$ 20', makeTokenResolver('amazon.ca', 'en')!);
    expect([price.currencyCode, price.inferred]).toEqual(['USD', undefined]);
  });

  test('a lang region resolves when the domain is generic', () => {
    const [price] = detectAllFromText('$49.99', makeTokenResolver('shop.example.com', 'en-AU')!);
    expect(price.currencyCode).toBe('AUD');
  });

  test('no resolver leaves the historical default', () => {
    expect(detectAllFromText('$49.99')[0].currencyCode).toBe('USD');
  });

  test('a lock is not reported as a guess', () => {
    const resolve = makeTokenResolver('amazon.com', 'en', { locked: 'CAD' })!;
    const [price] = detectAllFromText('$49.99', resolve);
    expect([price.currencyCode, price.inferred]).toEqual(['CAD', undefined]);
  });

  test('a lock on one family leaves the others to the site', () => {
    const resolve = makeTokenResolver('komplett.no', 'nb', { locked: 'CAD' })!;
    const [kr] = detectAllFromText('1 099 kr', resolve);
    expect([kr.currencyCode, kr.inferred]).toEqual(['NOK', true]);
  });
});

describe('a code printed beside an ambiguous token', () => {
  test('after it', () => {
    const [price] = detectAllFromText('Total: $49.99 CAD');
    expect([price.currencyCode, price.inferred, price.matchedText]).toEqual(['CAD', undefined, '$49.99 CAD']);
  });

  test('before it', () => {
    const [price] = detectAllFromText('CAD $49.99');
    expect([price.currencyCode, price.matchStart, price.matchedText]).toEqual(['CAD', 0, 'CAD $49.99']);
  });

  test('beats the site and the lock', () => {
    const resolve = makeTokenResolver('amazon.com.au', 'en', { locked: 'NZD' })!;
    expect(detectAllFromText('$49 CAD', resolve)[0].currencyCode).toBe('CAD');
  });

  test('works for kr and ¥', () => {
    expect(detectAllFromText('1 099 kr NOK')[0].currencyCode).toBe('NOK');
    expect(detectAllFromText('¥69 CNY')[0].currencyCode).toBe('CNY');
  });

  test('a code of another family is a stray word, not the currency', () => {
    // `$49 EUR` is not a euro price, and `¥69 USD` is not a dollar one.
    expect(detectAllFromText('$49 EUR')[0].currencyCode).toBe('USD');
    expect(detectAllFromText('¥69 USD')[0].currencyCode).toBe('JPY');
  });

  test('a longer word starting like a code is not a code', () => {
    expect(detectAllFromText('$49 CADDIE')[0].currencyCode).toBe('USD');
  });

  test('a code written once covers both ends of a range', () => {
    const [price] = detectAllFromText('$10 – $20 CAD');
    expect([price.currencyCode, price.amount, price.amountMax]).toEqual(['CAD', 10, 20]);
  });

  test('the code is not read a second time as its own price', () => {
    expect(detectAllFromText('$49 CAD')).toHaveLength(1);
  });
});

describe('writtenCurrencyCounts', () => {
  test('counts prices that name their currency, never a bare token', () => {
    const counts = writtenCurrencyCounts('CDN$ 54.99 · $40.04 · CAD 12.00 · $5 CAD · €3');
    expect(Object.fromEntries(counts)).toEqual({ CAD: 3, EUR: 1 });
  });

  test('text without a digit counts nothing', () => {
    expect(writtenCurrencyCounts('Canadian dollar CAD').size).toBe(0);
  });
});

describe('crypto detection is off until it is asked for', () => {
  test('a crypto amount is not a price by default', () => {
    expect(detect('0.05 BTC')).toBeNull();
    expect(detect('Ξ1.2')).toBeNull();
  });
});

describe('crypto detection, once enabled', () => {
  beforeAll(() => setCryptoDetection(true));
  afterAll(() => setCryptoDetection(false));

  const cases: [string, number, string][] = [
    ['0.05 BTC', 0.05, 'BTC'],
    ['BTC 0.05', 0.05, 'BTC'],
    ['₿0.05', 0.05, 'BTC'],
    ['Ξ1.2', 1.2, 'ETH'],
    ['2 ETH', 2, 'ETH'],
    ['XMR 0.25', 0.25, 'XMR'],
    ['500 USDC', 500, 'USDC'],
    ['1,000 USDT', 1000, 'USDT'],
    ['BCH 1,299.50', 1299.5, 'BCH'],
    ['12.5 XNO', 12.5, 'XNO'],
    ['XNO 0.75', 0.75, 'XNO'],
    // Eight decimals is a whole satoshi, and the point of a separate shape.
    ['0.00048 BTC', 0.00048, 'BTC'],
    ['0.00000001 BTC', 0.00000001, 'BTC'],
  ];

  for (const [text, amount, code] of cases) {
    test(text, () => expect(detect(text)).toEqual({ amount, code }));
  }

  // Every new token earns its rejection test. These are the ways each one
  // shows up on a page while meaning something else entirely.
  const rejected = [
    'ETH 8092 Zurich',   // a postal code
    'BTC 10000',         // a headline number, not an amount
    'XRP 2024',          // a year
    'XNO 2027',          // a year too
    'ETH2 staking',      // a code glued to digits is never a price
    '0.123456789 BTC',   // past eight decimals, nothing rather than a truncation
    'SOL 30',            // the Peruvian sol, which this extension already converts
    'LINK 25.50',        // deliberately not a token
    'ATOM 12.00',
    'NEAR 5.00',
    'ETC 1,299',
    'DOT 4.50',
    'UNI 7.25',
  ];

  for (const text of rejected) {
    test(`rejects ${text}`, () => expect(detect(text)).toBeNull());
  }

  test('a dot before three digits is decimals, never thousands', () => {
    // `1.005 BTC` is one and a bit. The grouping heuristic read it as 1005.
    expect(detect('1.005 BTC')).toEqual({ amount: 1.005, code: 'BTC' });
  });

  test('fiat keeps its own three-decimal ceiling', () => {
    expect(detect('€1234.5678')).toBeNull();
    expect(detect('1.2345 USD')).toBeNull();
  });
});

describe('sub-unit prices below the third decimal', () => {
  // Per-unit and prorated pricing: an API tariff, a price per litre. Three
  // decimals matched none of these, so they were invisible rather than wrong.
  const cases: [string, number, string][] = [
    ['$0.0075', 0.0075, 'USD'],
    ['€0.000015', 0.000015, 'EUR'],
    ['0.0075 USD', 0.0075, 'USD'],
    ['€0,000015', 0.000015, 'EUR'],
  ];

  for (const [text, amount, code] of cases) {
    test(text, () => expect(detect(text)).toEqual({ amount, code }));
  }

  test('an integer part keeps the old ceiling', () => {
    expect(detect('$1.00075')).toBeNull();
  });
});

describe('normalizeAmount', () => {
  const cases: [string, string, number][] = [
    ['1,234.56', 'USD', 1234.56],
    ['1.234,56', 'EUR', 1234.56],
    ['1 234,56', 'EUR', 1234.56],
    ['3,500', 'USD', 3500],
    ['3.500', 'EUR', 3500],
    ['12,99', 'EUR', 12.99],
    ['12.99', 'USD', 12.99],
    ['1.234.567', 'EUR', 1234567],
    ['1,234,567', 'USD', 1234567],
    ['746000', 'IDR', 746000],
    // Three-decimal currencies read a trailing group of three as decimals,
    // after a dot only: the comma stays a thousands separator there.
    ['1.234', 'KWD', 1.234],
    ['1.234', 'USD', 1234],
    ['1,250', 'KWD', 1250],
    ['1,250.500', 'KWD', 1250.5],
    // A lone zero cannot be a thousands group.
    ['0.001', 'USD', 0.001],
    ['0,001', 'EUR', 0.001],
  ];

  for (const [raw, code, expected] of cases) {
    test(`${raw} (${code})`, () => expect(normalizeAmount(raw, code)).toBeCloseTo(expected, 6));
  }

  test('a trailing decimal group is not left behind', () => {
    // The old heuristic stripped only the commas here and returned 1.234567.
    expect(normalizeAmount('1.234,567', 'EUR')).toBe(1234567);
  });
});

describe('Swiss apostrophe grouping', () => {
  const cases: [string, number, string][] = [
    ["CHF 1'299.00", 1299, 'CHF'],
    ['CHF 1’299.–', 1299, 'CHF'],
    ["Fr. 12'500.-", 12500, 'CHF'],
    ["1'234'567.50 CHF", 1234567.5, 'CHF'],
    ["1'299 €", 1299, 'EUR'],
  ];
  for (const [text, amount, code] of cases) {
    test(text, () => expect(detect(text)).toEqual({ amount, code }));
  }

  test('an apostrophe that groups nothing refuses the amount rather than cutting it', () => {
    expect(detect("CHF 1'2")).toBeNull();
  });

  test('a quoted price keeps its closing quote out', () => {
    expect(detect("'$20'")).toEqual({ amount: 20, code: 'USD' });
  });
});

describe('round prices printed with a dash for the cents', () => {
  const cases: [string, number, string][] = [
    ['49,- €', 49, 'EUR'],
    ['CHF 50.–', 50, 'CHF'],
    ['1 299,- Kč', 1299, 'CZK'],
    ['1299:-', 1299, 'SEK'],
    ['12.500,-- €', 12500, 'EUR'],
  ];
  for (const [text, amount, code] of cases) {
    test(text, () => expect(detect(text)).toEqual({ amount, code }));
  }

  test('a face is not a price', () => {
    expect(detect('see you at 10:-)')).toBeNull();
  });
});

describe('large amounts written short', () => {
  const cases: [string, number, string][] = [
    ['$3 million', 3_000_000, 'USD'],
    ['$1.5 billion deal', 1_500_000_000, 'USD'],
    ['$1.2bn', 1_200_000_000, 'USD'],
    ['$25k', 25_000, 'USD'],
    ['$1.5K', 1_500, 'USD'],
    ['£5m', 5_000_000, 'GBP'],
    ['$3M', 3_000_000, 'USD'],
    ['€2,5 Mrd', 2_500_000_000, 'EUR'],
    ['2,5 Mrd. €', 2_500_000_000, 'EUR'],
    ['3 Mio. €', 3_000_000, 'EUR'],
    ['12 k€', 12_000, 'EUR'],
    ['5 M€', 5_000_000, 'EUR'],
    ['3 Md€', 3_000_000_000, 'EUR'],
    ['3 millions d’euros', 3_000_000, 'EUR'],
    ['2 milliards d\'euros', 2_000_000_000, 'EUR'],
    ['3 million euros', 3_000_000, 'EUR'],
    ['5 million dollars', 5_000_000, 'USD'],
    ['USD 4 million', 4_000_000, 'USD'],
    ['4 million USD', 4_000_000, 'USD'],
    ['₹5 lakh', 500_000, 'INR'],
    ['₹1.2 crore', 12_000_000, 'INR'],
    ['Rs. 3 crore', 30_000_000, 'INR'],
    ['R$ 5 mil', 5_000, 'BRL'],
    ['3万円', 30_000, 'JPY'],
    ['1.5億円', 150_000_000, 'JPY'],
    ['¥3億', 300_000_000, 'JPY'],
    ['5만원', 50_000, 'KRW'],
    ['100万元', 1_000_000, 'CNY'],
    ['3 mln zł', 3_000_000, 'PLN'],
    ['5 млн ₽', 5_000_000, 'RUB'],
  ];
  for (const [text, amount, code] of cases) {
    test(text, () => {
      const price = detectPriceFromText(text);
      expect(price && { amount: price.amount, code: price.currencyCode }).toEqual({ amount, code });
    });
  }

  test('the match covers the word that scales it', () => {
    expect(detectPriceFromText('worth $3 million today')?.matchedText).toBe('$3 million');
  });

  test('a scale printed once covers both ends of a range', () => {
    expect(detectPriceFromText('$5-10 million')).toMatchObject({ amount: 5e6, amountMax: 10e6 });
    expect(detectAllFromText('$5–$10 million')).toMatchObject([{ amount: 5e6, amountMax: 10e6 }]);
    expect(detectPriceFromText('10-20 k€')).toMatchObject({ amount: 10_000, amountMax: 20_000 });
    expect(detectAllFromText('$500–$1 million')).toMatchObject([{ amount: 500, amountMax: 1e6 }]);
  });

  test('a clothing size, a resolution and a pack size are not a scale', () => {
    expect(detect('$25 M')).toEqual({ amount: 25, code: 'USD' });
    expect(detect('TV 4K €499')).toEqual({ amount: 499, code: 'EUR' });
    expect(detect('TV 4K € 499')).toEqual({ amount: 499, code: 'EUR' });
    expect(detect('TV 4K CHF 499')).toEqual({ amount: 499, code: 'CHF' });
    expect(detect('$12 kids menu')).toEqual({ amount: 12, code: 'USD' });
  });
});

describe('words behind a price that change it', () => {
  test('`mil` is a thousand in Brazil and a million in slang, never nothing', () => {
    expect(detect('R$ 5 mil')).toEqual({ amount: 5000, code: 'BRL' });
    expect(detect('$5 mil')).toBeNull();
    expect(detect('US$ 50 mil')).toBeNull();
  });

  test.each([
    ['5 000 francs CFA', 5000, 'XOF'],
    ['100 francs suisses', 100, 'CHF'],
    ['50 dollars canadiens', 50, 'CAD'],
    ['50 dollars de Hong Kong', 50, 'HKD'],
    ['50 dollars Hong Kong', 50, 'HKD'],
    ['50 dollars de Hong-Kong', 50, 'HKD'],
    ['50 dollars hongkongais', 50, 'HKD'],
    ['50 dollars de Singapour', 50, 'SGD'],
    ['50 dollars de réduction', 50, 'USD'],
    ['100 dollars américains', 100, 'USD'],
    ['100 dollars US', 100, 'USD'],
    ['30 dollars australiens', 30, 'AUD'],
    ['20 dollars la place', 20, 'USD'],
    ["12,345 millions d'euros", 12345000, 'EUR'],
    ['1,234 milliards de dollars', 1234000000, 'USD'],
    ['12.345 million euros', 12345000, 'EUR'],
    ['CHF 49 Lac Léman', 49, 'CHF'],
    ['₹5 lac', 500000, 'INR'],
    ['2000 Euro', 2000, 'EUR'],
    ['1999 Euros', 1999, 'EUR'],
    ['Rs 5', 5, 'INR'],
  ])('%s', (text, amount, code) => {
    expect(detect(text)).toEqual({ amount, code });
  });

  test.each(['2025 Euro Under-21', 'the 3 Rs', 'the 2000 Euro', '2024 Euro', '100 francs belges', '1 500 francs français', 'TRY 4K FOR FREE', '2025 CFA exam', 'the 2024 Euros', '2024元宇宙'])(
    'is not a price we know: %s', (text) => { expect(detect(text)).toBeNull(); },
  );
});

describe('other ways shops print a price', () => {
  const cases: [string, number, string][] = [
    ['EUR49.99', 49.99, 'EUR'],
    ['4,99€TTC', 4.99, 'EUR'],
    ['4,99 €TTC', 4.99, 'EUR'],
    ['5€50', 5.5, 'EUR'],
    ['5 euros', 5, 'EUR'],
    ['20 dollars', 20, 'USD'],
    ['99¢', 0.99, 'USD'],
    ['$.99', 0.99, 'USD'],
    ['CAD$ 40', 40, 'CAD'],
    ['USD$49', 49, 'USD'],
    ['1,190元', 1190, 'CNY'],
    ['12,000원', 12000, 'KRW'],
    ['12,000원입니다', 12000, 'KRW'],
    ['税込2,980円', 2980, 'JPY'],
    ['価格は2,980円です', 2980, 'JPY'],
    ['Rs. 1,299', 1299, 'INR'],
    ['99,99 RON', 99.99, 'RON'],
    ['99,99 lei', 99.99, 'RON'],
    ['100 EGP', 100, 'EGP'],
    ['MAD 1,250.00', 1250, 'MAD'],
    ['ARS 1.299', 1299, 'ARS'],
    ['5 000 FCFA', 5000, 'XOF'],
    ['KSh 1,500', 1500, 'KES'],
    ['250.000đ', 250000, 'VND'],
    ['12.5 OMR', 12.5, 'OMR'],
    ['OMR 1.250', 1.25, 'OMR'],
    ['₾25', 25, 'GEL'],
    ['RD$ 500', 500, 'DOP'],
  ];
  for (const [text, amount, code] of cases) {
    test(text, () => expect(detect(text)).toEqual({ amount, code }));
  }
});

describe('new codes that are also words, grades and standards', () => {
  const noise = [
    'TOP 10', 'TOP 1,000 SONGS', 'ALL 20 ITEMS', 'OVER 5,000 ALL TIME', 'SOUP CUP 5.95',
    '24 AWG', 'SDG 13', 'RON 95', '95 RON petrol', 'MAD 2', 'SOS 112', 'AMD 5800', 'GEL 100',
    'CVE 2024', 'BOB 12', 'alle 15 lei disse', '5元素', '5원칙', 'EUR40', 'USB3',
  ];
  for (const text of noise) test(text, () => expect(detect(text)).toBeNull());

  test('a product word in front of a price does not take the price', () => {
    expect(detect('GEL 12,50 €')).toEqual({ amount: 12.5, code: 'EUR' });
    expect(detect('TOP 10 €')).toEqual({ amount: 10, code: 'EUR' });
    expect(detect('MOP 1,299.00 $')).toEqual({ amount: 1299, code: 'USD' });
  });

  test('at home, the same code is money whatever its shape', () => {
    const on = (host: string, lang: string, text: string) => {
      const price = detectPriceFromText(text, makeTokenResolver(host, lang) ?? undefined);
      return price && [price.amount, price.currencyCode];
    };
    expect(on('emag.ro', '', '100 RON')).toEqual([100, 'RON']);
    expect(on('shop.example', 'ro', '100 lei')).toEqual([100, 'RON']);
    expect(on('jumia.ma', '', '100 DH')).toEqual([100, 'MAD']);
    expect(on('noon.ae', '', '100 DH')).toEqual([100, 'AED']);
    expect(on('shop.al', '', '1,500 ALL')).toEqual([1500, 'ALL']);
    expect(on('lazada.com.ph', '', 'PHP 500')).toEqual([500, 'PHP']);
    expect(on('lazada.com.ph', '', 'Requires PHP 8')).toBeNull();
    expect(on('shop.tw', '', '1,190元')).toEqual([1190, 'TWD']);
    expect(on('daraz.pk', '', 'Rs. 1,299')).toEqual([1299, 'PKR']);
  });
});

describe('amounts seen on real pages that a first reading got wrong', () => {
  const cases: [string, number, string][] = [
    ['국내건설수주액은 총 15조 3019억 원', 15_301_900_000_000, 'KRW'],
    ['12조 4,899억원', 12_489_900_000_000, 'KRW'],
    ['約557兆2270億円', 557_227_000_000_000, 'JPY'],
    ['1兆1983亿元人民幣', 1_198_300_000_000, 'CNY'],
    ['436万6459円', 4_366_459, 'JPY'],
    ['RON 437,687 miliarde', 437_687_000_000, 'RON'],
    ['5 milioane lei', 5_000_000, 'RON'],
    ['€ 5 miljoen', 5_000_000, 'EUR'],
    ['€2,5 miljard', 2_500_000_000, 'EUR'],
    ['₺5 milyon', 5_000_000, 'TRY'],
    ['12 miljoner kr', 12_000_000, 'SEK'],
    ['5 milliárd Ft', 5_000_000_000, 'HUF'],
    ['460 млрд руб', 460_000_000_000, 'RUB'],
  ];
  for (const [text, amount, code] of cases) {
    test(text, () => expect(detect(text)).toEqual({ amount, code }));
  }

  test('the tail of an amount told in two scales is not an amount', () => {
    expect(detect('1 трлн 460 млрд руб.')).toBeNull();
  });

  test('a chip maker is not the Armenian dram', () => {
    expect(detect('warrants for up to 160 million AMD shares')).toBeNull();
    expect(detect('AMD 7,000 series')).toBeNull();
    const armenia = makeTokenResolver('list.am', 'hy') ?? undefined;
    expect(detectPriceFromText('5,000 AMD', armenia)).toMatchObject({ amount: 5000, currencyCode: 'AMD' });
  });
});

describe('a page of prices is read in linear time', () => {
  test('8,000 suffixed prices in one text', () => {
    const text = Array.from({ length: 8000 }, (_, i) => `item ${i} costs ${i % 90 + 10},99 €`).join(' ');
    const started = performance.now();
    expect(detectAllFromText(text)).toHaveLength(8000);
    // Measured at 5.3 s before the scan was bounded, 15 ms after.
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test('bounding the scan does not turn a cut number into a range', () => {
    const digits = '1'.repeat(100);
    expect(detectAllFromText(`${digits}-20 €`)).toMatchObject([{ amount: 20 }]);
    expect(detectAllFromText(`${digits}-20 €`)[0].amountMax).toBeUndefined();
  });
});
