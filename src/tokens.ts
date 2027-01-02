import { CURRENCY_BY_CODE } from './currencies';
import { lazy } from './lazy';

/**
 * Where a currency token is allowed to sit relative to its amount.
 *
 * Matching is case-sensitive on purpose: with an `i` flag, ISO codes swallow
 * ordinary English ("try 100 times" → TRY 100, "php 8.2" → PHP 8.2).
 *
 * `prefix`: token before the amount, with at most one space (`RM 5`).
 * `suffix`: token after the amount, with at most one space (`199 kr`).
 * `tight`:  prefix that must touch the digits (`R100`). Reserved for tokens so
 *            short that the spaced form matches prose ("see section R 5").
 */
export interface SymbolSpec {
  token: string;
  code: string;
  prefix: boolean;
  suffix: boolean;
  tight: boolean;
}

const both = (token: string, code: string): SymbolSpec =>
  ({ token, code, prefix: true, suffix: true, tight: false });
const prefixOnly = (token: string, code: string): SymbolSpec =>
  ({ token, code, prefix: true, suffix: false, tight: false });
const suffixOnly = (token: string, code: string): SymbolSpec =>
  ({ token, code, prefix: false, suffix: true, tight: false });

/** `all(suffixOnly, 'EUR', 'euro euros')`: several spellings, one currency. */
const all = (make: typeof both, code: string, tokens: string): SymbolSpec[] =>
  tokens.split(' ').map((token) => make(token, code));

