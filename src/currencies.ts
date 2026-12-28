import { CRYPTO_ASSETS } from './crypto';
import type { Currency } from './types';

/** `RO` → `🇷🇴`. An empty country is a currency shared by several: a neutral sign. */
const flagOf = (country: string): string =>
  country
    ? String.fromCodePoint(...[...country].map((letter) => letter.charCodeAt(0) + 0x1f1a5))
    : '¤';

/**
 * Every other currency in circulation the rate source prices, code, country and
 * name. Left out: withdrawn ones (HRK, BGN, ANG, SLL, ZWL), accounting units
 * (XDR, CLF), offshore yuan (CNH), and the unofficial codes the source invents
 * for island pounds and krónur (GGP, FOK...).
 */
const MORE_CURRENCIES: Currency[] = (
[
  ['AFN', 'AF', 'Afghan Afghani'],
  ['ALL', 'AL', 'Albanian Lek'],
  ['AMD', 'AM', 'Armenian Dram'],
  ['AOA', 'AO', 'Angolan Kwanza'],
  ['ARS', 'AR', 'Argentine Peso'],
  ['AWG', 'AW', 'Aruban Florin'],
  ['AZN', 'AZ', 'Azerbaijani Manat'],
  ['BAM', 'BA', 'Bosnian Convertible Mark'],
  ['BBD', 'BB', 'Barbadian Dollar'],
  ['BDT', 'BD', 'Bangladeshi Taka'],
  ['BHD', 'BH', 'Bahraini Dinar'],
  ['BIF', 'BI', 'Burundian Franc'],
  ['BMD', 'BM', 'Bermudan Dollar'],
  ['BND', 'BN', 'Brunei Dollar'],
  ['BOB', 'BO', 'Bolivian Boliviano'],
  ['BSD', 'BS', 'Bahamian Dollar'],
  ['BTN', 'BT', 'Bhutanese Ngultrum'],
  ['BWP', 'BW', 'Botswanan Pula'],
  ['BYN', 'BY', 'Belarusian Ruble'],
  ['BZD', 'BZ', 'Belize Dollar'],
  ['CDF', 'CD', 'Congolese Franc'],
  ['CUP', 'CU', 'Cuban Peso'],
  ['CVE', 'CV', 'Cape Verdean Escudo'],
  ['DJF', 'DJ', 'Djiboutian Franc'],
  ['DOP', 'DO', 'Dominican Peso'],
  ['DZD', 'DZ', 'Algerian Dinar'],
  ['EGP', 'EG', 'Egyptian Pound'],
  ['ERN', 'ER', 'Eritrean Nakfa'],
  ['ETB', 'ET', 'Ethiopian Birr'],
  ['FJD', 'FJ', 'Fijian Dollar'],
  ['FKP', 'FK', 'Falkland Islands Pound'],
  ['GEL', 'GE', 'Georgian Lari'],
  ['GHS', 'GH', 'Ghanaian Cedi'],
  ['GIP', 'GI', 'Gibraltar Pound'],
  ['GMD', 'GM', 'Gambian Dalasi'],
  ['GNF', 'GN', 'Guinean Franc'],
  ['GTQ', 'GT', 'Guatemalan Quetzal'],
  ['GYD', 'GY', 'Guyanese Dollar'],
  ['HNL', 'HN', 'Honduran Lempira'],
  ['HTG', 'HT', 'Haitian Gourde'],
  ['IQD', 'IQ', 'Iraqi Dinar'],
  ['IRR', 'IR', 'Iranian Rial'],
  ['JMD', 'JM', 'Jamaican Dollar'],
  ['JOD', 'JO', 'Jordanian Dinar'],
  ['KES', 'KE', 'Kenyan Shilling'],
  ['KGS', 'KG', 'Kyrgyz Som'],
  ['KHR', 'KH', 'Cambodian Riel'],
  ['KMF', 'KM', 'Comorian Franc'],
  ['KYD', 'KY', 'Cayman Islands Dollar'],
  ['LAK', 'LA', 'Lao Kip'],
  ['LBP', 'LB', 'Lebanese Pound'],
  ['LKR', 'LK', 'Sri Lankan Rupee'],
  ['LRD', 'LR', 'Liberian Dollar'],
  ['LSL', 'LS', 'Lesotho Loti'],
  ['LYD', 'LY', 'Libyan Dinar'],
  ['MAD', 'MA', 'Moroccan Dirham'],
  ['MDL', 'MD', 'Moldovan Leu'],
  ['MGA', 'MG', 'Malagasy Ariary'],
  ['MKD', 'MK', 'Macedonian Denar'],
  ['MMK', 'MM', 'Myanmar Kyat'],
  ['MNT', 'MN', 'Mongolian Tugrik'],
  ['MOP', 'MO', 'Macanese Pataca'],
  ['MRU', 'MR', 'Mauritanian Ouguiya'],
  ['MUR', 'MU', 'Mauritian Rupee'],
  ['MVR', 'MV', 'Maldivian Rufiyaa'],
  ['MWK', 'MW', 'Malawian Kwacha'],
  ['MZN', 'MZ', 'Mozambican Metical'],
  ['NAD', 'NA', 'Namibian Dollar'],
  ['NIO', 'NI', 'Nicaraguan Córdoba'],
  ['NPR', 'NP', 'Nepalese Rupee'],
  ['OMR', 'OM', 'Omani Rial'],
  ['PAB', 'PA', 'Panamanian Balboa'],
  ['PGK', 'PG', 'Papua New Guinean Kina'],
  ['PKR', 'PK', 'Pakistani Rupee'],
  ['PYG', 'PY', 'Paraguayan Guaraní'],
  ['RON', 'RO', 'Romanian Leu'],
  ['RSD', 'RS', 'Serbian Dinar'],
  ['RWF', 'RW', 'Rwandan Franc'],
  ['SBD', 'SB', 'Solomon Islands Dollar'],
  ['SCR', 'SC', 'Seychellois Rupee'],
  ['SDG', 'SD', 'Sudanese Pound'],
  ['SHP', 'SH', 'St. Helena Pound'],
  ['SLE', 'SL', 'Sierra Leonean Leone'],
  ['SOS', 'SO', 'Somali Shilling'],
  ['SRD', 'SR', 'Surinamese Dollar'],
  ['SSP', 'SS', 'South Sudanese Pound'],
  ['STN', 'ST', 'São Tomé Dobra'],
  ['SYP', 'SY', 'Syrian Pound'],
  ['SZL', 'SZ', 'Swazi Lilangeni'],
  ['TJS', 'TJ', 'Tajikistani Somoni'],
  ['TMT', 'TM', 'Turkmenistani Manat'],
  ['TND', 'TN', 'Tunisian Dinar'],
  ['TOP', 'TO', 'Tongan Paʻanga'],
  ['TTD', 'TT', 'Trinidad Dollar'],
  ['TZS', 'TZ', 'Tanzanian Shilling'],
  ['UGX', 'UG', 'Ugandan Shilling'],
  ['UZS', 'UZ', 'Uzbekistani Som'],
  ['VES', 'VE', 'Venezuelan Bolívar'],
  ['VUV', 'VU', 'Vanuatu Vatu'],
  ['WST', 'WS', 'Samoan Tala'],
  ['XAF', '', 'Central African CFA Franc'],
  ['XCD', '', 'East Caribbean Dollar'],
  ['XCG', 'CW', 'Caribbean Guilder'],
  ['XOF', '', 'West African CFA Franc'],
  ['XPF', 'PF', 'CFP Franc'],
  ['YER', 'YE', 'Yemeni Rial'],
  ['ZMW', 'ZM', 'Zambian Kwacha'],
  ['ZWG', 'ZW', 'Zimbabwean Gold'],
] as const
).map(([code, country, name]) => ({ code, symbol: code, flag: flagOf(country), name }));

