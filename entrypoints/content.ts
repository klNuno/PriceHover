import { convertPrice } from '../src/convert';
import { detectPricesFromElement, detectPriceFromText, setCryptoDetection } from '../src/detector';
import { createInlineAnnotator } from '../src/inline';
import { FAMILIES, familyOfCode } from '../src/families';
import type { FamilyChoice } from '../src/families';
import { makeTokenResolver, pageChoice, regionChoice } from '../src/locale';
import type { TokenResolver } from '../src/locale';
import { collectPageSignals, rowContext } from '../src/page-signals';
import { parseSiteHints, readSiteHint, rememberSiteHint } from '../src/site-hints';
import { MESSAGE, send } from '../src/messages';
import type { RefreshResult } from '../src/messages';
import { isCryptoCode } from '../src/crypto';
import { parseCryptoTable, parseRates } from '../src/rates';
import {
  bankFee, displayCurrencies, isActiveOn, loadSettings, lockedCurrency, normalizeHostname, wantsCrypto,
  watchSettings,
} from '../src/settings';
import type { Settings } from '../src/settings';
import { collectSegments } from '../src/text';
import { createTooltip } from '../src/tooltip';
import type { TooltipAnchor } from '../src/tooltip';
import {
  CACHE_DURATION_MS, CRYPTO_CACHE_MS, CRYPTO_STALE_AFTER_MS, STALE_AFTER_MS, STORAGE,
} from '../src/types';
import type { ConvertedPrice, DetectedPrice, ExchangeRates } from '../src/types';

const E = (msg: string, err: unknown) => console.error(`[PH] ${msg}`, err);

/** Below this a frame has no room for the tooltip, and is a pixel or a button. */
const MIN_FRAME = { width: 160, height: 80 };

const inFrame = window !== window.top;

/**
 * The site the user is on, which is what a pause or a lock is about. In a frame
 * that is the page around it: a price widget from another host belongs to the
 * shop that embeds it.
 */
function siteHostname(): string {
  if (!inFrame) return location.hostname;
  const origins = location.ancestorOrigins;
  // Firefox has no `ancestorOrigins`; the referrer of a frame is its parent.
  const site = origins?.length ? origins[origins.length - 1] : document.referrer;
  try { return new URL(site!).hostname || location.hostname; } catch { return location.hostname; }
}

/**
 * Pages carry dozens of frames, nearly all of them ads nobody points at. One
 * listener waits in each, and nothing else runs until the pointer or the
 * keyboard comes in.
 */
