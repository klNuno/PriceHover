import { isPriceWord, isScaleLetter, isSuffixToken } from './tokens';

/** A stretch of an element's text, and the node that holds it. */
export interface TextSegment { node: Text; start: number; end: number }

/** Marks everything the extension writes into a page. */
export const INLINE_ATTR = 'data-pricehover';

/** Text that is not on screen, or that the extension put there itself. */
const UNREAD_SELECTOR = `script, style, [${INLINE_ATTR}]`;

/**
 * The text nodes a price can be read from, with their offsets. Detection and
 * hitboxes both start from this list, which is what keeps an offset found by
 * one valid for the other.
 *
 * `directOnly` keeps the element's own text nodes and the superscripts among
 * them: `$49<sup>99</sup>` is one price, in a paragraph as in a price tag.
 */
export function collectSegments(element: Element, directOnly: boolean): TextSegment[] {
  const segments: TextSegment[] = [];
  let offset = 0;
  const push = (node: Node): void => {
    const length = (node as Text).data.length;
    if (!length) return;
    segments.push({ node: node as Text, start: offset, end: offset + length });
    offset += length;
  };
  const walk = (root: Node): void => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (parent && parent !== element && parent.closest(UNREAD_SELECTOR)) continue;
      push(node);
    }
  };

  if (!directOnly) { walk(element); return segments; }
  for (const node of element.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) push(node);
    else if (node.nodeName === 'SUP') walk(node);
  }
  return segments;
}

/**
 * Stands between a number and the raised digits after it. A private use
 * character, so no page prints one and no letter or digit class matches it.
 */
export const RAISED = '\uE000';

/** Font size below which digits beside bigger ones read as raised. */
const RAISED_RATIO = 0.75;

/** `20% off`, `24 reviews`, `30-day returns`, `24/7`, `50+ sold`: a number that is not money. */
function countsSomething(text: string): boolean {
  const behind = /^\s*\d+(?:\s*(%|\+|[-‐‑–]\s*\p{L}|[/:×]\s*\d)|\s+(\p{L}[\p{L}.]*))/u.exec(text);
  if (!behind) return false;
  return behind[1] !== undefined || !(isPriceWord(behind[2]!) || /^(?:ea\.?|each|per|pro|par|por|al|la|le)$/i.test(behind[2]!));
}

/** `God of War 2`, `PS5`, `Pack of 12`: a number that belongs to the word before it. */
function endsWithNamedNumber(text: string): boolean {
  const word = /(?:^|[^\p{L}])(\p{L}[\p{L}.]*)(?:\s*|-)\d+\s*$/u.exec(text)?.[1];
  return word !== undefined && !isPriceWord(word);
}

const inOtherCell = (a: Element, b: Element): boolean => a.closest('td, th') !== b.closest('td, th');

/**
 * `$49⁹⁹` is how half of retail prints $49.99: the cents in a superscript, or in
 * smaller type, with no separator in the text. Read as text alone it is $4999.
 */
function isRaised(node: Text, previous: Text): boolean {
  const parent = node.parentElement;
  const before = previous.parentElement;
  if (!parent || !before || parent === before) return false;
  if (countsSomething(node.data)) return false;
  const sup = parent.closest('sup');
  if (sup) return !sup.contains(before);
  // Anything but exactly two digits is not a minor unit, and asking for the
  // style of every split number on the page is a layout nobody ordered.
  if (!/^\s*\d{2}(?!\d|[.,]\d)/.test(node.data)) return false;
  // A quantity in the next column, and a price under a title that ends in a number.
  if (inOtherCell(parent, before) || endsWithNamedNumber(previous.data)) return false;
  const style = getComputedStyle(parent);
  if (/^(?:super|top|text-top)$/.test(style.verticalAlign)) return true;
  const size = parseFloat(style.fontSize);
  const reference = parseFloat(getComputedStyle(before).fontSize);
  return size > 0 && reference > 0 && size <= reference * RAISED_RATIO;
}