export const CURRENCIES: Currency[] = [
  { code: 'USD', symbol: '$', flag: '🇺🇸', name: 'US Dollar' },
  { code: 'EUR', symbol: '€', flag: '🇪🇺', name: 'Euro' },
  { code: 'GBP', symbol: '£', flag: '🇬🇧', name: 'British Pound' },
  { code: 'JPY', symbol: '¥', flag: '🇯🇵', name: 'Japanese Yen' },
  { code: 'CAD', symbol: 'CA$', flag: '🇨🇦', name: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', flag: '🇦🇺', name: 'Australian Dollar' },
  { code: 'CHF', symbol: 'Fr', flag: '🇨🇭', name: 'Swiss Franc' },
  { code: 'CNY', symbol: '¥', flag: '🇨🇳', name: 'Chinese Yuan' },
  { code: 'INR', symbol: '₹', flag: '🇮🇳', name: 'Indian Rupee' },
  { code: 'KRW', symbol: '₩', flag: '🇰🇷', name: 'South Korean Won' },
  { code: 'BRL', symbol: 'R$', flag: '🇧🇷', name: 'Brazilian Real' },
  { code: 'MXN', symbol: 'MX$', flag: '🇲🇽', name: 'Mexican Peso' },
  { code: 'SGD', symbol: 'S$', flag: '🇸🇬', name: 'Singapore Dollar' },
  { code: 'HKD', symbol: 'HK$', flag: '🇭🇰', name: 'Hong Kong Dollar' },
  { code: 'NOK', symbol: 'kr', flag: '🇳🇴', name: 'Norwegian Krone' },
  { code: 'SEK', symbol: 'kr', flag: '🇸🇪', name: 'Swedish Krona' },
  { code: 'DKK', symbol: 'kr', flag: '🇩🇰', name: 'Danish Krone' },
  { code: 'ISK', symbol: 'kr', flag: '🇮🇸', name: 'Icelandic Króna' },
  { code: 'PLN', symbol: 'zł', flag: '🇵🇱', name: 'Polish Złoty' },
  { code: 'CZK', symbol: 'Kč', flag: '🇨🇿', name: 'Czech Koruna' },
  { code: 'HUF', symbol: 'Ft', flag: '🇭🇺', name: 'Hungarian Forint' },
  { code: 'RUB', symbol: '₽', flag: '🇷🇺', name: 'Russian Ruble' },
  { code: 'TRY', symbol: '₺', flag: '🇹🇷', name: 'Turkish Lira' },
  { code: 'ZAR', symbol: 'R', flag: '🇿🇦', name: 'South African Rand' },
  { code: 'AED', symbol: 'د.إ', flag: '🇦🇪', name: 'UAE Dirham' },
  { code: 'SAR', symbol: '﷼', flag: '🇸🇦', name: 'Saudi Riyal' },
  { code: 'NZD', symbol: 'NZ$', flag: '🇳🇿', name: 'New Zealand Dollar' },
  { code: 'THB', symbol: '฿', flag: '🇹🇭', name: 'Thai Baht' },
  { code: 'IDR', symbol: 'Rp', flag: '🇮🇩', name: 'Indonesian Rupiah' },
  { code: 'MYR', symbol: 'RM', flag: '🇲🇾', name: 'Malaysian Ringgit' },
  { code: 'PHP', symbol: '₱', flag: '🇵🇭', name: 'Philippine Peso' },
  { code: 'UAH', symbol: '₴', flag: '🇺🇦', name: 'Ukrainian Hryvnia' },
  { code: 'VND', symbol: '₫', flag: '🇻🇳', name: 'Vietnamese Dong' },
  { code: 'KZT', symbol: '₸', flag: '🇰🇿', name: 'Kazakhstani Tenge' },
  { code: 'ILS', symbol: '₪', flag: '🇮🇱', name: 'Israeli Shekel' },
  { code: 'CRC', symbol: '₡', flag: '🇨🇷', name: 'Costa Rican Colón' },
  { code: 'UYU', symbol: '$U', flag: '🇺🇾', name: 'Uruguayan Peso' },
  { code: 'PEN', symbol: 'S/.', flag: '🇵🇪', name: 'Peruvian Sol' },
  { code: 'KWD', symbol: 'KD', flag: '🇰🇼', name: 'Kuwaiti Dinar' },
  { code: 'QAR', symbol: 'QR', flag: '🇶🇦', name: 'Qatari Riyal' },
  { code: 'COP', symbol: 'COL$', flag: '🇨🇴', name: 'Colombian Peso' },
  { code: 'CLP', symbol: 'CLP$', flag: '🇨🇱', name: 'Chilean Peso' },
  { code: 'TWD', symbol: 'NT$', flag: '🇹🇼', name: 'Taiwan Dollar' },
  { code: 'NGN', symbol: '₦', flag: '🇳🇬', name: 'Nigerian Naira' },
  ...MORE_CURRENCIES,
];

export const CURRENCY_BY_CODE = new Map(CURRENCIES.map((c) => [c.code, c]));

/**
 * Everything that can appear as a row: fiat plus the crypto assets.
 *
 * Detection deliberately does **not** read this map. `detector.ts` builds its
 * ISO-code tokens from `CURRENCY_BY_CODE` alone, so widening what the extension
 * can convert never widens what it believes is a price on a page. `ATOM`,
 * `LINK`, `NEAR` and `ETC` are convertible targets and are not tokens.
 */
export const ASSET_BY_CODE = new Map<string, Currency>([
  ...CURRENCY_BY_CODE,
  ...CRYPTO_ASSETS.map((a) => [a.code, a] as const),
]);

/**
 * `🇺🇸` → `us`, `🇪🇺` → `eu`. Empty for anything that is not a flag: a crypto
 * glyph, or the neutral sign of a currency several countries share.
 */
export function flagToCountryCode(flag: string): string {
  if (!/^\p{RI}{2}$/u.test(flag)) return '';
  return [...flag].map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1a5).toLowerCase()).join('');
}

const NAMES = new Map<string, Intl.DisplayNames | null>();

/** The currency's name in the reader's language, or the English one here. */
export function currencyName(currency: Currency, locale: string): string {
  if (!CURRENCY_BY_CODE.has(currency.code)) return currency.name;
  if (!NAMES.has(locale)) {
    try { NAMES.set(locale, new Intl.DisplayNames(locale, { type: 'currency' })); }
    catch { NAMES.set(locale, null); }
  }
  const name = NAMES.get(locale)?.of(currency.code);
  // An engine that does not know the code answers with the code itself.
  if (!name || name === currency.code) return currency.name;
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

// Detection symbols and their positional rules live in detector.ts, next to the
// regex that consumes them.
//
// Several tokens are shared by more than one country: 'kr' by SEK, NOK, DKK and
// ISK, '$' by a dozen currencies, '¥' by JPY and CNY. Each has a default reading
// here, and locale.ts overrides it from the page's ccTLD or `<html lang>` region.
