import type { DetectedPrice } from './types';
import { isCryptoCode } from './crypto';
import { CURRENCY_BY_CODE } from './currencies';
import { FAMILY_CODES, familyOfCode, familyOfToken } from './families';
import type { Family } from './families';
import { lazy } from './lazy';
import type { TokenResolver } from './locale';
import { collectSegments, markedText, RAISED, unmark } from './text';
import {
  CJK_SCALES, CJK_SYMBOLS, CRYPTO_SYMBOLS, DOT_DECIMAL_SCALE, HOME_ONLY_CODES, isCode,
  qualifiedCode, ROUND_SUFFIX_CODES, SCALE_LETTER_ALT, SCALE_SIGN_ALT, SCALE_WORD_ALT, scaleFactor,
  SHAPED_CODES, SYMBOL_BY_TOKEN, SYMBOLS,
} from './tokens';
import type { SymbolSpec } from './tokens';

export { SYMBOL_BY_TOKEN };

/**
 * Space characters allowed beside or inside an amount. Newlines are excluded on
 * purpose: a price never straddles two lines, but a paragraph break would let
 * unrelated text join up into one match.
 */
const SPACE_CLASS = ' \\u00A0\\u2000-\\u200A\\u202F';
const SPACE = `[${SPACE_CLASS}]`;
/** Switzerland groups with an apostrophe, straight or curly: `1'299.00`. */
const GROUP_SEP = `[,.'’${SPACE_CLASS}]`;

/**
 * Cents: two digits, a dash for none (`49,-`, `50.–`), or two raised digits,
 * which `markedText` tells apart from the rest of the number with `RAISED`.
 */
const CENTS = `(?:[,.](?:\\d{1,2}|[-–—]{1,2})|[${SPACE_CLASS}\\s]*${RAISED}\\d{2})`;

/**
 * Three shapes, tried in order:
 * 1. Indian grouping: 1,49,900 / 12,34,567.89 (two-digit groups above the
 *    first thousand). Must come first: the western pattern would match only
 *    the leading digit and the boundary lookahead would then reject the lot.
 * 2. western grouping: 1,234.56 / 1.234,56 / 1 234,56
 * 3. plain digit run: 746000 / 22000 (common in VND, IDR, KZT…)
 *
 * Up to three decimals so KWD and friends survive; the boundary lookahead
 * below rejects anything longer instead of silently truncating it.
 *
 * The plain run is capped at twelve digits. Past that it is an order number, a
 * hash or an id, and the boundary lookahead turns the overflow into no match at
 * all rather than into a price of ten quintillion.
 */
const AMOUNT =
  '(?:' +
  `\\d{1,2}(?:,\\d{2})+,\\d{3}(?:\\.\\d{1,2})?` +
  `|\\d{1,3}(?:${GROUP_SEP}\\d{3}){1,5}${CENTS}?` +
  `|0[,.]\\d{1,6}` +
  `|\\d{1,12}(?:[,.]\\d{1,3}|${CENTS})?` +
  ')';

/** Behind a sign only: `$.99`. Anywhere else a leading dot is a decimal cut short. */
const SIGNED_AMOUNT = `(?:${AMOUNT}|\\.\\d{2})`;

/**
 * The fourth shape is a price below one unit, and only that: a leading zero,
 * then up to six decimals. `$0.0075 per 1K tokens` and `€0.000015 per unit` are
 * how prorated and per-unit prices are printed, and three decimals matched none
 * of them, so those prices were invisible rather than wrong.
 *
 * The integer branch keeps its three, because a fourth decimal there is what
 * `€1234.5678` is: a rate, a coordinate, a measurement. Both of those already
 * had a rejection test and both still hold.
 *
 * Crypto gets eight, a bitcoin's own minor unit, in a shape of its own so that
 * widening it can never touch a fiat match. The Indian grouping branch is left
 * out: nobody prints lakh of ether.
 */
const CRYPTO_AMOUNT =
  '(?:' +
  `\\d{1,3}(?:${GROUP_SEP}\\d{3}){1,5}(?:[,.]\\d{1,2})?` +
  `|\\d{1,12}(?:[,.]\\d{1,8})?` +
  ')';

function escapeToken(token: string): string {
  // No `/` here: under the `u` flag `\/` is an invalid identity escape.
  return token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Longest first, so `SAR` wins over `SR` and `R$` over `R`.
 *
 * A qualified dollar is printed both ways, `CA$30` and `CA $30`, so the sign is
 * allowed to sit one space from its qualifier. Without that, `CA $30` matched
 * the bare `$` and read as thirty US dollars. The captured token keeps the
 * space; the lookup in `SYMBOL_BY_TOKEN` strips it.
 */
function alternation(specs: SymbolSpec[]): string {
  return specs
    .map((s) => s.token)
    .sort((a, b) => b.length - a.length)
    .map((token) =>
      token.length > 1 && token.endsWith('$')
        ? `${escapeToken(token.slice(0, -1))}${SPACE}?\\$`
        : escapeToken(token)
    )
    .join('|');
}

const CJK_SCALE = `[${Object.keys(CJK_SCALES).join('')}]`;
/** `3万`, and the way both languages write 35,000: `3万5千`, `3만5000`. */
const CJK_AMOUNT = `${AMOUNT}(?:${CJK_SCALE}{1,2}${SPACE}?(?:\\d{1,4}|\\d,\\d{3})(?!\\d))*(?:${CJK_SCALE}{1,2})?`;

/**
 * Letters that would make a match the middle of a word. Japanese, Chinese and
 * Korean put no space between words, so theirs do not: `価格は$20です`.
 */
const CJK_LETTER = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}ー]';
const WORD_LETTER = `(?!${CJK_LETTER})\\p{L}`;