export const SYMBOLS: SymbolSpec[] = [
  // Sign symbols, unambiguous, allowed on either side.
  both('$', 'USD'), both('€', 'EUR'), both('£', 'GBP'), both('¥', 'JPY'),
  both('￥', 'JPY'), both('₹', 'INR'), both('₩', 'KRW'), both('₦', 'NGN'),
  both('₱', 'PHP'), both('฿', 'THB'), both('₺', 'TRY'), both('₽', 'RUB'),
  both('₴', 'UAH'), both('₫', 'VND'), both('₸', 'KZT'), both('₪', 'ILS'),
  both('₡', 'CRC'), both('﷼', 'SAR'), both('د.إ', 'AED'),
  both('₲', 'PYG'), both('₾', 'GEL'), both('֏', 'AMD'), both('₼', 'AZN'),
  both('৳', 'BDT'), both('₭', 'LAK'), both('₵', 'GHS'), both('GH₵', 'GHS'),
  both('E£', 'EGP'), both('₨', 'INR'),
  ...all(both, 'SAR', 'ر.س ر.س.'), ...all(both, 'EGP', 'ج.م ج.م.'),
  ...all(both, 'KWD', 'د.ك د.ك.'), ...all(both, 'MAD', 'د.م د.م.'),

  // Translated storefronts and pages in plain words. Suffix only: "Euro 5" is
  // an emission standard and "Dollar 3" a line in a list.
  ...all(suffixOnly, 'JPY', 'Yen yen YEN'),
  ...all(suffixOnly, 'EUR', 'euro euros Euro Euros EURO EUROS'),
  ...all(suffixOnly, 'USD', 'dollar dollars Dollar Dollars'),
  ...all(suffixOnly, 'INR', 'rupees Rupees'),
  ...all(suffixOnly, 'CHF', 'francs Franken'),
  ...all(suffixOnly, 'BRL', 'reais'),

  // A hundredth of a dollar. See `CENT_TOKENS` in detector.ts.
  suffixOnly('¢', 'USD'),

  // Qualified dollar and peso variants.
  both('US$', 'USD'), both('COL$', 'COP'), both('CLP$', 'CLP'),
  both('NT$', 'TWD'), both('CDN$', 'CAD'), both('Mex$', 'MXN'),
  both('MX$', 'MXN'), both('CA$', 'CAD'), both('HK$', 'HKD'),
  both('NZ$', 'NZD'), both('A$', 'AUD'), both('R$', 'BRL'),
  both('S$', 'SGD'), both('$U', 'UYU'),
  // Canada and Australia print the short forms at least as often as CA$/A$.
  both('C$', 'CAD'), both('AU$', 'AUD'),
  both('U$S', 'USD'), both('U$D', 'USD'), both('AR$', 'ARS'),
  both('RD$', 'DOP'), both('J$', 'JMD'), both('TT$', 'TTD'),
  both('EC$', 'XCD'), both('BZ$', 'BZD'), both('N$', 'NAD'),
  both('FJ$', 'FJD'), both('MOP$', 'MOP'),
  // The code and the sign together: `CAD$ 40`, `USD$49`.
  ...['USD', 'CAD', 'AUD', 'NZD', 'MXN', 'HKD', 'SGD', 'ARS', 'COP', 'TWD']
    .map((code) => both(`${code}$`, code)),
  both('CN¥', 'CNY'), both('RMB', 'CNY'), both('JP¥', 'JPY'),

  // Peru writes both forms, Panama the second.
  both('S/.', 'PEN'), both('S/', 'PEN'), both('B/.', 'PAB'),

  // Alphabetic tokens. In front of the amount they read as a currency on their
  // own; behind it they need the amount to be printed like money, or they match
  // "error code 500 KD" and "Version 5 RM". See LOOSE_NEEDS_PRICE_SHAPE.
  prefixOnly('Rp', 'IDR'),
  both('RM', 'MYR'), both('SR', 'SAR'), both('QR', 'QAR'), both('KD', 'KWD'),
  ...all(both, 'INR', 'Rs Rs.'),
  ...all(both, 'AED', 'Dhs Dhs.'), ...all(both, 'MAD', 'DH Dh dh'),
  ...all(prefixOnly, 'KES', 'KSh KSh. Ksh Ksh. KSH Kshs Kshs.'),
  ...all(suffixOnly, 'RON', 'lei Lei LEI'),
  ...all(suffixOnly, 'ALL', 'lekë Lekë'),
  both('FCFA', 'XOF'), suffixOnly('F CFA', 'XOF'), suffixOnly('CFA', 'XOF'),
  ...all(suffixOnly, 'RUB', 'руб руб.'), ...all(suffixOnly, 'UAH', 'грн грн.'),
  ...all(suffixOnly, 'KZT', 'тг тенге'),
  ...all(suffixOnly, 'VND', 'đ VNĐ'),

  // Alphabetic tokens genuinely written on both sides. The dotted forms are how
  // Switzerland and Denmark actually print them: "Fr. 89.90", "199 kr."
  both('Fr.', 'CHF'), both('Fr', 'CHF'),
  ...all(prefixOnly, 'CHF', 'SFr. SFr sFr.'),
  both('kr.', 'SEK'), both('kr', 'SEK'), both('Kr', 'SEK'),
  both('zł', 'PLN'), suffixOnly('zl', 'PLN'), suffixOnly('złotych', 'PLN'),
  both('Kč', 'CZK'), both('Ft', 'HUF'),
  // Sweden closes a round price with a dash where the öre would be: `1299:-`.
  suffixOnly(':-', 'SEK'),

  // A bare R glued to the digits is South African rand. Detached from them it
  // is a letter, unless the amount is printed like money: see
  // LOOSE_NEEDS_PRICE_SHAPE.
  { token: 'R', code: 'ZAR', prefix: true, suffix: false, tight: true },

  // Every ISO 4217 code we support, uppercase only.
  ...[...CURRENCY_BY_CODE.keys()].map((code) => both(code, code)),
];

/**
 * Tokens of languages that put no space between words, so the text around them
 * is letters: `税込2,980円です`. They have rules of their own in detector.ts,
 * and `not` lists the characters that make them another word: 円形 is a circle,
 * 元素 an element, 원칙 a principle.
 */
