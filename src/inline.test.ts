import { GlobalRegistrator } from '@happy-dom/global-registrator';
if (!globalThis.document) GlobalRegistrator.register();

/**
 * happy-dom (20.11.1) holds a MutationObserver's callback behind a `WeakRef`
 * and keeps no strong reference to it, so a garbage collection stops delivering
 * records to a live observer. That is what made three of these tests fail about
 * one run in six, and always the ones that mutate the page after the first
 * pass: the annotator's observer had been collected out from under them.
 *
 * Keeping every referent alive removes the collection, and with it the flake.
 * It is scoped to this file and says nothing about the extension, which runs
 * against a browser's own implementation.
 */
const keptAlive = new Set<object>();
const NativeWeakRef = globalThis.WeakRef;
globalThis.WeakRef = class<T extends object> extends NativeWeakRef<T> {
  constructor(target: T) {
    super(target);
    keptAlive.add(target);
  }
} as typeof WeakRef;

import { afterEach, describe, expect, test } from 'bun:test';
import { setCryptoDetection } from './detector';
import { createInlineAnnotator, INLINE_ATTR } from './inline';
import { DEFAULT_SETTINGS } from './settings';
import type { Settings } from './settings';
import type { ExchangeRates } from './types';

const RATES: ExchangeRates = { USD: 1, EUR: 0.9, JPY: 150, GBP: 0.8 };

let annotator: ReturnType<typeof createInlineAnnotator> | null = null;

afterEach(() => {
  annotator?.destroy();
  annotator = null;
  document.body.innerHTML = '';
});

function mount(
  html: string,
  overrides: Partial<Settings> = {},
  onUnpriced?: (code: string) => void
) {
  document.body.innerHTML = html;
  const settings: Settings = { ...DEFAULT_SETTINGS, baseCurrency: 'EUR', rounding: 'exact', ...overrides };
  annotator = createInlineAnnotator({
    settings: () => settings,
    rates: () => RATES,
    resolver: () => undefined,
    onUnpriced,
  });
  return annotator;
}

const badges = (): string[] =>
  [...document.querySelectorAll(`[${INLINE_ATTR}]`)].map((el) => el.textContent ?? '');

/**
 * The annotator works in idle slices, and how many of them a pass takes is a
 * property of the machine, not of the code under test. Given the badges a pass
 * should end on, this returns as soon as they are there and gives a loaded
 * runner up to three seconds to get there.
 *
 * Without them it waits for the badges to stop changing instead, which is the
 * only thing available when the expectation is that nothing happens.
 */
const flush = async (expected?: string[]): Promise<void> => {
  const target = expected?.join('|');
  let previous = '';
  let stable = 0;
  for (let i = 0; i < 150; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const current = badges().join('|');
    if (target !== undefined) {
      if (current === target) return;
      continue;
    }
    stable = current === previous ? stable + 1 : 0;
    previous = current;
    if (stable >= 4) return;
  }
};

