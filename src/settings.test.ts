import { afterEach, describe, expect, test } from 'bun:test';
import {
  DEFAULT_SETTINGS, currencyForLanguages, defaultSettings, displayCurrencies, firstRunSettings, isActiveOn, isLockableCode, isSiteDisabled,
  lockedCurrency, migrateLegacy, normalizeHostname, parseBankFee, parseHostnameInput, parseSettings, readSettings, updateSettings, wantsCrypto,
} from './settings';
import { STORAGE } from './types';

describe('crypto settings', () => {
  test('off unless the stored value is exactly true', () => {
    expect(parseSettings({}).cryptoEnabled).toBe(false);
    expect(parseSettings({ cryptoEnabled: 'yes' }).cryptoEnabled).toBe(false);
    expect(parseSettings({ cryptoEnabled: 1 }).cryptoEnabled).toBe(false);
    expect(parseSettings({ cryptoEnabled: true }).cryptoEnabled).toBe(true);
  });

  test('settings written before this version keep working', () => {
    const migrated = parseSettings({ baseCurrency: 'EUR', targetCurrencies: ['USD'] });
    expect(migrated.cryptoEnabled).toBe(false);
    expect(migrated.targetCurrencies).toEqual(['USD']);
  });

  test('a crypto target survives a parse, a crypto base does not', () => {
    // Everything is converted to the base and an inferred price falls back to
    // it, so a base that exists only while an optional permission is granted
    // would leave those paths undefined the moment it is revoked.
    const parsed = parseSettings({ baseCurrency: 'BTC', targetCurrencies: ['BTC', 'XMR', 'USD'] });
    expect(parsed.baseCurrency).toBe(DEFAULT_SETTINGS.baseCurrency);
    expect(parsed.targetCurrencies).toEqual(['BTC', 'XMR', 'USD']);
  });

  test('an unknown ticker is still dropped', () => {
    expect(parseSettings({ targetCurrencies: ['BTC', 'NOTACOIN'] }).targetCurrencies).toEqual(['BTC']);
  });

  test('the fetch is gated on a row actually being shown', () => {
    const on = (patch: object) => wantsCrypto(parseSettings({ cryptoEnabled: true, ...patch }));
    expect(on({ targetCurrencies: ['BTC'] })).toBe(true);
    expect(on({ targetCurrencies: ['USD'] })).toBe(false);
    expect(wantsCrypto(parseSettings({ cryptoEnabled: false, targetCurrencies: ['BTC'] }))).toBe(false);
  });
});

describe('parseSettings', () => {
  test('anything unusable falls back to the defaults', () => {
    for (const input of [null, undefined, 42, 'nope', []]) {
      expect(parseSettings(input)).toEqual(DEFAULT_SETTINGS);
    }
  });

  test('unknown currency codes are dropped, not kept', () => {
    const settings = parseSettings({ baseCurrency: 'XXX', targetCurrencies: ['USD', 'FAKE', 'GBP'] });
    expect(settings.baseCurrency).toBe(DEFAULT_SETTINGS.baseCurrency);
    expect(settings.targetCurrencies).toEqual(['USD', 'GBP']);
  });

  test('the base currency never appears among the targets', () => {
    // It would otherwise show up twice in the tooltip.
    const settings = parseSettings({ baseCurrency: 'USD', targetCurrencies: ['USD', 'EUR'] });
    expect(settings.targetCurrencies).toEqual(['EUR']);
  });

  test('duplicate targets collapse', () => {
    expect(parseSettings({ targetCurrencies: ['USD', 'USD', 'GBP'] }).targetCurrencies)
      .toEqual(['USD', 'GBP']);
  });

  test('the hover delay is clamped, not trusted', () => {
    expect(parseSettings({ hoverDelayMs: -50 }).hoverDelayMs).toBe(0);
    expect(parseSettings({ hoverDelayMs: 99_999 }).hoverDelayMs).toBe(2000);
    expect(parseSettings({ hoverDelayMs: 'soon' }).hoverDelayMs).toBe(DEFAULT_SETTINGS.hoverDelayMs);
  });

  test('an unknown rounding mode falls back', () => {
    expect(parseSettings({ rounding: 'wild' }).rounding).toBe(DEFAULT_SETTINGS.rounding);
    expect(parseSettings({ rounding: 'integer' }).rounding).toBe('integer');
  });

  test('booleans default to on where the feature is on by default', () => {
    expect(parseSettings({}).enabled).toBe(true);
    expect(parseSettings({ enabled: false }).enabled).toBe(false);
    expect(parseSettings({}).usePageContext).toBe(true);
    expect(parseSettings({}).inlineMode).toBe(false);
  });

  test('disabled sites are normalised and deduplicated', () => {
    expect(parseSettings({ disabledSites: ['www.Amazon.CA', 'amazon.ca', 7] }).disabledSites)
      .toEqual(['amazon.ca']);
  });
});