export const CJK_SYMBOLS: { token: string; code: string; not?: string }[] = [
  { token: '円', code: 'JPY', not: '形盤筒柱周' },
  { token: '日元', code: 'JPY' }, { token: '日圓', code: 'JPY' }, { token: '엔', code: 'JPY' },
  { token: '元', code: 'CNY', not: '素件年旦首気气老中論论宇' },
  { token: '人民币', code: 'CNY' }, { token: '人民幣', code: 'CNY' },
  { token: '원', code: 'KRW', not: '칙색소인형장' },
  { token: 'ウォン', code: 'KRW' }, { token: '韩元', code: 'KRW' },
  { token: 'ドル', code: 'USD' }, { token: '달러', code: 'USD' }, { token: '美元', code: 'USD' },
  { token: 'ユーロ', code: 'EUR' }, { token: '유로', code: 'EUR' },
  { token: '欧元', code: 'EUR' }, { token: '歐元', code: 'EUR' },
  { token: 'ポンド', code: 'GBP' }, { token: '英镑', code: 'GBP' }, { token: '英鎊', code: 'GBP' },
  { token: '港元', code: 'HKD' }, { token: '港币', code: 'HKD' }, { token: '港幣', code: 'HKD' },
];

/**
 * Crypto tokens, and deliberately not one per convertible asset.
 *
 * Twenty-four assets can be converted *to*; nine tickers plus two glyphs are
 * believed when they appear *on a page*, because the two lists have completely
 * different costs. A new target costs nothing: it rides the same request. A new
 * token costs a class of false positive, and this file has paid that bill
 * before with `error code 500 KD` and `try 100 times`.
 *
 * Left out on purpose:
 * - `ATOM`, `LINK`, `NEAR`, `TON`, `DOT`, `UNI`, `APT`, `FIL`, `ARB`, `OP`,
 *   `ETC`, `ADA`: ordinary words and abbreviations in an all-caps heading.
 * - `SOL`: it is the name of the Peruvian sol, which this extension already
 *   converts. "SOL 30" on a Peruvian page is soles, and reading it as Solana
 *   would be wrong rather than merely noisy.
 * - `Ł`: Polish orthography.
 * - `sats` as a suffix: "1000 sats" is a price and also a username.
 */
export const CRYPTO_SYMBOLS: SymbolSpec[] = [
  both('₿', 'BTC'), both('Ξ', 'ETH'),
  ...['BTC', 'ETH', 'XMR', 'USDT', 'USDC', 'DOGE', 'XRP', 'LTC', 'BCH', 'XNO']
    .map((code) => both(code, code)),
];

/** An ISO code stands for itself; every other token is a printed symbol. */
export const isCode = (s: SymbolSpec): boolean => s.token === s.code;

export const SYMBOL_BY_TOKEN = new Map<string, SymbolSpec>([
  ...[...SYMBOLS, ...CRYPTO_SYMBOLS].map((s) => [s.token.replace(/\s/g, ''), s] as const),
  ...CJK_SYMBOLS.map((s) => [s.token, suffixOnly(s.token, s.code)] as const),
]);

/** The letters tokens begin with: `US` of `US$`, `F` of `F CFA`, `kr`. */
const tokenLetters = lazy(() => new Set(
  [...SYMBOLS, ...CRYPTO_SYMBOLS].map((s) => /^\p{L}[\p{L}.]*/u.exec(s.token)?.[0]).filter(Boolean)
));

/** Whether a word is a scale for some currency: `mil` in Brazil, `lac` in India. */
export const isScaleWord = (word: string): boolean =>
  scaleFactor(word, 'BRL') !== null || scaleFactor(word, 'INR') !== null;

/** Whether a word printed against a price can be a part of it. */
export const isPriceWord = (word: string): boolean => tokenLetters().has(word) || isScaleWord(word);

/** `đ`, `zł`: letters that stand behind an amount as its sign. */
export const isSuffixToken = (word: string): boolean => SYMBOL_BY_TOKEN.get(word)?.suffix ?? false;