describe('inline annotation', () => {
  test('appends the base currency beside a price', async () => {
    mount('<p>Only $10.00</p>').scan(document.body);
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);
  });

  test('reports a price it holds no rate for', async () => {
    // Inline never hovers anything, so this callback is the only way the
    // content script hears that a page is priced in an asset whose rate was
    // never fetched. Without it a page of BTC prices stayed bare for good.
    const seen: string[] = [];
    setCryptoDetection(true);
    try {
      mount('<p>Only 0.05 BTC</p>', { cryptoEnabled: true }, (code) => seen.push(code))
        .scan(document.body);
      await flush();
    } finally {
      setCryptoDetection(false);
    }
    expect(badges()).toEqual([]);
    expect(seen).toEqual(['BTC']);
  });

  test('leaves the site’s own text untouched', async () => {
    mount('<p id="p">Only $10.00</p>').scan(document.body);
    await flush(['(€9.00)']);
    // Rewriting a price in place would destroy information the user may need;
    // the badge only ever sits next to it.
    const text = document.querySelector('#p')!.firstChild as Text;
    expect(text.data).toBe('Only $10.00');
  });

  test('leaves a price in the middle of a text node alone', async () => {
    // Annotating it would mean splitText, and a framework holding that Text
    // node then writes into the head while the orphaned tail stays on screen.
    mount('<p id="p">Only $10.00 today</p>').scan(document.body);
    await flush();
    const text = document.querySelector('#p')!.firstChild as Text;
    expect(text.data).toBe('Only $10.00 today');
    expect(text.nextSibling).toBeNull();
    expect(badges()).toEqual([]);
  });

  test('annotates a price followed only by whitespace', async () => {
    // Markup indentation puts a newline after nearly every price; the badge
    // still goes after the whole node, so nothing is split.
    mount('<p id="p">\n  $10.00\n</p>').scan(document.body);
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);
    expect((document.querySelector('#p')!.firstChild as Text).data).toBe('\n  $10.00\n');
  });

  test('ignores text inside SVG', async () => {
    // tagName is lowercase outside the HTML namespace, and an HTML span dropped
    // into an <svg> renders nothing while still spending the budget.
    mount('<svg><text>$10.00</text></svg>').scan(document.body);
    await flush();
    expect(badges()).toEqual([]);
  });

  test('ignores prices already in the base currency', async () => {
    mount('<p>Only €10.00 today</p>').scan(document.body);
    await flush();
    expect(badges()).toEqual([]);
  });

  test('annotates every eligible node, in document order', async () => {
    mount('<p><span>Was $20.00</span><span>, now $10.00</span></p>').scan(document.body);
    await flush(['(€18.00)', '(€9.00)']);
    expect(badges()).toEqual(['(€18.00)', '(€9.00)']);
  });

  test('skips editable and machine-read containers', async () => {
    mount(`
      <textarea>$10.00</textarea>
      <code>$10.00</code>
      <div contenteditable="true">$10.00</div>
      <p>$10.00</p>
    `).scan(document.body);
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);
  });

  test('never annotates its own output', async () => {
    // The badge contains a price. Without the marker check the observer would
    // annotate it, then annotate that, forever.
    mount('<p>$10.00</p>').scan(document.body);
    await flush();
    expect(badges()).toHaveLength(1);
  });

  test('picks up nodes added after the first pass', async () => {
    const instance = mount('<div id="host"></div>');
    instance.scan(document.body);
    await flush();

    document.querySelector('#host')!.innerHTML = '<span>$10.00</span>';
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);
  });

  test('a price rewritten in place replaces its badge instead of gaining one', async () => {
    // An SPA switching variants edits the text node under our badge. Without
    // replacing it the page ends up showing the old conversion beside the new
    // price, and then a second one beside that.
    const instance = mount('<p id="p">$10.00</p>');
    instance.scan(document.body);
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);

    document.querySelector('#p')!.textContent = '$20.00';
    await flush(['(€18.00)']);
    expect(badges()).toEqual(['(€18.00)']);
  });

  test('refresh removes what it added before adding again', async () => {
    const instance = mount('<p>$10.00</p>');
    instance.scan(document.body);
    await flush();

    instance.refresh();
    await flush();
    expect(badges()).toEqual(['(€9.00)']);
  });

  test('destroy leaves the page as it was found', async () => {
    const instance = mount('<p id="p">Only $10.00</p>');
    instance.scan(document.body);
    await flush(['(€9.00)']);
    expect(badges()).toHaveLength(1);

    instance.destroy();
    annotator = null;
    expect(document.querySelectorAll(`[${INLINE_ATTR}]`)).toHaveLength(0);
    expect(document.querySelector('#p')!.textContent).toBe('Only $10.00');
  });

  test('badges the page threw away stop counting against the budget', async () => {
    // Removing a subtree never calls back into the annotator, so a page that
    // swaps its content used to exhaust the 600 badge budget with nothing left
    // on screen and then annotate nothing ever again.
    const bulk = Array.from({ length: 610 }, () => '<p>$10.00</p>').join('');
    const instance = mount(`<div id="bulk">${bulk}</div>`);
    instance.scan(document.body);
    await flush();
    expect(badges().length).toBeGreaterThanOrEqual(600);

    document.querySelector('#bulk')!.remove();
    expect(badges()).toEqual([]);

    document.body.insertAdjacentHTML('beforeend', '<p id="late">$10.00</p>');
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);
  });

  test('honours the rounding setting', async () => {
    mount('<p>$10.50</p>', { rounding: 'integer' }).scan(document.body);
    await flush(['(≈€9)']);
    expect(badges()).toEqual(['(≈€9)']);
  });
});