describe('storage round trip', () => {
  test('a proxied array must not reach storage as an object', () => {
    // Svelte 5 hands `$state` arrays over as Proxies, and chrome.storage
    // serialises those as {"0":"JPY"}. parseSettings then sees a non-array and
    // silently reverts to the defaults, losing every paused site.
    const proxied = new Proxy(['JPY', 'USD'], {});
    const stored = JSON.parse(JSON.stringify(parseSettings({ targetCurrencies: proxied })));
    expect(Array.isArray(stored.targetCurrencies)).toBe(true);
    expect(parseSettings(stored).targetCurrencies).toEqual(['JPY', 'USD']);
  });

  test('an object-shaped list is rejected rather than half-read', () => {
    expect(parseSettings({ targetCurrencies: { 0: 'JPY', 1: 'USD' } }).targetCurrencies)
      .toEqual(DEFAULT_SETTINGS.targetCurrencies);
  });
});

describe('migrateLegacy', () => {
  test('the first of the old flat list becomes the base', () => {
    expect(migrateLegacy(['EUR', 'USD', 'GBP'])).toEqual({
      ...DEFAULT_SETTINGS,
      baseCurrency: 'EUR',
      targetCurrencies: ['USD', 'GBP'],
    });
  });

  test('nothing stored means nothing to migrate', () => {
    expect(migrateLegacy(undefined)).toBeNull();
    expect(migrateLegacy([])).toBeNull();
    expect(migrateLegacy(['NOPE'])).toBeNull();
  });
});

describe('site switches', () => {
  const settings = { ...DEFAULT_SETTINGS, disabledSites: ['amazon.ca'] };

  test('www is not part of a site identity', () => {
    expect(normalizeHostname('www.Amazon.ca')).toBe('amazon.ca');
    expect(isSiteDisabled(settings, 'www.amazon.ca')).toBe(true);
  });

  test('a subdomain is its own site', () => {
    expect(isSiteDisabled(settings, 'smile.amazon.ca')).toBe(false);
  });

  test('the master switch outranks the per-site list', () => {
    expect(isActiveOn(settings, 'example.com')).toBe(true);
    expect(isActiveOn(settings, 'amazon.ca')).toBe(false);
    expect(isActiveOn({ ...settings, enabled: false }, 'example.com')).toBe(false);
  });
});

describe('locked sites', () => {
  test('hosts are normalised and codes kept only when a token can stand for them', () => {
    const raw = { 'WWW.Amazon.CA': 'CAD', 'shop.no': 'NOK', 'a.com': 'EUR', 'b.com': 'NOPE', 'c.com': 7 };
    expect(parseSettings({ lockedSites: raw }).lockedSites).toEqual({ 'amazon.ca': 'CAD', 'shop.no': 'NOK' });
  });

  test('anything but an object is no locks at all', () => {
    for (const value of [undefined, null, 'amazon.ca', ['amazon.ca'], 3]) {
      expect(parseSettings({ lockedSites: value }).lockedSites).toEqual({});
    }
  });

  test('a lock is looked up the way a pause is', () => {
    const settings = { ...DEFAULT_SETTINGS, lockedSites: { 'amazon.ca': 'AUD' } };
    expect(lockedCurrency(settings, 'www.amazon.ca')).toBe('AUD');
    expect(lockedCurrency(settings, 'smile.amazon.ca')).toBeNull();
    // An inherited key is not a site the user locked.
    expect(lockedCurrency(settings, 'constructor')).toBeNull();
  });

  test('only a code of the $, kr or ¥ families can be locked', () => {
    expect(['USD', 'CAD', 'NOK', 'CNY'].every(isLockableCode)).toBe(true);
    expect(['EUR', 'GBP', 'BTC', '', 5].some(isLockableCode)).toBe(false);
  });

  test('a proxied map reaches storage as a plain object', () => {
    const proxied = new Proxy({ 'amazon.ca': 'CAD' }, {});
    const stored = JSON.parse(JSON.stringify(parseSettings({ lockedSites: proxied })));
    expect(parseSettings(stored).lockedSites).toEqual({ 'amazon.ca': 'CAD' });
  });
});