/**
 * `50 dollars canadiens`: the currency is in the word after the token. `null`
 * is a currency that is gone, and `5 000 francs CFA` is not Swiss money.
 */
const QUALIFIERS: [token: RegExp, word: RegExp, code: string | null][] = [
  [/^dollars?$/i, /^(?:US|U\.S\.|am[eé]ricain|americano?s?\b|americani)/, 'USD'],
  [/^dollars?$/i, /^(?:canad)/i, 'CAD'],
  [/^dollars?$/i, /^(?:austral)/i, 'AUD'],
  [/^dollars?$/i, /^(?:n[ée]o-z)/i, 'NZD'],
  [/^dollars?$/i, /^(?:singapour)/i, 'SGD'],
  [/^dollars?$/i, /^hong[ \u00A0-]?kong/i, 'HKD'],
  [/^dollars?$/i, /^(?:ta[iï]wan)/i, 'TWD'],
  [/^francs$/, /^F?CFA\b/, 'XOF'],
  [/^francs$/, /^(?:CFP|pacifique)\b/, 'XPF'],
  [/^francs$/, /^suisse/i, 'CHF'],
  [/^francs$/, /^(?:congolais)/i, 'CDF'],
  [/^francs$/, /^(?:guin[ée]en)/i, 'GNF'],
  [/^francs$/, /^(?:rwandais)/i, 'RWF'],
  [/^francs$/, /^(?:burundais)/i, 'BIF'],
  [/^francs$/, /^(?:djiboutien)/i, 'DJF'],
  [/^francs$/, /^(?:comorien)/i, 'KMF'],
  [/^francs$/, /^(?:fran[cç]ais|belge|luxembourg|malgache|malien|or\b)/i, null],
];

/** What the text behind a token makes of it, or `undefined` when it adds nothing. */
export function qualifiedCode(token: string, behind: string): { code: string | null; length: number } | undefined {
  const word = /^[ \u00A0](?:de[ \u00A0])?(hong[ \u00A0-]?kong|[\p{L}.-]+)/iu.exec(behind);
  if (!word) return undefined;
  const found = QUALIFIERS.find(([name, qualifier]) => name.test(token) && qualifier.test(word[1]));
  return found && { code: found[2], length: word[0].length };
}

// ── Codes that are also something else ─────────────────────────────────────

/**
 * ISO codes that are also a word, an acronym, a unit or a standard. They are
 * accepted only on an amount printed the way money is printed: a thousands
 * group, or a full two-digit minor unit. `PHP 8.2` is a release, `RON 95` a
 * petrol, `MAD 2` a film; `PHP 1,299` and `99,99 RON` are prices.
 *
 * Every currency added in 2.3.0 is here unless its letters mean nothing else.
 */
export const SHAPED_CODES = new Set((
  'PHP TRY CRC COP ' +
  'AFN ALL AMD AOA AWG BAM BBD BIF BMD BND BOB BSD BTN BWP BZD CDF CUP CVE DJF DOP ' +
  'ERN ETB FJD FKP GEL GIP GMD GNF GYD HNL HTG IRR KGS KHR KMF KYD LAK LRD LSL LYD ' +
  'MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MZN NAD NIO PAB PGK RON RWF SBD SCR ' +
  'SDG SHP SLE SOS SRD SSP STN SYP SZL TJS TMT TOP TTD VES VUV WST XCD XCG YER ZMW ZWG'
).split(' '));

/**
 * Read only on a page from the country itself. `TOP 1,000 SONGS`, `CUP 5.95` on
 * a soup menu, `24 AWG` on a cable, `SDG 13` in a report and `AMD 7,000 series`
 * are all printed far more often than the money they could be.
 */
export const HOME_ONLY_CODES = new Set(['ALL', 'TOP', 'CUP', 'AWG', 'SDG', 'AMD']);

/** Read behind a round amount as well: `100 MAD`, `150 RON`. */
export const ROUND_SUFFIX_CODES = new Set(['MAD', 'RON']);