const STARTS = `(?<!${WORD_LETTER}|\\d)`;
/** An amount also refuses to start behind a separator, or on a footnote mark. */
const AMOUNT_STARTS = `(?<!${WORD_LETTER}|[\\d.,${RAISED}]|\\d['’])`;
/** Nothing that continues the number, the word or the scale: `$5m2`, `¥3億5千`. */
const ENDS = `(?!\\d|${CJK_SCALE}|${WORD_LETTER})(?![.,'’]\\d)`;
/** Tax marks France and Belgium glue to the sign: `4,99€TTC`. */
const TAX = '(?=(?:TTC|TVAC|HTVA|HT)(?![\\p{L}\\d]))';

/** `$3 million`, `$25k`, `¥3億`. The space is part of the group. */
const SCALE_AFTER = `(${SPACE}?(?:${SCALE_WORD_ALT})|${SCALE_LETTER_ALT}|${CJK_SCALE}{1,2})?`;
/** `3 millions d'euros`, `3 millones de euros`, `12 k€`. */
const SCALE_BETWEEN =
  `(?:${SPACE}?(${SCALE_WORD_ALT}|${SCALE_SIGN_ALT})(?:${SPACE}(?:d['’]|d[ei]${SPACE}))?)?`;

// Group layout, repeated in `BRANCHES` below:
//   1=tight token, 2=amount, 3=scale | 4=symbol token, 5=amount, 6=scale
//   7=ISO code, 8=amount, 9=scale    | 10=amount, 11=scale, 12=suffix token
//   13=amount with its scales, 14=CJK token | 15=euros, 16=cents
//
// Leading lookbehinds keep a match from starting mid-token. The amount-first
// branch also refuses a leading `.` or `,` so "1.2345 USD" cannot be salvaged
// as "2345 USD". The trailing lookahead refuses a truncated amount, so
// "€1234.5678" yields nothing rather than a wrong €1234.56.
//
// An ISO code gets its own branch because the space matters there: `RM5` and
// `Rp5000` are how those are printed, while a three-letter code glued to digits
// is `CRC32`, `PHP7`, `COP21`. `parseMatch` lets a glued one through when the
// amount cannot be anything but money (`EUR49.99`).
const priceSource = lazy(() => {
  const TIGHT_ALT = alternation(SYMBOLS.filter((s) => s.tight));
  const PREFIX_ALT = alternation(SYMBOLS.filter((s) => s.prefix && !isCode(s)));
  const CODE_ALT = alternation(SYMBOLS.filter((s) => s.prefix && isCode(s)));
  const SUFFIX_ALT = alternation(SYMBOLS.filter((s) => s.suffix));
  const CJK_ALT = [...CJK_SYMBOLS]
    .sort((a, b) => b.token.length - a.token.length)
    .map((s) => (s.not ? `${s.token}(?![${s.not}])` : s.token))
    .join('|');

  return (
    `(?:${STARTS}(${TIGHT_ALT})(${AMOUNT})${SCALE_AFTER}${ENDS}` +
    `|${STARTS}(${PREFIX_ALT})${SPACE}?(${SIGNED_AMOUNT})${SCALE_AFTER}${ENDS}` +
    `|${STARTS}((?:${CODE_ALT})${SPACE}?)(${AMOUNT})${SCALE_AFTER}${ENDS}` +
    `|${AMOUNT_STARTS}(${AMOUNT})${SCALE_BETWEEN}${SPACE}?(${SUFFIX_ALT})(?:${TAX}|${ENDS})` +
    `|(?<!${CJK_SCALE})${AMOUNT_STARTS}(${CJK_AMOUNT})${SPACE}?(${CJK_ALT})(?!\\d)` +
    // `5€50`, unless a second sign says these are two prices side by side.
    `|${AMOUNT_STARTS}(\\d{1,6}|\\d{1,3}(?:${GROUP_SEP}\\d{3})+)€(\\d{2})${ENDS}(?!${SPACE}?€))`
  );
});

const fiatRegex = lazy(() => new RegExp(priceSource(), 'gu'));

/**
 * Group layout continues where the fiat source stopped:
 *   17=glyph, 18=amount | 19=code, 20=amount | 21=amount, 22=token
 *
 * A glyph may touch its digits (`₿0.05`); a ticker may not (`BTC 0.05`), for
 * the same reason `CRC32` and `PHP7` are not prices.
 */
function cryptoSource(): string {
  const glyphs = alternation(CRYPTO_SYMBOLS.filter((s) => !isCode(s)));
  const codes = alternation(CRYPTO_SYMBOLS.filter(isCode));
  const every = alternation(CRYPTO_SYMBOLS);

  return (
    `(?:${STARTS}(${glyphs})${SPACE}?(${CRYPTO_AMOUNT})` +
    `|${STARTS}(${codes})${SPACE}(${CRYPTO_AMOUNT})` +
    `|${AMOUNT_STARTS}(${CRYPTO_AMOUNT})${SPACE}?(${every}))` +
    ENDS
  );
}

