import { CRYPTO_ASSETS, isCryptoCode } from './crypto';
import { CURRENCIES, CURRENCY_BY_CODE } from './currencies';
import { detectPriceFromText, normalizeAmount, scaledAmount } from './detector';
import { isScaleWord, scaleFactor, SYMBOL_BY_TOKEN } from './tokens';
import type { DetectedPrice } from './types';

/**
 * The popup's search box is also its calculator, so it has to tell
 * "swiss" (filter the list) from "20 chf" (convert) from "20 chf jpy"
 * (convert into exactly one currency).
 */

/** Words skipped when deriving aliases: geography that belongs to many names. */
const GENERIC_WORDS = new Set([
  'us', 'uk', 'new', 'south', 'north', 'east', 'west', 'hong', 'kong',
  'saudi', 'united', 'arab', 'emirates', 'costa', 'rica', 'de', 'and',
]);

/** Names nobody would derive from the official ISO wording. */
const INFORMAL: [string, string][] = [
  ['dol', 'USD'], ['buck', 'USD'], ['bucks', 'USD'],
  ['rouble', 'RUB'], ['roubles', 'RUB'],
  ['sterling', 'GBP'], ['quid', 'GBP'],
  ['rmb', 'CNY'], ['renminbi', 'CNY'],
  ['reais', 'BRL'],
  ['hryvnia', 'UAH'], ['hry', 'UAH'],
  ['euros', 'EUR'],
];

export const CURRENCY_ALIASES: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const currency of CURRENCIES) {
    map.set(currency.code.toLowerCase(), currency.code);
    for (const word of currency.name.toLowerCase().split(/\s+/)) {
      if (word.length > 2 && !GENERIC_WORDS.has(word) && !map.has(word)) {
        map.set(word, currency.code);
        if (!word.endsWith('s')) map.set(`${word}s`, currency.code); // naive plural
      }
    }
  }
  for (const [alias, code] of INFORMAL) if (!map.has(alias)) map.set(alias, code);
  return map;
})();

/**
 * Tickers and single-word names. Fiat keeps every word it already had: `sol`
 * stays the Peruvian sol, as it does on a page, and Solana is typed `solana`.
 */
export const CRYPTO_ALIASES: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  const add = (alias: string, code: string): void => {
    if (!CURRENCY_ALIASES.has(alias) && !CURRENCY_BY_CODE.has(alias.toUpperCase()) && !map.has(alias)) {
      map.set(alias, code);
    }
  };
  for (const asset of CRYPTO_ASSETS) {
    add(asset.code.toLowerCase(), asset.code);
    if (!/\s/.test(asset.name)) add(asset.name.toLowerCase(), asset.code);
  }
  add('ether', 'ETH');
  add('bitcoins', 'BTC');
  return map;
})();

/** `crypto`: whether crypto names count, which is whether they can be priced. */
export function resolveCurrencyCode(token: string, crypto = false): string | null {
  const normalized = token.trim().toLowerCase();
  if (!normalized) return null;

  const alias = CURRENCY_ALIASES.get(normalized);
  if (alias) return alias;

  const upper = normalized.toUpperCase();
  if (CURRENCY_BY_CODE.has(upper)) return upper;
  return crypto ? CRYPTO_ALIASES.get(normalized) ?? null : null;
}

export interface ParsedQuery {
  /** Set when the query reads as an amount to convert. */
  price: DetectedPrice | null;
  /** Set when the query named exactly one destination currency. */
  targetCode: string | null;
  /** Set when the query is plain text to filter the currency list with. */
  filter: string;
}

/** What stands between two currencies: `100 usd to eur`, `100 usd → eur`. */
const ARROWS = /->|=>|[→⇒=>]/g;
const CONNECTORS = new Set([
  '=', 'to', 'in', 'into', 'as', 'en', 'vers', 'à', 'a', 'al', 'em', 'para', 'nach', 'zu', 'auf',
  'に', 'を', '到', '换', '换成', '兑', '兑换',
]);