describe('a price whose cents are in another element', () => {
  const run = async (html: string, overrides: Partial<Settings> = {}) => {
    mount(html, overrides).refresh();
    await flush();
    return badges();
  };

  test('raised cents are counted, and the badge goes behind them', async () => {
    expect(await run('<p id="p">$49<sup>99</sup></p>')).toEqual(['(€44.99)']);
    expect(document.getElementById('p')!.textContent).toBe('$4999(€44.99)');
    expect(document.querySelector('sup')!.textContent).toBe('99');
  });

  test('so are cents in smaller type', async () => {
    expect(await run('<p style="font-size:20px">$49<span style="font-size:10px">99</span></p>')).toEqual(['(€44.99)']);
  });

  test.each(['badge', 'replace'] as const)('%s: cents in the element beside the one with the price', async (inlineStyle) => {
    const html = '<p><span style="font-size:20px">$49</span><span style="font-size:10px">99</span></p>';
    expect(await run(html, { inlineStyle })).toEqual(['(€44.99)']);
  });

  test('a footnote mark is not cents', async () => {
    expect(await run('<p>$49<sup>1</sup></p>')).toEqual(['(€44.10)']);
  });

  test('cents that go on in the next element leave the price unannotated', async () => {
    expect(await run('<p><b>$49</b><i>.99</i></p>')).toEqual([]);
  });

  test.each<[string, (sup: HTMLElement) => void]>([
    ['rewritten in place', (sup) => { (sup.firstChild as Text).data = '50'; }],
    ['given new text', (sup) => { sup.textContent = '50'; }],
    ['replaced', (sup) => { const next = document.createElement('sup'); next.textContent = '50'; sup.replaceWith(next); }],
  ])('cents %s on their own are read again', async (_, change) => {
    expect(await run('<p>$49<sup>99</sup></p>')).toEqual(['(€44.99)']);
    change(document.querySelector('sup')!);
    await flush(['(€44.55)']);
    expect(badges()).toEqual(['(€44.55)']);
  });

  test.each<[string, string, (sup: HTMLElement) => void]>([
    ['removed', '(€44.10)', (sup) => sup.remove()],
    ['emptied', '(€44.10)', (sup) => { sup.textContent = ''; }],
    ['cut to a footnote mark', '(€44.10)', (sup) => { (sup.firstChild as Text).data = '1'; }],
  ])('cents %s no longer count', async (_, badge, change) => {
    expect(await run('<p>$49<sup>99</sup></p>')).toEqual(['(€44.99)']);
    change(document.querySelector('sup')!);
    await flush([badge]);
    expect(badges()).toEqual([badge]);
  });

  test('cents that arrive after the badge are read', async () => {
    expect(await run('<p>$49</p>')).toEqual(['(€44.10)']);
    const sup = document.createElement('sup');
    sup.textContent = '99';
    document.querySelector('p')!.append(sup);
    await flush(['(€44.99)']);
    expect(document.querySelector('p')!.textContent).toBe('$4999(€44.99)');
  });

  test('cents beside a code sample do not make a price of it', async () => {
    expect(await run('<p><code>$49</code><sup>99</sup></p>')).toEqual([]);
  });

  test('both are read in replace style too', async () => {
    expect(await run('<p>$49<sup>99</sup></p>', { inlineStyle: 'replace' })).toEqual(['(€44.99)']);
  });
});

