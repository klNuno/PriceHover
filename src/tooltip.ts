import { flagToCountryCode } from './currencies';
import { formatCurrencyAmount, formatCurrencyRange } from './formatter';
import { t, uiLocale } from './i18n';
import { MESSAGE, send } from './messages';
import type { FlagImages } from './messages';
import { INLINE_ATTR } from './text';
import styles from './tooltip.css?inline';
import type { ConvertedPrice, DetectedPrice } from './types';

/**
 * The card that shows a conversion, in a closed shadow root of its own.
 *
 * Plain DOM on purpose. A framework was two thirds of what every page on the
 * web had to parse for a card most of them never open.
 */

export interface TooltipContent {
  source: DetectedPrice;
  conversions: ConvertedPrice[];
  /** The user's own currency, whose row stands out. */
  base: string;
  /** Rates older than the staleness threshold, so the tooltip can say so. */
  stale: boolean;
  bankFeePercent: number;
}

/** Where the price is on screen: its middle, and the edges the card may sit on. */
export interface TooltipAnchor { x: number; top: number; bottom: number }

export interface Tooltip {
  /** `near` is an element of the page the price belongs to. */
  show(content: TooltipContent, anchor: TooltipAnchor, near: Element | null): void;
  /** Follows a price that moved, without replaying the entrance. */
  move(anchor: TooltipAnchor): void;
  hide(): void;
  readonly visible: boolean;
  /** Focus is making a round trip through the card, and says nothing about the user. */
  readonly copying: boolean;
  /** The card is in a closed shadow root: events and queries only see this. */
  readonly host: Element | null;
  /** Where the card is, for a pointer travelling to it. */
  rect(): DOMRect | null;
  destroy(): void;
}

const MARGIN = 8;
const GAP = 8;

/**
 * Every declaration is `!important` because the host sits in the page's own
 * document, where `div { display: none !important }` is one ad blocker list
 * away. `display` also keeps the card on screen in a browser with no popovers.
 */
const HOST_STYLE = [
  'all:initial', 'display:block', 'position:fixed', 'inset:0 auto auto 0', 'width:100%', 'height:0',
  'margin:0', 'padding:0', 'border:0', 'overflow:visible', 'background:none', 'direction:ltr',
  'pointer-events:none', 'z-index:2147483647',
].map((rule) => `${rule} !important`).join(';');