/** Where each branch of the two sources keeps its parts. */
const BRANCHES: { token: number; amount: number; scale?: number; side: TokenSide; tight?: boolean }[] = [
  { token: 1, amount: 2, scale: 3, side: 'before', tight: true },
  { token: 4, amount: 5, scale: 6, side: 'before' },
  { token: 7, amount: 8, scale: 9, side: 'before' },
  { token: 12, amount: 10, scale: 11, side: 'after' },
  { token: 14, amount: 13, side: 'after' },
  { token: 17, amount: 18, side: 'before' },
  { token: 19, amount: 20, side: 'before' },
  { token: 22, amount: 21, side: 'after' },
];

/**
 * Two compiled sources rather than one that always carries crypto: a profile
 * with the feature off runs the regex it has always run, over the same pages,
 * at the same cost. The crypto pair is built the first time it is needed and
 * never for anyone else.
 */
const cryptoRegex = lazy(() => new RegExp(`(?:${priceSource()})|(?:${cryptoSource()})`, 'gu'));
let cryptoDetection = false;

/**
 * Called by the content script from the settings it already reads. Detection is
 * a page-facing behaviour, so it follows the switch rather than the permission:
 * a user who turned crypto off keeps a page of `0.05 BTC` unannotated even
 * while the browser still remembers the grant.
 */
export function setCryptoDetection(enabled: boolean): void {
  cryptoDetection = enabled;
}

function priceRegex(): RegExp {
  return cryptoDetection ? cryptoRegex() : fiatRegex();
}

const DIGIT_REGEX = /\d/;

/** Printed the way money is printed: a thousands group, or a full minor unit. */
const PRICE_SHAPED = new RegExp(`(?:[,.]\\d\\d|[,.][-–—]|${RAISED}\\d\\d|${GROUP_SEP}\\d{3})`, 'u');

/** What a page from the currency's own country still has to look like. */
const HOME_AMOUNT = /^\d{2,}$/;

/** Codes glued to a round amount that name nothing else: `USD49`. `EUR40` is a shoe size. */
const GLUED_CODES = new Set(['USD', 'GBP', 'CHF']);

/** Octane ratings, which carry the letters of the Romanian leu. */
const OCTANE = /^(?:[89]\d|10[0-2])$/;

/** `the 2000 Euro` is a championship, and `2024 Euro` too. `1999 Euro` is a price. */
const YEAR = /^(?:19|20)\d\d$/;
const EURO_YEAR = /^20(?:0[48]|1[26]|2[048])$/;
const EURO_GAMES = /^\s(?:under|u-?\d\d|women|finals?|qualif|champion)/i;

/** A currency sign right behind the amount, that belongs to it and not to a next price. */
const signFollows = lazy(() => new RegExp(
  `^${SPACE}?(?:${alternation(SYMBOLS.filter((s) => s.suffix && !isCode(s)))})(?!${SPACE}?\\d)`, 'u'
));

/**
 * What a ticker must not sit next to: a bare run of four digits or more.
 * `ETH 8092` is a Zurich postal code, `XRP 2024` a year, `BTC 10000` a headline
 * number as often as an amount. Anything carrying a separator, and anything
 * short, is left alone: `1,000 USDT`, `BCH 1,299.50`, `500 USDC`, `0.05 BTC`.
 */
const CRYPTO_BARE_INTEGER = /^\d{4,}$/u;

/** Tokens one character away from prose, where a lone digit means noise. */
const NEEDS_TWO_DIGITS = new Set(['R', 'S/', ':-']);

/**
 * Readings that only hold on an amount printed the way money is printed, the
 * same bar `SHAPED_CODES` have to clear: a thousands group, or a full
 * two-digit minor unit.
 *
 * These four letters behind an amount, and a lone `R` not glued to one, are
 * identifiers at least as often as money: "error code 500 KD", "Version 5 RM",
 * "R 2 units". But that is how the Gulf and South African storefronts print
 * their prices, and how Steam and SteamDB list them, so `44.99 SR`, `3.99 KD`,
 * `47.49 QR` and `R 199.50` have to be readable. The shape is what tells the
 * two apart: a code number is round and bare, a price is not.
 */
const SUFFIX_NEEDS_PRICE_SHAPE = new Set(['SR', 'QR', 'KD', 'RM', 'đ']);

/** The same bar on either side, lifted on a page from the country itself. */
const NEEDS_PRICE_SHAPE = new Set(['DH', 'Dh', 'dh', 'lei', 'Lei', 'LEI']);

/** Tokens that count hundredths. */
const CENT_TOKENS = new Set(['¢']);

const STRIPPABLE_SPACE = new RegExp(`[${SPACE_CLASS}]`, 'g');
const GROUP_MARKS = new RegExp(`['’${SPACE_CLASS}]`, 'g');

/**
 * Upper half of a range: a dash, then a bare amount. `%` and `‰` are excluded
 * so "€10-20% off" stays a single price rather than becoming a €10–€20 range.
 */
const RANGE_DASH = `${SPACE}*[-‐‑‒–—~]${SPACE}*`;
const RANGE_AFTER = new RegExp(
  `^${RANGE_DASH}(${AMOUNT})${SCALE_AFTER}(?![\\p{L}\\d%‰])(?!${SPACE}*[%‰])`,
  'u'
);
const RANGE_BEFORE = new RegExp(
  `(?<![\\p{L}\\d.,])(${AMOUNT})(?:${SPACE}?(${SCALE_SIGN_ALT}))?${RANGE_DASH}$`, 'u'
);
/** `1 трлн 460 млрд руб.`: the second scale ends an amount that began before it. */
const scaledBefore = lazy(() => new RegExp(`\\d${SPACE}?(?:${SCALE_WORD_ALT})${SPACE}$`, 'u'));
const RANGE_BETWEEN = new RegExp(`^${RANGE_DASH}$`, 'u');