/** `100usd` and `€20` are two things to read, whatever the spacing. */
const PIECE = /\d[\d.,'’]*|[^\d\s]+/gu;

const SINGULAR = (word: string): string => word.toLowerCase().replace(/s$/, '');

/** `canadian dollars` is one currency said in two words, not CAD into USD. */
function describes(word: string, code: string): boolean {
  const name = CURRENCY_BY_CODE.get(code)?.name.toLowerCase().split(/\s+/) ?? [];
  return name.some((part) => SINGULAR(part) === SINGULAR(word));
}

interface Request {
  amount: string;
  scale: string;
  /** Currencies in the order they were typed. */
  codes: string[];
  /** A connector came before any currency: `100 to usd` starts from the base. */
  fromBase: boolean;
}

/** Reads the query as an amount and one or two currencies, or gives up on it. */
function readRequest(query: string, crypto?: boolean): Request | null {
  const out: Request = { amount: '', scale: '', codes: [], fromBase: false };
  let last: 'amount' | 'scale' | 'word' | 'connector' | null = null;

  for (const piece of query.replace(ARROWS, ' = ').match(PIECE) ?? []) {
    if (/^\d/.test(piece)) {
      // `1 234,56` is one amount; a second number after a word is something else.
      if (out.amount && last !== 'amount') return null;
      out.amount += piece;
      last = 'amount';
      continue;
    }
    if (last === 'amount' && !out.scale && isScaleWord(piece)) {
      out.scale = piece;
      last = 'scale';
      continue;
    }
    if (CONNECTORS.has(piece.toLowerCase())) {
      if (!out.codes.length) out.fromBase = true;
      last = 'connector';
      continue;
    }
    const previous = out.codes.at(-1);
    if (last === 'word' && previous && describes(piece, previous)) continue;
    const symbol = SYMBOL_BY_TOKEN.get(piece)?.code;
    const code = resolveCurrencyCode(piece, crypto) ??
      (symbol && (crypto || !isCryptoCode(symbol)) ? symbol : null);
    if (!code) {
      if (GENERIC_WORDS.has(piece.toLowerCase())) continue;
      return null;
    }
    out.codes.push(code);
    last = 'word';
  }
  return out.amount && out.codes.length <= 2 ? out : null;
}

/**
 * The page detector is not asked. Its rules tell a price from a postcode or a
 * petrol (`ETH 8092`, `RON 95`), and neither question arises when the user
 * typed the code in a converter.
 */
function readAmount({ amount, scale }: Request, code: string): DetectedPrice | null {
  const factor = scale ? scaleFactor(scale, code) : null;
  if (scale && !factor) return null;
  const value = factor ? scaledAmount(amount, code, scale, factor) : normalizeAmount(amount, code);
  return Number.isFinite(value) && value > 0 && value < 1e15 ? { amount: value, currencyCode: code } : null;
}

export interface QueryOptions {
  /** Crypto names and tickers count. Only true when a crypto rate can be had. */
  crypto?: boolean;
}

export function parseQuery(raw: string, baseCurrency?: string, options: QueryOptions = {}): ParsedQuery {
  const query = raw.trim();
  if (!query) return { price: null, targetCode: null, filter: '' };

  const request = readRequest(query, options.crypto);
  if (request) {
    // A bare number means "this many of my own currency", the most common
    // thing anyone types into a converter, and it used to filter the list to
    // nothing at all.
    const own = !request.codes.length || (request.fromBase && request.codes.length === 1);
    const [source, target] = own ? [baseCurrency, request.codes[0]] : request.codes;
    const price = source ? readAmount(request, source) : null;
    // "20 chf swiss" names the same currency twice, which is a source with no
    // destination rather than a conversion.
    if (price) return { price, targetCode: target && target !== source ? target : null, filter: '' };
  }

  // A range, or a price pasted with the words around it.
  const direct = detectPriceFromText(query);
  if (direct) return { price: direct, targetCode: null, filter: '' };

  return { price: null, targetCode: null, filter: query.toLowerCase() };
}