describe('what the tooltip reads from a badge', () => {
  test.each(['badge', 'replace'] as const)('%s: the price of the page', async (inlineStyle) => {
    const annotator = mount('<p>$1,234.50</p>', { inlineStyle });
    annotator.refresh();
    await flush();
    const badge = document.querySelector(`[${INLINE_ATTR}]`)!;
    expect(annotator.priceOf(badge)).toMatchObject({ amount: 1234.5, currencyCode: 'USD' });
    expect(annotator.priceOf(document.body)).toBeUndefined();
  });

  test('the bank fee is in the badge', async () => {
    mount('<p>$100</p>', { bankFeePercent: 2.5 }).refresh();
    await flush();
    expect(badges()).toEqual(['(€92.25)']);
  });
});

describe('replacing the page price', () => {
  const REPLACE: Partial<Settings> = { inlineMode: true, inlineStyle: 'replace' };
  const priceCell = (): HTMLElement => document.querySelector('#cell') as HTMLElement;

  test('collapses the price it stands in for, and keeps the text', async () => {
    mount('<span id="cell">$10.00</span>', REPLACE).scan(document.body);
    await flush(['€9.00']);

    // No parentheses: this is the price now, not a note about it.
    expect(badges()).toEqual(['€9.00']);
    expect(priceCell().style.fontSize).toBe('0px');
    // The site's own text is still there, unsplit and unedited, which is what
    // the tooltip reads and what the site's own scripts still find.
    expect(priceCell().firstChild?.nodeValue).toBe('$10.00');
  });

  test('leaves a price that shares its element with other text alone', async () => {
    // Collapsing here would hide the word "Only" as well, and nothing would
    // stand in for it.
    mount('<p id="cell">Only $10.00</p>', REPLACE).scan(document.body);
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);
    expect(priceCell().getAttribute('style')).toBeNull();
  });

  test('gives the page its style attribute back when it stops', async () => {
    const instance = mount('<span id="cell" style="color:red">$10.00</span>', REPLACE);
    instance.scan(document.body);
    await flush(['€9.00']);

    instance.destroy();
    annotator = null;
    expect(priceCell().getAttribute('style')).toBe('color:red');
    expect(badges()).toEqual([]);
  });

  test('a page that drops the badge gets its own price back', async () => {
    // Otherwise the only thing on screen saying what the price is has gone, and
    // the site's own text is still collapsed to nothing behind it.
    mount('<span id="cell">$10.00</span>', REPLACE).scan(document.body);
    await flush(['€9.00']);

    document.querySelector(`[${INLINE_ATTR}]`)!.remove();
    await flush([]);
    expect(priceCell().style.fontSize).toBe('');
  });
});

describe('leaving the page’s layout where it was', () => {
  /**
   * happy-dom lays nothing out, so every height it reports is zero and the
   * guard has nothing to read. This answers the range the guard measures with
   * the height a browser would have given it: one line, or two once the badge
   * is in.
   */
  const native = Range.prototype.getBoundingClientRect;
  const stubHeight = (bare: number, annotated: number): void => {
    Range.prototype.getBoundingClientRect = function (this: Range) {
      const el = this.commonAncestorContainer as HTMLElement;
      const annotatedNow = el.querySelector?.(`[${INLINE_ATTR}]`);
      return { height: annotatedNow ? annotated : bare } as DOMRect;
    };
  };
  afterEach(() => { Range.prototype.getBoundingClientRect = native; });

  test('takes a badge back when it costs the page a line', async () => {
    // A narrow price cell in a table: the badge fits nowhere and the row grows.
    // The hover still answers there, and the site's own layout is untouched.
    mount('<p id="cell">Now $10.00</p>').scan(document.body);
    stubHeight(20, 40);
    await flush();
    expect(badges()).toEqual([]);
    expect(document.querySelector('#cell')!.textContent).toBe('Now $10.00');
  });

  test('counts the line where the badge goes, not where the price is', async () => {
    // The badge follows the cents, so it is their parent that would wrap.
    mount('<p><b>$49</b><sup>99</sup></p>').scan(document.body);
    stubHeight(20, 40);
    await flush();
    expect(badges()).toEqual([]);
  });

  test('keeps a badge the page had room for', async () => {
    mount('<p id="cell">Now $10.00</p>').scan(document.body);
    stubHeight(20, 22);
    await flush(['(€9.00)']);
    expect(badges()).toEqual(['(€9.00)']);
  });
});