/**
 * How far from a price the other half of its range is looked for. The longest
 * amount is 27 characters. Reading the whole text instead made a page of
 * prices quadratic: 8,000 of them held the tab for five seconds.
 */
const RANGE_REACH = 64;

/**
 * Currencies whose minor unit is three digits, so `1.234` really is 1.234.
 *
 * Only the dot is affected. Kuwait writes comma thousands and a dot decimal,
 * exactly like the US: `KD 1,250` is a thousand two hundred and fifty dinars,
 * `KD 1.250` is one and a quarter.
 */
const THREE_DECIMAL_CURRENCIES = new Set(['KWD', 'BHD', 'OMR', 'JOD', 'TND', 'LYD']);

/**
 * Same exception, wider reason: `1.005 BTC` is one and a bit, never a thousand
 * and five. It belongs to the dot alone, as it does for the dinar, since a page
 * writing `1,005 USDT` in US notation does mean a thousand.
 */
const isManyDecimal = (code: string): boolean =>
  THREE_DECIMAL_CURRENCIES.has(code) || isCryptoCode(code);

/**
 * What a thousands group has to look like on its left: one to three digits,
 * never a leading zero. `0.001` and `0,001` are thousandths, and reading them
 * as grouping turned a fractional price into 1.
 */
const LEADING_GROUP = /^[1-9]\d{0,2}$/;