/** The parent across a shadow boundary, or `null` at the top of the document. */
function parentAcross(element: Element): Element | null {
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

/**
 * Where the host goes. An open modal dialog makes the rest of the page inert,
 * so a card outside it could be seen and not clicked.
 */
function hostParent(near: Element | null): Element {
  for (let el = near; el; el = parentAcross(el)) {
    if (el.nodeName !== 'DIALOG') continue;
    try { if (el.matches(':modal')) return el; } catch { return el; }
  }
  return document.documentElement;
}

/** Artwork already asked for, for as long as the page lives. */
const flags = new Map<string, Promise<string>>();

/** One message for a whole card, and none for a card like the last one. */
function requestFlags(countries: string[]): void {
  const missing = countries.filter((country) => country && !flags.has(country));
  if (!missing.length) return;
  const images = send<FlagImages>(MESSAGE.FLAGS, { countries: missing });
  for (const country of missing) {
    flags.set(country, images.then((all) => {
      // No answer is a worker that was not there, and the next card may find it.
      if (!all) flags.delete(country);
      return all?.[country] ?? '';
    }));
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className: string, text = ''
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** Selecting text can be what opened the card, and copying collapses the selection. */
function snapshotSelection(): Range | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  try { return selection.getRangeAt(0).cloneRange(); } catch { return null; }
}

function restoreSelection(range: Range | null): void {
  const selection = range && document.getSelection();
  if (!selection) return;
  try {
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // The nodes the range pointed at can be gone by now: an SPA re-rendering
    // under a copy is not an error worth surfacing.
  }
}

/**
 * The synchronous route, tried first.
 *
 * `execCommand` is deprecated and answers immediately with a boolean this code
 * can act on. `navigator.clipboard.writeText` runs in the page's permission
 * context and was observed neither resolving nor rejecting there, so it is kept
 * only as a fallback, and only raced against a timeout.
 *
 * The scratch textarea goes in our shadow root, never in `document.body`: a
 * node holding the converted amount in the page's own DOM tells the site the
 * user's currency for as long as it is there.
 */
function copyViaSelection(text: string, shadow: ShadowRoot): boolean {
  const scratch = document.createElement('textarea');
  scratch.value = text;
  scratch.setAttribute('readonly', '');
  // Off-screen, not invisible. A textarea at 1px with `opacity: 0` cannot be
  // reliably selected: the copy silently returned false about half the time.
  scratch.style.cssText =
    'position:absolute;left:-9999px;top:0;' +
    'width:2em;height:2em;padding:0;border:0;margin:0;outline:0;box-shadow:none;background:transparent;';

  // A `copy` event is composed, so it crosses the shadow boundary and reaches
  // the page unless it is stopped here. A page listener that gets it can read
  // the payload, or call `preventDefault()` and write its own text while
  // `execCommand` still answers true, which would make this show "Copied" for
  // something the site chose. A capture listener still runs before this one,
  // so its `preventDefault()` is checked rather than assumed away.
  let hijacked = false;
  scratch.addEventListener('copy', (event) => {
    hijacked = event.defaultPrevented;
    event.stopPropagation();
  });
  shadow.appendChild(scratch);

  const range = snapshotSelection();
  // For anything focused inside a closed shadow root `document.activeElement`
  // is the host, and focusing that is a no-op that loses what the page had: a
  // half-typed search box, an IME composition.
  const active = document.activeElement as HTMLElement | null;
  const previous = active && active !== shadow.host ? active : null;

  scratch.focus({ preventScroll: true });
  scratch.setSelectionRange(0, text.length);

  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  scratch.remove();
  previous?.focus?.({ preventScroll: true });
  restoreSelection(range);
  return ok && !hijacked;
}

/** How long a clipboard promise may stay silent before the click gives up on it. */
const CLIPBOARD_TIMEOUT_MS = 500;
const COPIED_MS = 1200;

export function createTooltip(): Tooltip {
  let host: HTMLDivElement | null = null;
  let shadow: ShadowRoot | null = null;
  /** Kept between cards: a live region has to exist before what it announces. */
  let slot: HTMLDivElement | null = null;
  let card: HTMLDivElement | null = null;
  let size = { width: 0, height: 0 };
  let anchor: TooltipAnchor = { x: 0, top: 0, bottom: 0 };
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let copying = false;

  function build(): HTMLDivElement {
    host = document.createElement('div');
    host.setAttribute(INLINE_ATTR, '1');
    host.style.cssText = HOST_STYLE;
    shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = styles;
    slot = document.createElement('div');
    slot.lang = uiLocale();
    slot.setAttribute('aria-live', 'polite');
    // Pressing a row must not take the focus or the selection from the page.
    slot.addEventListener('mousedown', (event) => event.preventDefault());
    shadow.append(style, slot);
    return host;
  }

  /** Puts the host in the document, above whatever the page last opened. */
  function raise(near: Element | null): void {
    const element = host ?? build();
    const parent = hostParent(near);
    if (element.parentNode !== parent) parent.appendChild(element);
    if (typeof element.showPopover !== 'function') return;
    try {
      element.popover = 'manual';
      // The top layer is a stack, and a dialog opened since the last card is
      // above it until the card is taken out and put back.
      if (element.matches(':popover-open')) element.hidePopover();
      element.showPopover();
    } catch {
      // Refused in a document that is going away; `position: fixed` stands.
    }
  }

  function measure(): void {
    if (!card) return;
    // Not `getBoundingClientRect`, which would see the entrance animation.
    size = { width: card.offsetWidth, height: card.offsetHeight };
  }

  function place(): void {
    if (!card) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(MARGIN, Math.min(anchor.x - size.width / 2, vw - size.width - MARGIN));

    // Above when it fits, below when it does not, and on the roomier side when
    // neither does.
    const fitsAbove = anchor.top - GAP - size.height >= MARGIN;
    const fitsBelow = anchor.bottom + GAP + size.height <= vh - MARGIN;
    const above = fitsAbove || (!fitsBelow && anchor.top > vh - anchor.bottom);
    const top = above ? anchor.top - GAP - size.height : anchor.bottom + GAP;

    card.style.left = `${left}px`;
    card.style.top = `${Math.max(MARGIN, Math.min(top, vh - size.height - MARGIN))}px`;
    card.style.setProperty('--ph-from', above ? '4px' : '-4px');
  }

  function row(conversion: ConvertedPrice, base: string): HTMLLIElement {
    const { currency, formatted, formattedMax } = conversion;
    const amount = formattedMax ? `${formatted} – ${formattedMax}` : formatted;

    const button = el('button', currency.code === base ? 'ph-item ph-base' : 'ph-item');
    button.type = 'button';
    button.title = t('tooltipCopyHint');
    // Same box whether the artwork has arrived or not, so nothing moves.
    const flag = el('span', 'ph-flag');
    const country = flagToCountryCode(currency.flag);
    const glyph = (): void => { flag.className = 'ph-flag-fb'; flag.textContent = currency.flag; };
    const artwork = flags.get(country);
    if (artwork) {
      void artwork.then((source) => {
        if (!source) { glyph(); return; }
        const image = el('img', 'ph-flag');
        image.alt = '';
        image.src = source;
        flag.replaceWith(image);
      });
    } else {
      glyph();
    }
    button.append(flag, el('span', 'ph-item-code', currency.code), el('span', 'ph-item-amount', amount));
    button.addEventListener('click', () => { void copy(button, amount); });

    const item = document.createElement('li');
    item.append(button);
    return item;
  }

  function markCopied(button: HTMLElement): void {
    if (!button.isConnected) return;
    clearTimeout(copiedTimer);
    card?.querySelector('.ph-copied')?.remove();
    const label = el('span', 'ph-copied', t('tooltipCopied'));
    button.append(label);
    measure();
    place();
    copiedTimer = setTimeout(() => { label.remove(); measure(); place(); }, COPIED_MS);
  }

  async function copy(button: HTMLElement, text: string): Promise<void> {
    if (!shadow) return;
    copying = true;
    const done = copyViaSelection(text, shadow);
    copying = false;
    if (done) { markCopied(button); return; }
    if (!navigator.clipboard) return;

    // Raced, never plainly awaited: a clipboard promise that settles neither
    // way is a real state this API gets into, and awaiting one means the user
    // clicks and nothing ever happens: no copy, no error, no console entry.
    const write = navigator.clipboard.writeText(text).then(() => true, () => false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const raced = await Promise.race([
      write,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), CLIPBOARD_TIMEOUT_MS); }),
    ]);
    clearTimeout(timer);

    // Saying "Copied" when nothing was copied is worse than saying nothing.
    // Past the timeout the write may still land, and it is confirmed late, on
    // this very row: `markCopied` ignores a card that has been replaced.
    if (raced ?? (await write)) markCopied(button);
  }

  function render(content: TooltipContent): HTMLDivElement {
    const { source, conversions, base } = content;
    const next = el('div', 'ph-card');
    next.setAttribute('role', 'tooltip');

    const header = el('div', 'ph-header');
    header.append(el('span', 'ph-source', source.amountMax === undefined
      ? formatCurrencyAmount(source.amount, source.currencyCode, 'source')
      : formatCurrencyRange(source.amount, source.amountMax, source.currencyCode, 'source')));
    requestFlags(conversions.map(({ currency }) => flagToCountryCode(currency.flag)));
    const list = el('ul', 'ph-list');
    list.append(...conversions.map((conversion) => row(conversion, base)));
    next.append(header, el('div', 'ph-divider'), list);

    if (conversions.some((c) => c.feeIncluded)) {
      const percent = new Intl.NumberFormat(uiLocale(), { style: 'percent', maximumFractionDigits: 2 })
        .format(content.bankFeePercent / 100);
      next.append(el('p', 'ph-note', t('tooltipFee', [base, percent])));
    }
    if (source.inferred) next.append(el('p', 'ph-note', t('tooltipInferred')));
    if (content.stale) next.append(el('p', 'ph-note ph-warn', t('ratesStale')));
    return next;
  }

  function hide(): void {
    if (!card) return;
    clearTimeout(copiedTimer);
    card.remove();
    card = null;
    try { if (host?.matches(':popover-open')) host.hidePopover(); } catch { /* no popovers here */ }
  }

  return {
    show(content, at, near) {
      clearTimeout(copiedTimer);
      anchor = at;
      card?.remove();
      raise(near);
      card = render(content);
      slot!.append(card);
      measure();
      place();
    },
    move(at) {
      anchor = at;
      place();
    },
    hide,
    get visible() { return card !== null; },
    get copying() { return copying; },
    get host() { return host; },
    rect: () => card?.getBoundingClientRect() ?? null,
    destroy() {
      hide();
      host?.remove();
      host = shadow = slot = null;
    },
  };
}