async function firstVisit(): Promise<() => Event> {
  const types = ['mouseover', 'focusin'] as const;
  let last: Event;
  let wake: () => void;
  const woken = new Promise<void>((resolve) => { wake = resolve; });
  const enter = (event: Event): void => { last = event; wake(); };
  for (const type of types) document.addEventListener(type, enter, { capture: true, passive: true });
  await woken;
  // The pointer does not wait for the settings to be read: what counts once
  // they are is where it got to, not where it came in.
  return () => {
    for (const type of types) document.removeEventListener(type, enter, true);
    return last;
  };
}

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  runAt: 'document_idle',

  async main() {
    if (!document.body) return;
    const entered = inFrame ? await firstVisit() : null;
    if (inFrame && (innerWidth < MIN_FRAME.width || innerHeight < MIN_FRAME.height)) { entered?.(); return; }

    const hostname = siteHostname();
    let settings = await loadSettings();
    // A page written in crypto is only read as such once the user asked for it.
    setCryptoDetection(settings.cryptoEnabled);

    // ── Rates ────────────────────────────────────────────────────────────────
    // Fetched on first need, not on page load. Most pages are never hovered,
    // and a storage read per page for rates nobody asked for is a page-load
    // cost paid on every site the user visits.

    /**
     * Two tables from two hosts on two clocks, merged into the one table every
     * other module reads. Crypto wins a key collision, which is why what goes
     * into it is filtered to known assets on the way out of storage.
     */
    let fiatRates: ExchangeRates | null = null;
    let cryptoRates: ExchangeRates | null = null;
    let rates: ExchangeRates | null = null;
    let ratesTimestamp = 0;
    let cryptoTimestamp = 0;
    let ratesPromise: Promise<void> | null = null;

    function mergeRates(): void {
      if (!fiatRates) { rates = null; return; }
      rates = cryptoRates ? { ...fiatRates, ...cryptoRates } : fiatRates;
    }

    /** How long to leave a failed refresh alone before asking again. */
    const RETRY_AFTER_MS = 60_000;
    let lastFailure = 0;
    let lastCryptoFailure = 0;

    /**
     * The fetch itself belongs to the background, and asking for it is all this
     * script does. A fetch issued from a content script carries the visited
     * page's origin, which would hand open.er-api.com the address of every page
     * a price was hovered on, and it runs under the page's own CSP, so a site
     * with a strict `connect-src` blocked it outright and left the tooltip
     * empty. PRIVACY.md promises neither of those, and the background has both
     * the host permission and no page to answer to.
     */
    async function requestRefresh(): Promise<void> {
      // A rate endpoint that is down must not turn a page of prices into one
      // message per hover.
      if (Date.now() - lastFailure < RETRY_AFTER_MS) return;

      try {
        const result = await send<RefreshResult>(MESSAGE.REFRESH_RATES);
        if (!result?.ok) { lastFailure = Date.now(); return; }
        await readStoredRates();
      } catch (err) {
        lastFailure = Date.now();
        E('rate refresh failed', err);
      }
    }

    /** Same shape as the fiat refresh, and a failure counted separately: one
     * host being down must not stop the other from being asked. */
    async function requestCryptoRefresh(): Promise<void> {
      if (Date.now() - lastCryptoFailure < RETRY_AFTER_MS) return;

      try {
        const result = await send<RefreshResult>(MESSAGE.REFRESH_CRYPTO);
        // Skipped is not failed: the switch is off, or the permission is gone.
        // A timed backoff would be wrong in both directions, so this stops
        // asking entirely until a settings change says the answer may differ.
        if (result?.skipped) { cryptoUnavailable = true; return; }
        if (!result?.ok) { lastCryptoFailure = Date.now(); return; }
        await readStoredRates();
      } catch (err) {
        lastCryptoFailure = Date.now();
        E('crypto rate refresh failed', err);
      }
    }

    async function readStoredRates(): Promise<void> {
      const stored = await chrome.storage.local.get([
        STORAGE.RATES, STORAGE.RATES_TS, STORAGE.CRYPTO_RATES, STORAGE.CRYPTO_TS,
      ]);

      const parsed = parseRates(stored?.[STORAGE.RATES]);
      if (parsed) {
        fiatRates = parsed;
        const ts = stored?.[STORAGE.RATES_TS];
        ratesTimestamp = typeof ts === 'number' ? ts : 0;
      }

      // Null clears: a revoked permission wipes the stored table, and a tab
      // open at that moment must stop showing what it can no longer refresh.
      cryptoRates = parseCryptoTable(stored?.[STORAGE.CRYPTO_RATES]);
      const cryptoTs = stored?.[STORAGE.CRYPTO_TS];
      cryptoTimestamp = typeof cryptoTs === 'number' ? cryptoTs : 0;

      mergeRates();
    }

    function ensureRates(): Promise<void> {
      if (!ratesPromise) {
        ratesPromise = (async () => {
          try {
            await readStoredRates();
            if (!rates || ratesAge() > CACHE_DURATION_MS) await requestRefresh();
            if (cryptoNeeded()) await requestCryptoRefresh();
          } catch {
            if (!rates) await requestRefresh();
          }
        })().finally(() => { ratesPromise = null; });
      }
      return ratesPromise;
    }

    /**
     * A page priced in crypto needs the rate as much as a crypto row does, and
     * the target list says nothing about it: `0.05 BTC` on a page converts into
     * a euro row for a user who never added a crypto target. Detection follows
     * the switch, so the rates have to follow detection, and this latch is what
     * carries that across the two paths that find a price.
     *
     * Still nothing at rest: the latch is only ever set by a price already
     * found on this page, so a session that meets none makes no request.
     */
    let cryptoSourceSeen = false;

    /** Set when the background says it will not ask, cleared by a settings change. */
    let cryptoUnavailable = false;

    function cryptoNeeded(): boolean {
      if (!settings.cryptoEnabled || cryptoUnavailable) return false;
      if (!wantsCrypto(settings) && !cryptoSourceSeen) return false;
      return !cryptoRates || cryptoAge() > CRYPTO_CACHE_MS;
    }

    /** A crypto price we hold no rate for is the one thing that sets the latch. */
    function notePrice(code: string): boolean {
      if (!isCryptoCode(code) || rates?.[code]) return false;
      cryptoSourceSeen = true;
      return true;
    }

    /**
     * Absolute, because a clock set back leaves a timestamp in the future.
     * Signed arithmetic made that look infinitely fresh, so the rates were never
     * refreshed again and nothing warned about it either.
     */
    const ratesAge = (): number => Math.abs(Date.now() - ratesTimestamp);
    const ratesAreStale = (): boolean => ratesAge() > STALE_AFTER_MS;
    const cryptoAge = (): number => Math.abs(Date.now() - cryptoTimestamp);

    /**
     * A crypto row an hour old is not the same claim as a euro row an hour old,
     * so the warning is decided per row rather than once for the tooltip. The
     * fiat table being fresh says nothing about the other host.
     */
    function anyStale(conversions: readonly ConvertedPrice[]): boolean {
      if (ratesAreStale()) return true;
      return conversions.some((c) => isCryptoCode(c.currency.code)) &&
             cryptoAge() > CRYPTO_STALE_AFTER_MS;
    }

    // ── Currency resolution from the page ────────────────────────────────────

    // In order: the user's lock, the row a price sits in, the domain, what
    // earlier pages of this site said. `src/locale.ts` explains the order.

    const language = (): string => document.documentElement.lang || '';
    /** What pages of this site said about their currency. Filled in shortly. */
    let learned: FamilyChoice = {};

    let resolver: TokenResolver | undefined;
    /** Row resolvers, per row element, keyed on the row's text like detections. */
    let rowResolvers = new WeakMap<Element, { text: string; resolve: TokenResolver | undefined }>();

    function sources(context?: FamilyChoice) {
      return {
        locked: lockedCurrency(settings, hostname),
        usePage: settings.usePageContext,
        learned,
        context,
      };
    }

    function refreshResolver(): void {
      resolver = makeTokenResolver(hostname, language(), sources()) ?? undefined;
      rowResolvers = new WeakMap();
    }
    refreshResolver();

    /**
     * The resolver for one element: the page's, unless the row around it names
     * a currency. Only rows are asked, and only once per row text: most prices
     * sit in no row, and most rows name nothing.
     */
    function resolverFor(element: Element | null): TokenResolver | undefined {
      if (!element || !settings.usePageContext) return resolver;
      const context = rowContext(element);
      if (!context) return resolver;
      const text = context.row.textContent ?? '';
      const cached = rowResolvers.get(context.row);
      if (cached && cached.text === text) return cached.resolve;
      const resolve = makeTokenResolver(hostname, language(), sources(context.choice)) ?? undefined;
      rowResolvers.set(context.row, { text, resolve });
      return resolve;
    }

    /** Takes a new learned choice, and re-reads the page if it changes anything. */
    function setLearned(next: FamilyChoice): void {
      if (FAMILIES.every((family) => next[family] === learned[family])) return;
      learned = next;
      rereadPage();
    }

    /** Throws away everything read with the old resolver and reads it again. */
    function rereadPage(): void {
      refreshResolver();
      detectionCache = new WeakMap();
      dismiss();
      annotator?.refresh();
    }

    /**
     * Reads what the page says about its own currency, once, when the browser
     * is idle, and remembers it for the site. Only for a family neither the
     * lock nor the domain already answers: those outrank anything learned, so
     * storing it would add a site to the list for nothing.
     *
     * Never in a private window. Chrome's extension storage is shared with the
     * normal profile there, so a site learned in private would be listed, and
     * kept, where the user can see it after the window is gone. Never in a frame
     * either: an ad speaks for its own market, not for the site's.
     */
    let pageRead = false;
    function learnFromPage(): void {
      if (inFrame || !settings.usePageContext || chrome.extension?.inIncognitoContext) return;
      pageRead = true;
      const decided = new Set<string>(Object.keys(regionChoice(hostname, language())));
      const locked = lockedCurrency(settings, hostname);
      if (locked) decided.add(familyOfCode(locked) ?? '');
      let choice: FamilyChoice;
      try {
        choice = pageChoice(collectPageSignals(document));
      } catch (err) {
        E('page currency read failed', err);
        return;
      }
      for (const family of FAMILIES) if (decided.has(family)) delete choice[family];
      if (!Object.keys(choice).length) return;
      rememberSiteHint(hostname, choice)
        .then((merged) => { if (merged) setLearned(merged); })
        .catch((err) => E('site currency hint not saved', err));
    }

    /** Idle, and late: a shop's currency picker is often the last thing drawn. */
    const LEARN_DELAY_MS = 2500;
    let learnTimer: ReturnType<typeof setTimeout> | null = null;
    function scheduleLearning(): void {
      if (pageRead || learnTimer !== null) return;
      learnTimer = setTimeout(() => {
        learnTimer = null;
        const run = (): void => { if (listening) learnFromPage(); };
        if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 5000 });
        else run();
      }, LEARN_DELAY_MS);
    }

    readSiteHint(hostname)
      .then(setLearned)
      .catch(() => {});

    /** Builds nothing in the page until its first card. */
    const tooltip = createTooltip();

    // ── Detection cache ──────────────────────────────────────────────────────

    interface CachedDetection { text: string; prices: DetectedPrice[] }
    // Keyed on the element's text alone, so the resolver and the currency list
    // are not part of it. Changing either has to throw the whole thing away.
    let detectionCache = new WeakMap<Element, CachedDetection>();

    function detectWithCache(element: Element): DetectedPrice[] {
      const text = element.textContent ?? '';
      const cached = detectionCache.get(element);
      if (cached && cached.text === text) return cached.prices;

      const prices = detectPricesFromElement(element, resolverFor(element));
      detectionCache.set(element, { text, prices });
      return prices;
    }

    // ── Hitboxes ─────────────────────────────────────────────────────────────

    const MIN_HITBOX = 6;
    /** How far outside a rect the pointer may stray and still count as on it. */
    const HIT_PAD = 4;
    /** The gap between price and card, which the pointer has to cross to click. */
    const BRIDGE = 12;

    interface PriceHitbox {
      price: DetectedPrice;
      /** Re-measured on scroll: client rects are viewport-relative. */
      measure: () => DOMRect[];
      rects: DOMRect[];
    }

    let activeElement: Element | null = null;
    let hitboxes: PriceHitbox[] = [];
    let activeIndex = -1;
    let lastPointer = { x: 0, y: 0 };
    let hoverTimer: ReturnType<typeof setTimeout> | null = null;
    let moveRaf: number | null = null;
    let viewportRaf: number | null = null;
    let selectionRaf: number | null = null;

    function usableRects(rects: DOMRect[]): DOMRect[] {
      return rects.filter((r) => r.width >= MIN_HITBOX && r.height >= MIN_HITBOX);
    }

    /**
     * The inline badge standing behind a price, or in place of it. It counts as
     * the price: in `replace` style the text it covers has no size to point at.
     */
    function badgeBehind(node: Text, offset: number): Element | null {
      if (!annotator) return null;
      // From here to the first letter, not a copy of the rest: a price list in
      // one text node would otherwise be copied once per price.
      const rest = /\S/g;
      rest.lastIndex = offset;
      if (rest.test(node.data)) return null;
      for (const next of [node.nextSibling, node.parentElement?.nextSibling]) {
        if (next instanceof Element && annotator.priceOf(next)) return next;
      }
      return null;
    }

    function buildHitboxes(element: Element, prices: DetectedPrice[]): PriceHitbox[] {
      const positional = prices.filter(
        (p): p is DetectedPrice & { matchStart: number; matchEnd: number; textSource: 'full' | 'direct' } =>
          typeof p.matchStart === 'number' &&
          typeof p.matchEnd === 'number' &&
          (p.textSource === 'full' || p.textSource === 'direct')
      );
      if (!positional.length) return [];

      const segments = collectSegments(element, positional[0].textSource === 'direct');
      if (!segments.length) return [];

      const result: PriceHitbox[] = [];
      let index = 0;

      for (const price of positional) {
        while (index < segments.length && segments[index].end <= price.matchStart) index++;
        if (index >= segments.length) break;

        const startSegment = segments[index];
        if (price.matchStart < startSegment.start || price.matchStart > startSegment.end) continue;

        let endIndex = index;
        while (endIndex < segments.length && segments[endIndex].end < price.matchEnd) endIndex++;
        if (endIndex >= segments.length) break;

        const endSegment = segments[endIndex];
        if (price.matchEnd < endSegment.start || price.matchEnd > endSegment.end) continue;

        const range = document.createRange();
        range.setStart(startSegment.node, price.matchStart - startSegment.start);
        range.setEnd(endSegment.node, price.matchEnd - endSegment.start);

        // The Range is kept, not just its rects: scrolling moves the price and
        // the tooltip has to follow it rather than vanish.
        const badge = badgeBehind(endSegment.node, price.matchEnd - endSegment.start);
        const measure = () =>
          usableRects([...range.getClientRects(), ...(badge?.getClientRects() ?? [])]);
        const rects = measure();
        if (rects.length) result.push({ price, measure, rects });
        index = endIndex;
      }
      return result;
    }

    /** Index of the hitbox under the pointer, and which of its rects. */
    function hitTest(x: number, y: number): { index: number; rect: DOMRect } | null {
      for (let i = 0; i < hitboxes.length; i++) {
        for (const rect of hitboxes[i].rects) {
          if (x >= rect.left - HIT_PAD && x <= rect.right + HIT_PAD &&
              y >= rect.top - HIT_PAD && y <= rect.bottom + HIT_PAD) {
            return { index: i, rect };
          }
        }
      }
      return null;
    }

    function withinCard(x: number, y: number): boolean {
      const rect = tooltip.rect();
      if (!rect || rect.width === 0) return false;
      return x >= rect.left - BRIDGE && x <= rect.right + BRIDGE &&
             y >= rect.top - BRIDGE && y <= rect.bottom + BRIDGE;
    }

    // ── Showing ──────────────────────────────────────────────────────────────

    /** A hover that landed before the rates did, replayed once they arrive. */
    let pending: { price: DetectedPrice; rect: DOMRect; near: Element | null } | null = null;

    const anchorAt = (rect: DOMRect): TooltipAnchor =>
      ({ x: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom });

    /** `near` is the element the price was read in: it can sit in a modal dialog. */
    function show(price: DetectedPrice, rect: DOMRect, near: Element | null): void {
      // A price in an asset we hold no rate for is worth waiting for, exactly
      // like the first hover of a session: the alternative is a tooltip that
      // never appears and never says why.
      const unpriced = notePrice(price.currencyCode);

      // A tab left open for a week converted at week-old rates: the staleness
      // check only ever ran when there were no rates at all.
      if (rates && !unpriced && (ratesAge() > CACHE_DURATION_MS || cryptoNeeded())) void ensureRates();

      if (!rates || unpriced) {
        pending = { price, rect, near };
        ensureRates().then(() => {
          const queued = pending;
          pending = null;
          // Not `rates` alone: a crypto refresh that failed leaves the fiat
          // table in place, and replaying the hover would only hide again.
          if (queued && rates?.[queued.price.currencyCode]) show(queued.price, queued.rect, queued.near);
        });
        return;
      }

      pending = null;
      const conversions = convertPrice(
        price, rates, displayCurrencies(settings), settings.rounding, bankFee(settings)
      );
      // Nothing to say is not the same as an empty tooltip: a rate table that
      // does not know this currency should stay silent.
      if (!conversions.length) { hide(); return; }

      tooltip.show({
        source: price,
        conversions,
        base: settings.baseCurrency,
        stale: anyStale(conversions),
        bankFeePercent: settings.bankFeePercent,
      }, anchorAt(rect), near);
    }

    function hide(): void {
      pending = null;
      tooltip.hide();
    }

    // Only the base is the user's own money. A target is a currency to show,
    // not one to stay quiet about: with the old first-run targets, USD and GBP,
    // a fresh install showed nothing on amazon.com or amazon.co.uk. A price in
    // a target lists the base and the other targets; `convertPrice` already
    // leaves its own row out.
    function isOwnCurrency(price: DetectedPrice): boolean {
      return price.currencyCode === settings.baseCurrency;
    }

    // ── What opened the tooltip ──────────────────────────────────────────────

    /**
     * The pointer, a selection or the keyboard focus. Each closes only what it
     * opened: a pointer passing by must not take away the price of a selection.
     */
    let shownBy: 'pointer' | 'selection' | 'focus' = 'pointer';

    /** The prices of an element, or of its parent, ready to be pointed at. */
    function readPrices(target: Element): { element: Element; boxes: PriceHitbox[] } | null {
      let element = annotator?.priceOf(target) ? target.parentElement ?? target : target;
      let found = detectWithCache(element);
      if (!found.length && element.parentElement) {
        const parentPrices = detectWithCache(element.parentElement);
        if (parentPrices.length) { found = parentPrices; element = element.parentElement; }
      }

      const prices = found.filter((p) => !isOwnCurrency(p));
      if (!prices.length) return null;

      let boxes = buildHitboxes(element, prices);
      // Semantic detection (itemprop, data-price) reports no text offsets, so
      // it produces no range. Without this fallback those prices build no
      // hitbox and silently never show a tooltip.
      if (!boxes.length && prices[0].matchStart === undefined) {
        const measure = () => usableRects([...element.getClientRects()]);
        const rects = measure();
        if (rects.length) boxes = [{ price: prices[0], measure, rects }];
      }
      return { element, boxes };
    }

    function dismiss(): void {
      clearHover();
      hide();
    }

    // ── Pointer ──────────────────────────────────────────────────────────────

    function clearHover(): void {
      if (hoverTimer !== null) { clearTimeout(hoverTimer); hoverTimer = null; }
      if (moveRaf !== null) { cancelAnimationFrame(moveRaf); moveRaf = null; }
      document.removeEventListener('mousemove', onMouseMove);
      activeElement = null;
      hitboxes = [];
      activeIndex = -1;
      shownBy = 'pointer';
    }

    function arm(target: Element, x: number, y: number): void {
      try {
        const read = readPrices(target);
        if (!read) { if (shownBy === 'pointer') hide(); return; }
        if (!read.boxes.length) return;

        const wasShownBy = shownBy;
        const previous = { hitboxes, activeIndex };
        hitboxes = read.boxes;
        const hit = hitTest(x, y);
        // Beside the price, not on it: what a selection or the focus opened stays.
        if (!hit && wasShownBy !== 'pointer' && tooltip.visible) {
          ({ hitboxes, activeIndex } = previous);
          return;
        }

        activeElement = read.element;
        shownBy = 'pointer';
        activeIndex = -1;
        document.addEventListener('mousemove', onMouseMove, { passive: true });
        if (hit) {
          activeIndex = hit.index;
          show(hitboxes[hit.index].price, hit.rect, activeElement);
        }
      } catch (err) {
        E('arm failed', err);
        dismiss();
      }
    }

    /** The element inside an open shadow root the pointer was last seen on. */
    let shadowTarget: Element | null = null;

    /**
     * What an event is really about. Seen from the document, everything inside a
     * shadow root is its host, and a product card built as a web component then
     * has no price in it at all.
     */
    function deepTarget(e: Event): Element | null {
      const target = e.target as Element | null;
      if (!target?.shadowRoot) { shadowTarget = null; return target; }
      shadowTarget = (e.composedPath()[0] as Element | undefined) ?? target;
      return shadowTarget;
    }

    function onMouseOver(e: MouseEvent): void {
      pointerOver(deepTarget(e), e.clientX, e.clientY);
    }

    function pointerOver(target: Element | null, x: number, y: number): void {
      if (!target || target === tooltip.host) return;

      // Inside the element we already armed: mousemove owns the decision.
      if (activeElement && (target === activeElement || activeElement.contains(target))) return;

      // Crossing the gap towards the tooltip. The pointer leaves the price and
      // passes over its container, whose mouseover would otherwise clear the
      // hover and take the tooltip away before it can be clicked. mousemove and
      // mouseout already make that exception; this is the third way in.
      if (activeIndex !== -1 && withinCard(x, y)) return;

      if (hoverTimer !== null) clearTimeout(hoverTimer);
      if (activeElement) dismiss();

      lastPointer = { x, y };

      // Hover intent. Everything expensive (textContent, the regex, building
      // ranges) happens here and nowhere else, so sweeping the pointer across
      // a page of prices costs nothing at all.
      const delay = settings.hoverDelayMs;
      if (delay <= 0) { arm(target, x, y); return; }
      hoverTimer = setTimeout(() => {
        hoverTimer = null;
        // Where the pointer is now, not where it crossed the border. Those are
        // the same point only when the element is no wider than its text: enter
        // a 220 px table cell from the left, stop on the 74 px price inside it,
        // and the entry point is 28 px of empty margin away from the price. The
        // tooltip then waited for a mousemove that never came, because the
        // pointer had already stopped where the user wanted it.
        if (target.isConnected) arm(target, lastPointer.x, lastPointer.y);
      }, delay);
    }

    /**
     * The only thing that runs on every pointer move whether or not anything is
     * armed, and it is two numbers: the hover delay above reads them when it
     * fires. `onMouseMove` cannot do this job, since it is attached by `arm` and
     * so is absent for the whole delay.
     *
     * It also stands in for `mouseover` inside a shadow root: the event of a move
     * between two elements of the same root never leaves it.
     */
    function trackPointer(e: MouseEvent): void {
      lastPointer = { x: e.clientX, y: e.clientY };
      if (!(e.target as Element | null)?.shadowRoot) return;
      const before = shadowTarget;
      const target = deepTarget(e);
      if (target !== before) pointerOver(target, e.clientX, e.clientY);
    }

    function onMouseMove(e: MouseEvent): void {
      lastPointer = { x: e.clientX, y: e.clientY };
      if (moveRaf !== null) return;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = null;
        const { x, y } = lastPointer;
        const hit = hitTest(x, y);

        if (!hit) {
          // The pointer may be crossing the gap towards a tooltip it is allowed
          // to click. Losing the tooltip halfway there would make copy useless.
          if (activeIndex !== -1 && withinCard(x, y)) return;
          if (activeIndex === -1) return;
          activeIndex = -1;
          hide();
          return;
        }

        if (hit.index === activeIndex) return;
        activeIndex = hit.index;
        show(hitboxes[hit.index].price, hit.rect, activeElement);
      });
    }

    function onMouseOut(e: MouseEvent): void {
      if (hoverTimer !== null) { clearTimeout(hoverTimer); hoverTimer = null; }
      if (shownBy !== 'pointer') return;

      const related = e.relatedTarget as Element | null;
      // Moving onto the tooltip itself, or deeper into the armed element.
      if (related && (related === tooltip.host || (activeElement && activeElement.contains(related)))) return;
      // Where the pointer went, not where it was. mouseout fires before the
      // mousemove that updates lastPointer, so the old reading was still inside
      // the price: a pointer moving fast enough to clear the gap in one sample
      // lost the tooltip on the way to clicking it.
      if (related && withinCard(e.clientX, e.clientY)) return;

      dismiss();
    }

    // ── Viewport ─────────────────────────────────────────────────────────────

    function onViewportChange(): void {
      if (hoverTimer !== null) { clearTimeout(hoverTimer); hoverTimer = null; }
      if (!hitboxes.length) return;
      if (viewportRaf !== null) return;

      viewportRaf = requestAnimationFrame(() => {
        viewportRaf = null;
        // Scrolling used to hide the tooltip outright, so a nudge of the wheel
        // while reading a price made it disappear until the pointer left the
        // element and came back. The price moved; follow it.
        for (const box of hitboxes) box.rects = box.measure();

        if (activeIndex === -1) return;
        const rects = hitboxes[activeIndex]?.rects ?? [];
        if (!rects.length) { activeIndex = -1; hide(); return; }

        const rect = rects.find((r) => r.bottom > 0 && r.top < window.innerHeight) ?? rects[0];
        if (rect.bottom <= 0 || rect.top >= window.innerHeight) { activeIndex = -1; hide(); return; }

        tooltip.move(anchorAt(rect));
      });
    }

    // ── Selection ────────────────────────────────────────────────────────────

    function readSelection(): { box: PriceHitbox; near: Element | null } | null {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return null;
      const text = selection.toString().trim();
      if (!text || text.length > 120) return null;

      const range = selection.getRangeAt(0).cloneRange();
      const anchor = range.commonAncestorContainer;
      const near = anchor instanceof Element ? anchor : anchor.parentElement;
      const price = detectPriceFromText(text, resolverFor(near));
      if (!price || isOwnCurrency(price)) return null;

      const measure = () => usableRects([range.getBoundingClientRect()]);
      const rects = measure();
      return rects.length ? { box: { price, measure, rects }, near } : null;
    }

    function onSelectionChange(): void {
      if (selectionRaf !== null) cancelAnimationFrame(selectionRaf);
      selectionRaf = requestAnimationFrame(() => {
        selectionRaf = null;
        try {
          const read = readSelection();
          if (!read) {
            // The selection the card was about is gone, and so is the card.
            if (shownBy === 'selection') dismiss();
            return;
          }
          // Copying a row takes the selection and gives it back, which must not
          // redraw the card over its own "Copied".
          const shown = shownBy === 'selection' && tooltip.visible ? hitboxes[activeIndex] : undefined;
          if (shown && shown.price.matchedText === read.box.price.matchedText &&
              shown.rects[0]!.x === read.box.rects[0]!.x && shown.rects[0]!.y === read.box.rects[0]!.y) return;
          clearHover();
          shownBy = 'selection';
          hitboxes = [read.box];
          activeIndex = 0;
          show(read.box.price, read.box.rects[0]!, read.near);
        } catch (err) {
          E('selection handling failed', err);
        }
      });
    }

    // ── Keyboard ─────────────────────────────────────────────────────────────

    /** A focused product card is a few lines; past this it is a whole panel. */
    const MAX_FOCUS_TEXT = 400;

    /**
     * What the pointer gets by hovering, the keyboard gets by landing on a link
     * or a button that prints a price. `:focus-visible` is the browser's own
     * answer to whether the focus came from the keyboard.
     */
    function onFocusIn(e: FocusEvent): void {
      const target = deepTarget(e);
      if (!target || target === tooltip.host || tooltip.copying) return;
      // A field takes `:focus-visible` from a click as well, and nobody wants a
      // card over what they type.
      if (target.matches('input, textarea, select') || (target as HTMLElement).isContentEditable) return;
      try {
        if (!target.matches(':focus-visible') || (target.textContent ?? '').length > MAX_FOCUS_TEXT) return;
        const read = readPrices(target);
        const box = read?.boxes[0];
        // `Add to cart` prints no price: the one beside it is not its own.
        if (!read || !box || !target.contains(read.element)) return;
        clearHover();
        shownBy = 'focus';
        hitboxes = [box];
        activeIndex = 0;
        show(box.price, box.rects[0]!, read.element);
      } catch (err) {
        E('focus handling failed', err);
      }
    }

    function onFocusOut(e: FocusEvent): void {
      if (shownBy !== 'focus' || tooltip.copying) return;
      // Into the card is where its rows are copied from.
      if (tooltip.host && e.relatedTarget === tooltip.host) return;
      dismiss();
    }

    /** The page gets the key as well: it may have a dialog of its own to close. */
    function onKeyDown(e: KeyboardEvent): void {
      if (!tooltip.visible) return;
      // A link that is followed inside one page can go without a `focusout`.
      if (e.key === 'Enter' && shownBy === 'focus' && e.target !== tooltip.host) { dismiss(); return; }
      if (e.key !== 'Escape') return;
      // The hitboxes stay, so the card does not come back under a still pointer.
      hide();
    }

    // ── Inline mode ──────────────────────────────────────────────────────────

    let annotator: ReturnType<typeof createInlineAnnotator> | null = null;

    function syncInlineMode(): void {
      if (settings.inlineMode && !annotator) {
        annotator = createInlineAnnotator({
          settings: () => settings,
          rates: () => rates,
          resolver: resolverFor,
          // Inline never hovers anything, so this is its only way of saying it
          // met a crypto price. The refresh that follows re-runs the pass.
          onUnpriced: (code) => { if (notePrice(code)) void ensureRates(); },
        });
        // Inline mode is the one path that needs rates before any interaction.
        ensureRates().then(() => annotator?.refresh());
      } else if (!settings.inlineMode && annotator) {
        annotator.destroy();
        annotator = null;
      } else {
        annotator?.refresh();
      }
    }

    // ── Wiring ───────────────────────────────────────────────────────────────

    let listening = false;

    function startListening(): void {
      if (listening) return;
      listening = true;
      document.addEventListener('mousemove', trackPointer, { passive: true });
      document.addEventListener('mouseover', onMouseOver, { passive: true });
      document.addEventListener('mouseout', onMouseOut, { passive: true });
      document.addEventListener('selectionchange', onSelectionChange, { passive: true });
      document.addEventListener('focusin', onFocusIn, { passive: true });
      document.addEventListener('focusout', onFocusOut, { passive: true });
      window.addEventListener('keydown', onKeyDown, { passive: true, capture: true });
      document.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
      window.addEventListener('resize', onViewportChange, { passive: true });
      syncInlineMode();
      scheduleLearning();
    }

    function stopListening(): void {
      if (!listening) return;
      listening = false;
      document.removeEventListener('mousemove', trackPointer);
      document.removeEventListener('mouseover', onMouseOver);
      document.removeEventListener('mouseout', onMouseOut);
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
      if (selectionRaf !== null) { cancelAnimationFrame(selectionRaf); selectionRaf = null; }
      if (viewportRaf !== null) { cancelAnimationFrame(viewportRaf); viewportRaf = null; }
      dismiss();
      annotator?.destroy();
      annotator = null;
      tooltip.destroy();
      if (learnTimer !== null) { clearTimeout(learnTimer); learnTimer = null; }
    }

    function applySettings(next: Settings): void {
      const wasActive = isActiveOn(settings, hostname);
      settings = next;
      refreshResolver();
      setCryptoDetection(settings.cryptoEnabled);
      // The switch or the permission may be what changed, so the refusal the
      // background gave last time no longer stands.
      cryptoUnavailable = false;

      const active = isActiveOn(settings, hostname);
      if (!active) { stopListening(); return; }

      if (!wasActive) { startListening(); return; }

      // A changed resolver or currency list invalidates every cached detection.
      detectionCache = new WeakMap();
      dismiss();
      syncInlineMode();
      // Page context may just have been switched on.
      scheduleLearning();
    }

    const unwatch = watchSettings(applySettings);

    const onRatesChanged: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
      if (area !== 'local') return;
      if (changes[STORAGE.RATES]) {
        const next = parseRates(changes[STORAGE.RATES].newValue);
        if (next) {
          const first = !rates;
          fiatRates = next;
          mergeRates();
          lastFailure = 0;
          // Inline mode gives up when it runs with no rates, and a first fetch
          // that finished after the page did left the page bare for good.
          if (first) annotator?.refresh();
        }
      }
      if (changes[STORAGE.RATES_TS]) {
        const ts = changes[STORAGE.RATES_TS].newValue;
        if (typeof ts === 'number') ratesTimestamp = ts;
      }
      if (changes[STORAGE.CRYPTO_RATES]) {
        // Undefined here is a removal, which is what revoking the permission
        // does. Badges priced against a table we no longer hold come off.
        cryptoRates = parseCryptoTable(changes[STORAGE.CRYPTO_RATES].newValue);
        mergeRates();
        lastCryptoFailure = 0;
        annotator?.refresh();
      }
      if (changes[STORAGE.SITE_HINTS]) {
        // Another tab learned this site, or the options page forgot it.
        const hints = parseSiteHints(changes[STORAGE.SITE_HINTS].newValue);
        const host = normalizeHostname(hostname);
        setLearned(Object.hasOwn(hints, host) ? hints[host].c : {});
      }
      if (changes[STORAGE.CRYPTO_TS]) {
        const ts = changes[STORAGE.CRYPTO_TS].newValue;
        cryptoTimestamp = typeof ts === 'number' ? ts : 0;
      }
    };
    chrome.storage.onChanged.addListener(onRatesChanged);

    const entry = entered?.();
    if (isActiveOn(settings, hostname)) {
      startListening();
      // The events that came while this frame woke up were spent on that.
      if (entry instanceof MouseEvent) onMouseOver(entry);
      else if (entry instanceof FocusEvent) onFocusIn(entry);
    }

    // 'pagehide' rather than the deprecated 'unload'. `persisted` means the page
    // is going into the back/forward cache with this script still loaded, so
    // tearing down would kill the tooltip for the rest of that page's life.
    window.addEventListener('pagehide', (event) => {
      if (event.persisted) { dismiss(); return; }
      stopListening();
      unwatch();
      chrome.storage.onChanged.removeListener(onRatesChanged);
    });
  },
});