describe('displayCurrencies', () => {
  test('the base currency comes first', () => {
    expect(displayCurrencies({ ...DEFAULT_SETTINGS, baseCurrency: 'JPY', targetCurrencies: ['USD', 'EUR'] }))
      .toEqual(['JPY', 'USD', 'EUR']);
  });
});

describe('parseHostnameInput', () => {
  test('a pasted URL becomes the site it names', () => {
    expect(parseHostnameInput('HTTPS://WWW.Amazon.ca:443/dp/B0?x=1#f')).toBe('amazon.ca');
    expect(parseHostnameInput('  example.com  ')).toBe('example.com');
    expect(parseHostnameInput('example.com.')).toBe('example.com');
  });

  test('a port never survives: location.hostname has none, so it could never match', () => {
    expect(parseHostnameInput('example.com:8080')).toBe('example.com');
  });

  test('what cannot be a hostname is rejected rather than stored', () => {
    for (const input of ['', '   ', 'my site', 'http://', 'a..b', 'exa mple.com', '.']) {
      expect(parseHostnameInput(input)).toBeNull();
    }
  });

  test('a host no registry would sell is still a host', () => {
    // Intranet names, underscores and hand-typed IDNs all reach the browser.
    expect(parseHostnameInput('my_host.local')).toBe('my_host.local');
    expect(parseHostnameInput('münchen.de')).toBe('münchen.de');
    expect(parseHostnameInput('localhost')).toBe('localhost');
  });

  test('stored entries are normalised but never dropped', () => {
    // `updateSettings` writes the parsed object straight back, so validating on
    // the read path would delete a paused site on the user's next click.
    expect(parseSettings({ disabledSites: ['example.com:8080', 'not a host', 'HTTPS://x.dev'] }).disabledSites)
      .toEqual(['example.com', 'not a host', 'x.dev']);
  });
});

describe('defaultSettings', () => {
  test('the module-level defaults cannot be mutated through a copy', () => {
    const copy = defaultSettings();
    copy.disabledSites.push('example.com');
    copy.targetCurrencies.push('JPY');
    expect(DEFAULT_SETTINGS.disabledSites).toEqual([]);
    expect(DEFAULT_SETTINGS.targetCurrencies).toEqual(['USD', 'GBP']);
  });
});

// ── Storage-backed behaviour ───────────────────────────────────────────────

interface StubOptions { failGet?: boolean; failSet?: boolean }

const realChrome = (globalThis as Record<string, unknown>).chrome;

function stubStorage(initial: Record<string, unknown>, options: StubOptions = {}): Record<string, unknown> {
  const data: Record<string, unknown> = structuredClone(initial);
  (globalThis as Record<string, unknown>).chrome = {
    storage: {
      local: {
        async get(keys: string[]): Promise<Record<string, unknown>> {
          if (options.failGet) throw new Error('storage unavailable');
          const out: Record<string, unknown> = {};
          for (const key of keys) if (key in data) out[key] = structuredClone(data[key]);
          return out;
        },
        async set(items: Record<string, unknown>): Promise<void> {
          if (options.failSet) throw new Error('quota exceeded');
          // structuredClone is what the real API does, and what turns a proxied
          // array into an object if one ever reaches it.
          Object.assign(data, structuredClone(items));
        },
      },
    },
  };
  return data;
}

afterEach(() => {
  (globalThis as Record<string, unknown>).chrome = realChrome;
});

describe('readSettings', () => {
  test('an empty store and a broken store are not the same answer', async () => {
    stubStorage({});
    expect((await readSettings()).source).toBe('empty');

    stubStorage({ [STORAGE.SETTINGS]: { baseCurrency: 'JPY' } });
    expect((await readSettings()).source).toBe('stored');

    stubStorage({}, { failGet: true });
    const failed = await readSettings();
    expect(failed.source).toBe('failed');
    // Still usable, so the UI can render something; just not writable.
    expect(failed.settings).toEqual(firstRunSettings());
  });
});