export function normalizeAmount(raw: string, code: string): number {
  const raised = raw.indexOf(RAISED);
  if (raised !== -1) {
    return parseFloat(`${raw.slice(0, raised).replace(/\D/g, '')}.${raw.slice(raised + 1)}`);
  }
  // `49,-` has no cents, and says so.
  const s = raw.replace(GROUP_MARKS, '').replace(/[.,][-–—]+$/, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  if (lastComma === -1 && lastDot === -1) return parseFloat(s);

  // Both separators present: the rightmost one is the decimal point, unless it
  // is followed by three digits, in which case both are thousands separators.
  // A three-decimal currency is the exception, since `1,250.500` is its normal
  // way of printing a price and not a grouped 1250500.
  if (lastComma !== -1 && lastDot !== -1) {
    const decimalIndex = Math.max(lastComma, lastDot);
    const minorUnit = s[decimalIndex] === '.' && isManyDecimal(code);
    if (s.length - decimalIndex - 1 === 3 && !minorUnit) {
      return parseFloat(s.replace(/[,.]/g, ''));
    }
    const integerPart = s.slice(0, decimalIndex).replace(/[,.]/g, '');
    return parseFloat(`${integerPart}.${s.slice(decimalIndex + 1)}`);
  }

  // A single kind of separator. Repeated means grouping (1.234.567). Otherwise
  // the digit count decides: three digits is a thousands separator (3,500 →
  // 3500) when what precedes it can be a group at all.
  const separator = lastComma !== -1 ? ',' : '.';
  const separatorCount = s.split(separator).length - 1;
  const separatorIndex = Math.max(lastComma, lastDot);
  const digitsAfter = s.length - separatorIndex - 1;
  const minorUnit = separator === '.' && isManyDecimal(code);

  if (separatorCount > 1) return parseFloat(s.split(separator).join(''));
  if (digitsAfter === 3 && !minorUnit && LEADING_GROUP.test(s.slice(0, separatorIndex))) {
    return parseFloat(s.split(separator).join(''));
  }
  return parseFloat(s.replace(separator, '.'));
}

/** Where the currency token sat, which decides which way a range can extend. */
type TokenSide = 'before' | 'after';

interface RawMatch {
  price: DetectedPrice;
  side: TokenSide;
  /** Set for `$`, `kr` and `¥`, the tokens that do not say which currency they are. */
  family: Family | null;
  /** The currency was printed beside the token: `$49 CAD`, `CAD $49`. */
  written: boolean;
  /** What the printed amount was multiplied by: a million in `$3 million`. */
  scale: number;
}

/** What the text sits in, as far as reading it goes. */
interface ReadOptions {
  textSource?: 'full' | 'direct';
  resolve?: TokenResolver;
  /** Program code, where `$1` is an argument: only an amount shaped like money counts. */
  code?: boolean;
}

/** `3만5000` is 35,000: every scale covers the digits in front of it. */
const CJK_PART = new RegExp(`(${AMOUNT})(${CJK_SCALE}*)`, 'gu');

function cjkAmount(raw: string, code: string): number {
  let total = 0;
  for (const [, digits, scales] of raw.matchAll(CJK_PART)) {
    total += normalizeAmount(digits, code) * (scaleFactor(scales, code) ?? 1);
  }
  return total;
}

/** `1.1 × 1e9` without the binary tail. */
const scaled = (amount: number, factor: number): number =>
  factor === 1 ? amount : Number((amount * factor).toPrecision(12));

/**
 * Three digits behind a lone separator are thousands in `$1,234` and decimals
 * in `$1.234 billion`: nobody groups an amount and then scales it by a word
 * chosen to keep it short. Which separator is the decimal follows the word.
 */
export function scaledAmount(
  raw: string, code: string, word: string, factor: number,
  decimal = DOT_DECIMAL_SCALE.test(word) ? '.' : ','
): number {
  const lone = /^(\d{1,3})([.,])(\d{3})$/.exec(raw);
  const amount = lone && lone[2] === decimal
    ? parseFloat(`${lone[1]}.${lone[3]}`)
    : normalizeAmount(raw, code);
  return scaled(amount, factor);
}

/**
 * `$49 CAD` and `CAD $49`: the page wrote the currency out, next to a token
 * that could not say it alone. Only a code of the token's own family counts,
 * so `$49 EUR` stays a dollar price with a stray word beside it.
 */
const CODE_AFTER = new RegExp(`^${SPACE}?([A-Z]{3})(?![\\p{L}\\d])`, 'u');
const CODE_BEFORE = new RegExp(`(?<![\\p{L}\\d])([A-Z]{3})${SPACE}?$`, 'u');

function writtenCode(
  input: string,
  start: number,
  end: number,
  family: Family
): { code: string; start: number; end: number } | null {
  const after = CODE_AFTER.exec(input.slice(end, end + 8));
  if (after && FAMILY_CODES[family].includes(after[1])) {
    return { code: after[1], start, end: end + after[0].length };
  }
  const before = CODE_BEFORE.exec(input.slice(Math.max(0, start - 8), start));
  if (before && FAMILY_CODES[family].includes(before[1])) {
    return { code: before[1], start: start - before[0].length, end };
  }
  return null;
}

/**
 * One regex match as a price, or the index to read on from when it is not one.
 *
 * A refusal must not swallow what follows: in `TOP 10 €` the refused `TOP 10`
 * holds the amount of the real price.
 */
function parseMatch(match: RegExpExecArray, options: ReadOptions): RawMatch | number {
  const { input, index } = match;
  const whole = index + match[0].length;

  let side: TokenSide = 'after';
  let token = '€';
  let rawAmount = '';
  let scaleText = '';
  // Only the first branch is the one that requires the token to touch the
  // digits, and `R` is the only token that reads differently either way.
  let tight = false;
  const cents = match[16];
  if (cents) {
    rawAmount = `${match[15]}.${cents}`;
  } else {
    const branch = BRANCHES.find((b) => match[b.token]);
    if (!branch) return whole;
    token = match[branch.token];
    rawAmount = match[branch.amount];
    scaleText = (branch.scale && match[branch.scale]) || '';
    side = branch.side;
    tight = branch.tight ?? false;
  }
  /** Past the first half of the match, whichever it is. */
  const refused = index + (side === 'before' ? token.trimEnd().length : rawAmount.length);

  // `CA $30` captures the space the alternation allowed inside the token.
  const name = token.replace(STRIPPABLE_SPACE, '');
  const spec = SYMBOL_BY_TOKEN.get(name);
  if (!spec) return refused;

  // A minus sign in front is a discount line, and converting it to a positive
  // amount says the opposite of what the page says. A dash between two digits
  // is a range and stays allowed.
  const sign = input[index - 1];
  if ((sign === '-' || sign === '−') && !/\d/.test(input[index - 2] ?? '')) return whole;

  // `$`, `kr` and `¥` mean different currencies in different markets. A code
  // printed beside the token settles it; otherwise the page resolves it, and
  // without a resolver the historical default stands.
  const { resolve } = options;
  const family = familyOfToken(name);

  // A scale these letters cannot be here (`$5 mil`, `€5 cr`) is a word behind
  // the price, not a part of it.
  const word = scaleText.trim();
  const factor = word ? scaleFactor(word, spec.code) : 1;
  // `$5 mil` is five million in slang, and five is wrong whoever wrote it.
  if (factor === null && (side === 'after' || /^mil$/i.test(word))) return refused;
  if (word && side === 'after' && scaledBefore().test(input.slice(Math.max(0, index - 16), index))) return whole;
  const matchedEnd = factor === null ? whole - scaleText.length : whole;

  const qualified = side === 'after' ? qualifiedCode(name, input.slice(whole, whole + 24)) : undefined;
  if (qualified?.code === null) return whole;
  const written = qualified?.code
    ? { code: qualified.code, start: index, end: whole + qualified.length }
    : family ? writtenCode(input, index, matchedEnd, family) : null;
  const currencyCode = written?.code ?? (resolve ? resolve(name, spec.code) : spec.code);

  const shaped = PRICE_SHAPED.test(rawAmount) || (word !== '' && factor !== null);
  const atHome = resolve?.home === currencyCode && HOME_AMOUNT.test(rawAmount);

  // `TV 4K € 499`: a sign held apart from the letter by a space, with a number
  // behind it, belongs to that number.
  if (/^[kKM]$/.test(word) && side === 'after' &&
      /\s$/.test(input.slice(index, whole - token.length)) &&
      /^\s?\d/.test(input.slice(whole, whole + 2))) return refused;

  if (isCode(spec)) {
    if (HOME_ONLY_CODES.has(name) && resolve?.home !== name) return refused;
    // These codes are ordinary words or version numbers far more often than
    // money: "Requires PHP 8", "TRY 100 TIMES", "COP 21". A real price in one of
    // them is printed like a price, grouped or with a full minor unit.
    if (SHAPED_CODES.has(name)) {
      const round = side === 'after' && ROUND_SUFFIX_CODES.has(name) &&
        /^\d{2,}$/.test(rawAmount) && !(name === 'RON' && OCTANE.test(rawAmount));
      // One letter is not enough of a shape for a word: `TRY 4K FOR FREE`.
      const letter = word.length === 1 && !PRICE_SHAPED.test(rawAmount);
      if ((!shaped || letter) && !atHome && !round) return refused;
      // `GEL 12,50 €` is a shower gel, and the euros are the price.
      if (side === 'before' && signFollows().test(input.slice(matchedEnd, matchedEnd + 12))) return refused;
    }
    const glued = side === 'before' && !/\s$/.test(token) && !isCryptoCode(name);
    if (glued && (SHAPED_CODES.has(name) || !(shaped || GLUED_CODES.has(name)))) return refused;

    // A ticker next to a long round integer is an address, a postal code or an
    // identifier far more often than a price: "ETH 8092" is Zurich. A crypto
    // amount that is really a price either carries a separator or is small.
    if (isCryptoCode(name) && CRYPTO_BARE_INTEGER.test(rawAmount)) return refused;
  } else {
    // One digit behind a token this short is an identifier: "R2-D2", "Model S/ 3".
    // A real R5 loses out, which is rarer than the noise the rule keeps out.
    if (NEEDS_TWO_DIGITS.has(name) && /^\d$/.test(rawAmount)) return refused;
    // The looser readings, and only those: a letter pair behind the amount, or an
    // `R` that let go of its digits. Both stay off anything not shaped like money.
    const loose = NEEDS_PRICE_SHAPE.has(name) ||
      (side === 'after' ? SUFFIX_NEEDS_PRICE_SHAPE.has(name) : name === 'R' && !tight);
    if (loose && !shaped && !atHome) return refused;
    if (options.code && !shaped) return refused;
    // `the 3 Rs`
    if (name === 'Rs' && side === 'after' && /^\d$/.test(rawAmount)) return refused;
    if (/^Euros?$/.test(name) && YEAR.test(rawAmount) && (EURO_YEAR.test(rawAmount) ||
        EURO_GAMES.test(input.slice(whole, whole + 12)) ||
        /\bthe\s$/i.test(input.slice(Math.max(0, index - 5), index)))) return refused;
    // `2025 CFA exam`, which a page from West Africa would mean as money.
    if (name === 'CFA' && /^20[1-4]\d$/.test(rawAmount) && !atHome) return refused;
    // `see you at 10:-)`
    if (name === ':-' && /[()DPp|/\\]/.test(input[whole] ?? '')) return refused;
  }

  const start = written?.start ?? index;
  const end = written?.end ?? matchedEnd;
  // A reading the user locked is theirs, not a guess to warn about.
  const locked = resolve?.locked?.has(name) ?? false;

  let amount = match[14]
    ? cjkAmount(rawAmount, currencyCode)
    : word && factor
      // `12,345 millions d'euros`: the word is English as well, the elision is not.
      ? scaledAmount(rawAmount, currencyCode, word, factor, /\sd(?:e\s|['’])/.test(match[0]) ? ',' : undefined)
      : normalizeAmount(rawAmount, currencyCode);
  if (CENT_TOKENS.has(name)) amount /= 100;
  if (!Number.isFinite(amount) || amount <= 0) return refused;

  return {
    side,
    family,
    written: written !== null,
    scale: factor ?? 1,
    price: {
      amount,
      currencyCode,
      matchedText: input.slice(start, end),
      matchStart: start,
      matchEnd: end,
      textSource: options.textSource,
      // Only when the page actually changed the reading: a `$` on a .ca domain,
      // not every `$` in existence. The tooltip says so, and a claim that fires
      // on every price is a claim nobody reads.
      ...(currencyCode !== spec.code && !written && !locked ? { inferred: true } : {}),
    },
  };
}

/**
 * Turns two prices, or a price and a bare number, into one range.
 *
 * "€10 – €20" arrives as two complete matches; "€10-20" and "10-20 kr" arrive
 * as one match plus a loose number on the side the token is not on. Both are
 * merged in place so the hitbox still covers the whole printed range.
 */
function mergeRanges(text: string, matches: RawMatch[]): DetectedPrice[] {
  const out: DetectedPrice[] = [];
  // A merged range swallows text a later match already claimed: "€10-20 USD"
  // produced the range and then 20 USD again, so two hitboxes overlapped and
  // the second one won.
  let claimedUntil = 0;

  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    const price = current.price;
    const start = price.matchStart!;
    const end = price.matchEnd!;

    if (start < claimedUntil) continue;

    // Two full matches with nothing but a dash between them. `$10 – $20 CAD`
    // writes the code once for both ends, so the upper one lends it.
    const next = matches[i + 1];
    const lends = next?.written && !current.written && current.family === next.family;
    if (next && next.price.matchStart! - end <= RANGE_REACH &&
        (next.price.currencyCode === price.currencyCode || lends)) {
      const between = text.slice(end, next.price.matchStart!);
      if (RANGE_BETWEEN.test(between) && next.price.amount > price.amount) {
        // `$5–$10 million`: the scale was printed once, for both.
        const lower = current.scale === 1 && next.scale > 1 && price.amount * next.scale < next.price.amount
          ? scaled(price.amount, next.scale)
          : price.amount;
        const currency = lends
          ? { currencyCode: next.price.currencyCode, inferred: next.price.inferred }
          : {};
        out.push({
          ...price, ...currency, amount: lower, amountMax: next.price.amount, matchEnd: next.price.matchEnd,
        });
        i++;
        continue;
      }
    }

    // A bare number on the far side of the token: "€10-20", "10-20 kr". Looked
    // for within reach only, and a match that touches the edge of what was
    // looked at is a number cut in two, not the end of a range.
    if (current.side === 'before') {
      const near = text.slice(end, end + RANGE_REACH);
      const tail = RANGE_AFTER.exec(near);
      if (tail && (tail[0].length < near.length || end + near.length === text.length)) {
        const word = tail[2]?.trim() ?? '';
        const factor = word ? scaleFactor(word, price.currencyCode) ?? 1 : 1;
        const max = word
          ? scaledAmount(tail[1], price.currencyCode, word, factor)
          : normalizeAmount(tail[1], price.currencyCode);
        // `$5-10 million` is five million to ten.
        const lower = current.scale === 1 && price.amount * factor < max
          ? scaled(price.amount, factor)
          : price.amount;
        if (Number.isFinite(max) && max > lower) {
          claimedUntil = end + tail[0].length;
          out.push({ ...price, amount: lower, amountMax: max, matchEnd: claimedUntil });
          continue;
        }
      }
    } else {
      const from = Math.max(0, start - RANGE_REACH);
      const head = RANGE_BEFORE.exec(text.slice(from, start));
      if (head && (head.index > 0 || from === 0)) {
        const factor = head[2] ? scaleFactor(head[2], price.currencyCode) ?? 1 : current.scale;
        const min = scaled(normalizeAmount(head[1], price.currencyCode), factor);
        if (Number.isFinite(min) && min > 0 && min < price.amount) {
          out.push({
            ...price,
            amount: min,
            amountMax: price.amount,
            matchStart: start - head[0].length,
          });
          continue;
        }
      }
    }

    out.push(price);
  }

  return out;
}

/** Text read to tell whether an annotated container prints a price itself. */
const PRINTED_REACH = 2000;

function printsPrice(container: Element): boolean {
  const glued = (container.textContent ?? '').slice(0, PRINTED_REACH);
  if (!DIGIT_REGEX.test(glued)) return false;
  // Both readings: `<i>$</i><b>79</b>` is a price only when glued, and
  // `<h3>Lamp</h3><b>$79</b>` only when not.
  if (readAll(glued, {}).length) return true;
  const apart = collectSegments(container, false).map((s) => s.node.data).join('\n');
  return readAll(apart.slice(0, PRINTED_REACH), {}).length > 0;
}

/**
 * Reads schema.org and data-* annotations, which beat any regex when present.
 *
 * A currency alone (`data-currency="CAD"` on a card printing `$79.00`) prices
 * nothing, and still says which dollar that is.
 */
function trySemanticDetection(element: Element): DetectedPrice | { currencyCode: string } | null {
  let el: Element | null = element;
  let rawAmount: string | null = null;
  let currencyCode: string | null = null;

  const readValue = (target: Element): string =>
    (target.getAttribute('content') ?? target.textContent ?? '').trim();
  /** One contains the other: the price annotates this element, not a distant one. */
  const inLine = (node: Element): boolean => element.contains(node) || node.contains(element);
  const digitsOnly = (value: string): string | null =>
    value.replace(/[^\d.,]/g, '') || null;

  /**
   * Whether the hovered element is itself part of the annotation, rather than
   * merely something an itemscope happens to contain. Only then may the
   * itemscope below be searched.
   */
  let annotated = false;
  /** A `data-price` was left to the text it sits on. */
  let printed = false;

  for (let depth = 0; depth < 6 && el; depth++, el = el.parentElement) {
    if (el.hasAttribute('itemprop')) {
      const prop = el.getAttribute('itemprop');
      if (prop === 'price' || prop === 'priceCurrency') annotated = true;
      if (prop === 'price' && rawAmount === null) rawAmount = digitsOnly(readValue(el));
      if (prop === 'priceCurrency' && currencyCode === null) {
        currencyCode = readValue(el).toUpperCase();
      }
    }

    // Real schema.org markup puts price and priceCurrency side by side inside an
    // itemscope, not on the same node and not on an ancestor of each other:
    //   <div itemscope><meta itemprop="priceCurrency" content="JPY">
    //                  <span itemprop="price" content="24800">…</span></div>
    // Walking ancestors alone therefore finds one half and never the other.
    // The lookup is scoped to the itemscope container so it stays cheap.
    // Two conditions, and the first one is the whole point. An itemscope can be
    // the entire page: SteamDB puts one on <body> with a single <meta
    // itemprop="price"> for the app. Searching it for anything hovered under it
    // priced the whole page, so the empty margin beside a heading reported the
    // game's cost in a currency nothing on screen was written in. The element
    // has to carry part of the annotation itself to be allowed to complete it,
    // which is what an element that merely sits inside the scope does not do.
    //
    // Then the amount has to sit on the element's own line of descent, since a
    // page-wide scope holds annotations for things far away from it. The
    // currency is deliberately not held to that rule: real markup puts it in a
    // sibling <meta>, and a currency alone cannot invent a price.
    if (annotated && el.hasAttribute('itemscope')) {
      if (rawAmount === null) {
        const node = el.querySelector('[itemprop="price"]');
        if (node && inLine(node)) rawAmount = digitsOnly(readValue(node));
      }
      if (currencyCode === null) {
        const node = el.querySelector('[itemprop="priceCurrency"]');
        if (node) currencyCode = readValue(node).toUpperCase();
      }
    }

    // A card that carries `data-price` and prints its price has said it twice,
    // and the printed one is what the user reads: the attribute can be cents
    // (`data-price="7900"` under $79.00), and it priced the card's title too.
    if (el.hasAttribute('data-price') && rawAmount === null) {
      if (printsPrice(el)) printed = true;
      else rawAmount = digitsOnly(el.getAttribute('data-price') ?? '');
    }
    if (el.hasAttribute('data-currency') && currencyCode === null) {
      const value = el.getAttribute('data-currency');
      if (value) currencyCode = value.trim().toUpperCase();
    }

    if (rawAmount !== null && currencyCode !== null) break;
  }

  // A currency we cannot convert (loyalty points, "CREDITS") is not a price.
  if (currencyCode === null || !CURRENCY_BY_CODE.has(currencyCode)) return null;
  if (rawAmount === null) return printed ? { currencyCode } : null;

  const amount = normalizeAmount(rawAmount, currencyCode);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  return { amount, currencyCode };
}

function readAll(text: string, options: ReadOptions): DetectedPrice[] {
  // Every branch of `priceSource` requires a digit, so text without one cannot
  // match. Skipping the scan turns a 160 µs hover over a paragraph into 0.1 µs,
  // and most of the text on a page has no digit in it at all.
  if (!DIGIT_REGEX.test(text)) return [];

  const raw: RawMatch[] = [];
  const regex = priceRegex();
  regex.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const parsed = parseMatch(match, options);
    if (typeof parsed === 'number') { regex.lastIndex = parsed; continue; }
    raw.push(parsed);
    regex.lastIndex = Math.max(match.index + 1, Math.min(regex.lastIndex, parsed.price.matchEnd!));
  }
  if (!raw.length) return [];
  return mergeRanges(text, raw).map((price) => ({
    ...price,
    matchedText: text.slice(price.matchStart, price.matchEnd),
  }));
}

/** Anything `trySemanticDetection` could possibly read. */
const SEMANTIC_SELECTOR = '[itemprop],[itemscope],[data-price],[data-currency]';

/** Program text: the elements made for it, and the editors that draw their own. */
const CODE_SELECTOR =
  'code,pre,kbd,samp,tt,.hljs,.blob-code,.react-code-text,.cm-editor,.CodeMirror,.monaco-editor';

/** Reads `$` as the currency the markup names, unless the user chose one. */
function declaredReader(code: string, resolve?: TokenResolver): TokenResolver {
  const family = familyOfCode(code);
  const read = (token: string, fallback: string): string =>
    family && familyOfToken(token) === family && !resolve?.locked?.has(token)
      ? code
      : resolve?.(token, fallback) ?? fallback;
  return Object.assign(read, { locked: resolve?.locked, home: resolve?.home });
}

export function detectPricesFromElement(element: Element, resolve?: TokenResolver): DetectedPrice[] {
  try {
    // One native selector match beats walking six ancestors and asking each of
    // them for four attributes, and the vast majority of pages carry none of
    // this markup at all.
    let reader = resolve;
    if (element.closest(SEMANTIC_SELECTOR)) {
      const semantic = trySemanticDetection(element);
      if (semantic && 'amount' in semantic) return [semantic];
      if (semantic) reader = declaredReader(semantic.currencyCode, resolve);
    }

    const fullText = element.textContent ?? '';
    // Non-leaf elements with short content are likely price containers (Steam, Amazon…)
    // so use full textContent: nested prices are found, hitboxes handle precision.
    // Long elements use their direct text to avoid matching entire paragraphs.
    const leaf = element.childElementCount === 0;
    const textSource = leaf || fullText.trim().length <= 150 ? 'full' : 'direct';
    if (!DIGIT_REGEX.test(fullText)) return [];

    const options: ReadOptions = {
      textSource,
      resolve: reader,
      code: element.closest(CODE_SELECTOR) !== null,
    };
    if (leaf) return readAll(fullText, options);

    const { text, marks } = markedText(collectSegments(element, textSource === 'direct'));
    const prices = readAll(text, options);
    if (!marks.length) return prices;
    return prices.map((price) => ({
      ...price,
      matchedText: price.matchedText?.replaceAll(RAISED, ''),
      matchStart: unmark(price.matchStart!, marks),
      matchEnd: unmark(price.matchEnd!, marks),
    }));
  } catch {
    return [];
  }
}

export function detectPriceFromText(text: string, resolve?: TokenResolver): DetectedPrice | null {
  try {
    return readAll(text.trim(), { resolve })[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * How many prices a text writes in each currency without leaving room for
 * doubt: `CDN$ 54.99`, `CAD 54.99`, `$49 CAD`. A bare `$`, `kr` or `¥` is not
 * counted, since reading it is the question these counts help answer.
 */
export function writtenCurrencyCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  if (!DIGIT_REGEX.test(text)) return counts;
  for (const match of text.matchAll(fiatRegex())) {
    const parsed = parseMatch(match, {});
    if (typeof parsed === 'number' || (parsed.family && !parsed.written)) continue;
    const code = parsed.price.currencyCode;
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return counts;
}

/** Exposed for tests: the exact text a detector run would match. */
export function detectAllFromText(text: string, resolve?: TokenResolver): DetectedPrice[] {
  return readAll(text, { textSource: 'full', resolve });
}