/** The page's own node behind a text, or behind the element that holds it. */
function nodeBehind(text: Text): ChildNode | null {
  for (const from of [text, text.parentElement]) {
    let next = from?.nextSibling;
    while (next instanceof Element && next.hasAttribute(INLINE_ATTR)) next = next.nextSibling;
    if (next) return next;
  }
  return null;
}

/**
 * The cents printed in the element right behind a number, with the mark that
 * tells them from the rest of it. For a reader that takes one node at a time.
 */
export function raisedAfter(node: Text): { element: Element; cents: Text; text: string } | null {
  if (!/\d\s*$/.test(node.data)) return null;
  const element = nodeBehind(node);
  if (element?.nodeType !== Node.ELEMENT_NODE) return null;
  const cents = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode() as Text | null;
  // All of the element, or the badge would go behind text that is not the price.
  if (!cents || cents.data.trim() !== element.textContent?.trim()) return null;
  if (!/^\s*\d{2}\s*$/.test(cents.data) || !isRaised(cents, node)) return null;
  return { element: element as Element, cents, text: RAISED + cents.data.trim() };
}

/** The number these raised cents belong to: a change to them alone changes its price. */
export function numberBefore(cents: Text): Text | null {
  if (!/^\s*\d{2}\s*$/.test(cents.data)) return null;
  const walker = document.createTreeWalker(cents.getRootNode(), NodeFilter.SHOW_TEXT);
  walker.currentNode = cents;
  let before = walker.previousNode() as Text | null;
  while (before?.parentElement?.hasAttribute(INLINE_ATTR)) before = walker.previousNode() as Text | null;
  return before && raisedAfter(before)?.cents === cents ? before : null;
}

/** `<b>$49</b><i>.99</i>`: the number goes on in the next element. */
export function continuesAfter(node: Text): boolean {
  return /\d$/.test(node.data) && /^[.,]\d{1,2}(?!\d)/.test(nodeBehind(node)?.textContent ?? '');
}

/** Stands between two texts that touch in the page's source and not on screen. */
export const BREAK = '\uE001';

const ENDS_WITH_SUFFIXED = /\d[^\S\n]*(?:\p{Sc}|\p{L}{1,4}\.?)\s*$/u;
const STARTS_WITH_PREFIXED = /^\s*(?:\p{L}{0,3}\p{Sc}|\p{L}{1,3})[^\S\n]*\d/u;
const LAST_WORD = /(\p{L}[\p{L}.]*)\s*$/u;
const FIRST_WORD = /^\s*(\p{L}[\p{L}.]*)/u;

/** Whether an element between the two texts is laid out as a box of its own. */
function boxBetween(node: Text, previous: Text): boolean {
  for (const [from, other] of [[node, previous], [previous, node]] as const) {
    for (let el = from.parentElement; el && !el.contains(other); el = el.parentElement) {
      // Empty for an element that is not in the document: nothing lays it out.
      if (!/^(?:|inline|contents)$/.test(getComputedStyle(el).display)) return true;
    }
  }
  return false;
}

/**
 * Whether a word right behind an amount is a part of the price: `million`,
 * `CAD`, `F CFA`. One letter is as often a size button or the start of a title.
 */