describe('updateSettings', () => {
  test('a patch cannot resurrect fields the caller last saw minutes ago', async () => {
    // The options page holds this snapshot, with one paused site.
    const stale = parseSettings({ disabledSites: ['a.com'] });
    // Meanwhile the popup pauses a second site.
    const data = stubStorage({ [STORAGE.SETTINGS]: { ...stale, disabledSites: ['a.com', 'b.com'] } });

    // The options page flips an unrelated switch.
    const next = await updateSettings({ enabled: false });

    expect(next.disabledSites).toEqual(['a.com', 'b.com']);
    expect(next.enabled).toBe(false);
    expect((data[STORAGE.SETTINGS] as { disabledSites: string[] }).disabledSites).toEqual(['a.com', 'b.com']);
  });

  test('a failed read never becomes a write of the defaults', async () => {
    stubStorage({ [STORAGE.SETTINGS]: { baseCurrency: 'JPY' } }, { failGet: true });
    await expect(updateSettings({ enabled: false })).rejects.toThrow();
  });

  test('a failed write rejects so the caller can put the switch back', async () => {
    stubStorage({ [STORAGE.SETTINGS]: { baseCurrency: 'JPY' } }, { failSet: true });
    await expect(updateSettings({ enabled: false })).rejects.toThrow();
  });

  test('two clicks in a row both land, the second patch sees the first', async () => {
    // Both handlers would otherwise build their array from the same snapshot,
    // and the write that finishes last would drop the other one.
    const data = stubStorage({ [STORAGE.SETTINGS]: { disabledSites: [] } });
    await Promise.all([
      updateSettings((current) => ({ disabledSites: [...current.disabledSites, 'a.com'] })),
      updateSettings((current) => ({ disabledSites: [...current.disabledSites, 'b.com'] })),
    ]);
    expect((data[STORAGE.SETTINGS] as { disabledSites: string[] }).disabledSites).toEqual(['a.com', 'b.com']);
  });

  test('a proxied array reaches storage as a real array', async () => {
    const data = stubStorage({ [STORAGE.SETTINGS]: { baseCurrency: 'EUR' } });
    await updateSettings({ targetCurrencies: new Proxy(['JPY', 'USD'], {}) });
    expect(Array.isArray((data[STORAGE.SETTINGS] as { targetCurrencies: unknown }).targetCurrencies)).toBe(true);
  });
});

describe('the bank fee', () => {
  test.each([
    ['2.5', 2.5], ['2,5', 2.5], ['3 %', 3], [' 1.234 ', 1.23], [0, 0], [10, 10],
    ['', null], ['abc', null], ['-1', null], [11, null], [NaN, null], [null, null], [[2], null],
  ])('%p reads as %p', (raw, fee) => expect(parseBankFee(raw)).toBe(fee as number));

  test('a stored value nobody could have typed falls back to none', () => {
    expect(parseSettings({ bankFeePercent: 250 }).bankFeePercent).toBe(0);
    expect(parseSettings({ bankFeePercent: 1.5 }).bankFeePercent).toBe(1.5);
    expect(parseSettings({}).bankFeePercent).toBe(0);
  });
});

describe('first run', () => {
  test.each([
    [['en-US', 'en'], 'USD', ['EUR', 'GBP']],
    [['fr-FR', 'fr'], 'EUR', ['USD', 'GBP']],
    [['en-GB'], 'GBP', ['EUR', 'USD']],
    [['ja-JP'], 'JPY', ['EUR', 'USD', 'GBP']],
    [['de-AT'], 'EUR', ['USD', 'GBP']],
    [['bg-BG'], 'EUR', ['USD', 'GBP']],
    [['pt-BR'], 'BRL', ['EUR', 'USD', 'GBP']],
    [['zh-Hant-TW'], 'TWD', ['EUR', 'USD', 'GBP']],
  ])('%p gives %s', (languages, base, targets) => {
    const settings = firstRunSettings(languages);
    expect(settings.baseCurrency).toBe(base);
    expect(settings.targetCurrencies).toEqual(targets);
  });

  test('a language with no region skips to the next one', () => {
    expect(currencyForLanguages(['en', 'en-CA'])).toBe('CAD');
  });

  test('no region anywhere keeps the euro default', () => {
    expect(firstRunSettings(['en', 'fr']).baseCurrency).toBe('EUR');
    expect(firstRunSettings([]).baseCurrency).toBe('EUR');
  });

  test('a region with no listed currency is skipped', () => {
    expect(currencyForLanguages(['ko-KP', 'es-ES'])).toBe('EUR');
  });

  test('the first region wins over the ones behind it', () => {
    expect(currencyForLanguages(['es-AR', 'es-ES'])).toBe('ARS');
  });

  test('the first run is a valid settings object', () => {
    const settings = firstRunSettings(['en-US']);
    expect(parseSettings(settings)).toEqual(settings);
  });
});