// ── Scales ─────────────────────────────────────────────────────────────────

const spellings = (word: string): string[] =>
  [word, word[0].toUpperCase() + word.slice(1), word.toUpperCase()];

/** Words that multiply an amount, spelled with at most one space before them. */
const SCALE_WORDS: Record<string, number> = {};
const scale = (factor: number, words: string, vary = true): void => {
  for (const word of words.split(' ')) {
    for (const form of vary ? spellings(word) : [word]) SCALE_WORDS[form] = factor;
  }
};
scale(1e3, 'thousand mil');
scale(1e3, 'Tsd Tsd. tys tys. тыс тыс. mii ezer', false);
scale(1e6, 'million millions millionen millones millón milhões milhão milioni milione mln');
scale(1e6, 'milioane milion miljoen miljon miljoner millioner milyon millió', false);
scale(1e6, 'Mio Mio. mio mio. mn mln. млн', false);
scale(1e9, 'billion billions milliard milliards milliarde milliarden miliardi miliardo bilhões bilhão mld');
scale(1e9, 'miliarde miliard miljard miljarder milliarder milyar milliárd', false);
scale(1e9, 'bn BN Bn Mrd Mrd. mrd mrd. mld. млрд', false);
scale(1e12, 'trillion trillions billionen');
scale(1e12, 'tn трлн', false);
scale(1e5, 'lakh lakhs lac lacs');
scale(1e7, 'crore crores');
scale(1e7, 'Cr cr Cr. cr.', false);

/** Letters that multiply only when they touch the digits: `$25k`, `£5m`. */
const SCALE_LETTERS: Record<string, number> = {
  k: 1e3, K: 1e3, m: 1e6, M: 1e6, b: 1e9, B: 1e9, T: 1e12,
};

export const isScaleLetter = (word: string): boolean => word in SCALE_LETTERS;

/** Between an amount and a sign: `12 k€`, `5 M€`, `3 Md€`. */
const SCALE_BEFORE_SIGN: Record<string, number> = { k: 1e3, K: 1e3, M: 1e6, Md: 1e9, Mds: 1e9 };

export const CJK_SCALES: Record<string, number> = {
  千: 1e3, 천: 1e3, 万: 1e4, 萬: 1e4, 만: 1e4, 億: 1e8, 亿: 1e8, 억: 1e8,
  兆: 1e12, 조: 1e12,
};

const longestFirst = (table: Record<string, number>): string =>
  Object.keys(table)
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace('.', '\\.'))
    .join('|');

export const SCALE_WORD_ALT = longestFirst(SCALE_WORDS);
export const SCALE_LETTER_ALT = longestFirst(SCALE_LETTERS);
export const SCALE_SIGN_ALT = longestFirst(SCALE_BEFORE_SIGN);

/**
 * What a scale multiplies by, or `null` when these letters are not one here.
 *
 * Some depend on the currency: `mil` is a thousand in `R$ 5 mil` and a million
 * in American slang, `cr` is a crore of rupees or a credit, `lac` a lakh or a lake.
 */
export function scaleFactor(word: string, code: string): number | null {
  if (/^mil$/i.test(word) && code !== 'BRL') return null;
  if (/^(?:cr\.?|lacs?)$/i.test(word) && !['INR', 'PKR', 'NPR', 'LKR', 'BDT'].includes(code)) return null;
  const known = SCALE_WORDS[word] ?? SCALE_LETTERS[word] ?? SCALE_BEFORE_SIGN[word];
  if (known) return known;
  let factor = 1;
  for (const char of word) {
    if (!CJK_SCALES[char]) return null;
    factor *= CJK_SCALES[char];
  }
  return factor;
}

/** English writes `1.234 million` for a million and a quarter; most of Europe `1,234`. */
export const DOT_DECIMAL_SCALE = /^(?:thousand|millions?|billions?|trillions?|[bmt]n|lakhs?|lacs?|crores?|cr\.?|[kmbt])$/i;