function continuesPrice(word: string, node: Text, previous: Text): boolean {
  if (!isPriceWord(word)) return false;
  if (word.length > 1 || isSuffixToken(word) || /^\s*(?:F\s?CFA|\p{L}\p{Sc})/u.test(node.data)) return true;
  return isScaleLetter(word) && /^\s*\p{L}(?!\s*[-‐‑'’]?\p{L})/u.test(node.data) && !boxBetween(node, previous);
}

/**
 * `<s>$59.99</s><b>$49.99</b>`: minified pages and anything React renders put
 * no space between two elements, whatever the margins say. Joined, the two
 * prices are one string no price reads from, and `$49` beside `120 reviews` is
 * $49,120.
 *
 * Two prices that each carry their sign are two prices. Digits alone need a box
 * between them, and more than one digit in the second: a price that rolls into
 * place is one box a digit. A word is apart from a price unless it is a part of
 * one: `Desk lamp` before `$79.00`, and not `US` or `million`.
 */
function isApart(node: Text, previous: Text): boolean {
  if (!node.parentElement || !previous.parentElement || node.parentElement === previous.parentElement) return false;
  const before = previous.data;
  // `CHF | 756` in a list of codes, `1991-12-31 | ARS`: letters and a number in
  // two columns are a price only when the number is printed like one.
  if (inOtherCell(node.parentElement, previous.parentElement) && !/\p{Sc}/u.test(before + node.data) &&
      !/\d[.,'’ \u00A0\u202F]\d{2,3}(?!\d)/.test(/\d\s*$/.test(before) ? before : node.data)) return true;
  const word = FIRST_WORD.exec(node.data)?.[1];
  if (/\d\s*$/.test(before)) {
    // `12` then `€99` alone: the sign stands where the separator would, unless
    // the two are cells of a table, a quantity and a price.
    if (/^[\s\d]*$/.test(before) && /^\s*\p{Sc}\d{2}\s*$/u.test(node.data)) {
      return !node.parentElement.closest('sup') && boxBetween(node, previous);
    }
    if (STARTS_WITH_PREFIXED.test(node.data)) return true;
    if (word) return !continuesPrice(word, node, previous);
    if (countsSomething(node.data)) return true;
    if (!/^\s*\d/.test(node.data)) return false;
    if (endsWithNamedNumber(before) || inOtherCell(node.parentElement, previous.parentElement)) return true;
    const rolls = /^\s*\d\s*$/.test(node.data) || (/^\s*\d\s*$/.test(before) && !/^\s*\d\d/.test(node.data));
    return !rolls && boxBetween(node, previous);
  }
  const last = LAST_WORD.exec(before)?.[1];
  if (word) return ENDS_WITH_SUFFIXED.test(before) && !isPriceWord(word);
  // A size or a letter of its own, `S` beside `$49`, is not half of `S$49`.
  if (last && !ENDS_WITH_SUFFIXED.test(before) && /^\s*(?:\p{Sc}\s*)?\d/u.test(node.data)) {
    return !isPriceWord(last) || (last.length === 1 && /\p{Sc}/u.test(node.data));
  }
  // `49€` then `99` alone is 49.99, the way France prints it.
  return ENDS_WITH_SUFFIXED.test(before) && /^\s*\d/.test(node.data) && !/^\s*\d{2}\s*$/.test(node.data);
}

/**
 * The segments' text with a `RAISED` mark in front of raised digits, a `BREAK`
 * between texts that only touch in the source, and the positions of the marks
 * in it, for `unmark`.
 */
export function markedText(segments: readonly TextSegment[]): { text: string; marks: number[] } {
  let text = '';
  const marks: number[] = [];
  let previous: Text | null = null;
  for (const { node } of segments) {
    const data = node.data;
    const lead = /^\s*(?=\d)/.exec(data);
    if (previous && lead && /\d\s*$/.test(text.slice(-40)) && isRaised(node, previous)) {
      marks.push(text.length + lead[0].length);
      text += lead[0] + RAISED + data.slice(lead[0].length);
    } else if (previous && isApart(node, previous)) {
      marks.push(text.length);
      text += BREAK + data;
    } else {
      text += data;
    }
    if (data.trim()) previous = node;
  }
  return { text, marks };
}

/** An offset in the marked text, back in the page's own. */
export function unmark(offset: number, marks: readonly number[]): number {
  let shift = 0;
  while (shift < marks.length && marks[shift] < offset) shift++;
  return offset - shift;
}
