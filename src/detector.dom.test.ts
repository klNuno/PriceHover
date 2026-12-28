import { GlobalRegistrator } from '@happy-dom/global-registrator';
// Bun shares one process across test files, and registering twice throws.
if (!globalThis.document) GlobalRegistrator.register();

import { describe, expect, test } from 'bun:test';
import { detectPricesFromElement } from './detector';

function mount(html: string): Element {
  document.body.innerHTML = html;
  return document.body.firstElementChild!;
}

/** The element the cursor would actually land on, not its container. */
function target(html: string, selector: string): Element {
  mount(html);
  return document.querySelector(selector)!;
}

describe('semantic detection', () => {
  test('reads schema.org markup where priceCurrency is a sibling', () => {
    // This is how real Offer markup is written, and walking ancestors alone
    // never finds both halves of it.
    const el = target(
      `<div itemscope itemtype="https://schema.org/Offer">
         <meta itemprop="priceCurrency" content="JPY">
         <span itemprop="price" content="24800">Twenty-four thousand</span>
       </div>`,
      '[itemprop="price"]'
    );
    expect(detectPricesFromElement(el)).toEqual([{ amount: 24800, currencyCode: 'JPY' }]);
  });

  test('reads price and currency on the same element', () => {
    const el = target(`<div data-price="49.90" data-currency="brl">Preço</div>`, 'div');
    expect(detectPricesFromElement(el)).toEqual([{ amount: 49.9, currencyCode: 'BRL' }]);
  });

  test('reads them from an ancestor', () => {
    const el = target(
      `<div data-price="1200" data-currency="SEK"><span><b>Pris</b></span></div>`,
      'b'
    );
    expect(detectPricesFromElement(el)).toEqual([{ amount: 1200, currencyCode: 'SEK' }]);
  });

  test('ignores a currency the extension cannot convert', () => {
    const el = target(`<div data-price="500" data-currency="LOYALTYPOINTS">500 points</div>`, 'div');
    expect(detectPricesFromElement(el)).toEqual([]);
  });

  test('a page-wide itemscope does not price every element on the page', () => {
    // SteamDB marks up <body itemscope> with one <meta itemprop="price"> for
    // the app. Reading that meta for anything under it turned the whole page
    // into one price: the site header's "Sales" link, and the empty margin
    // beside a heading, both reported the game's cost.
    document.body.innerHTML = `
      <meta itemprop="priceCurrency" content="USD">
      <meta itemprop="price" content="39.99">
      <nav><a id="link">Sales</a></nav>
      <div id="wrapper">
        <meta itemprop="priceCurrency" content="USD">
        <meta itemprop="price" content="39.99">
        <h1>Steam price history</h1>
      </div>
      <table><tr><td id="cell">Rp 479000</td></tr></table>`;
    document.body.setAttribute('itemscope', '');
    try {
      expect(detectPricesFromElement(document.querySelector('#link')!)).toEqual([]);
      // A container holding the meta is where the guard used to leak: it
      // contains the annotation without being part of it, so the empty space
      // beside the heading answered with the app's price.
      expect(detectPricesFromElement(document.querySelector('#wrapper')!)).toEqual([]);
      const cell = detectPricesFromElement(document.querySelector('#cell')!);
      expect(cell.map((p) => [p.amount, p.currencyCode])).toEqual([[479000, 'IDR']]);
    } finally {
      document.body.removeAttribute('itemscope');
    }
  });

  test('an offer container leaves its own printed price to the text detector', () => {
    // Hovering the container rather than the annotated node reads no markup at
    // all, on purpose: a container is exactly what a page-wide itemscope is.
    // What the container prints is still detected, by the regex.
    const el = target(
      `<div id="offer" itemscope itemtype="https://schema.org/Offer">
         <meta itemprop="priceCurrency" content="JPY">
         <span itemprop="price" content="24800">¥24,800</span>
       </div>`,
      '#offer'
    );
    const found = detectPricesFromElement(el);
    expect(found.map((p) => [p.amount, p.currencyCode])).toEqual([[24800, 'JPY']]);
  });

  test('falls through to the regex when the markup is incomplete', () => {
    // A price with no currency annotation must not shadow the text detector.
    const el = target(`<div itemscope><span itemprop="price" content="30">¥1980</span></div>`, 'span');
    const found = detectPricesFromElement(el);
    expect(found.map((p) => [p.amount, p.currencyCode])).toEqual([[1980, 'JPY']]);
  });
});

describe('text detection in the DOM', () => {
  test('finds a price split across sibling elements', () => {
    const el = target(`<span id="p"><span>¥</span><span>348</span></span>`, '#p');
    const found = detectPricesFromElement(el);
    expect(found.map((p) => [p.amount, p.currencyCode])).toEqual([[348, 'JPY']]);
  });

  test('finds every price in a short container', () => {
    const el = target(`<div id="p"><span>-20%</span> <s>¥ 3980</s> <b>¥ 3184</b></div>`, '#p');
    expect(detectPricesFromElement(el).map((p) => p.amount)).toEqual([3980, 3184]);
  });

  test('reports offsets against the text it actually analyzed', () => {
    const el = target(`<div id="p">Now ¥1980 only</div>`, '#p');
    const [price] = detectPricesFromElement(el);
    const text = el.textContent!;
    expect(price.textSource).toBe('full');
    expect(text.slice(price.matchStart, price.matchEnd)).toBe('¥1980');
  });

  test('a long container falls back to its own text nodes', () => {
    const filler = 'word '.repeat(40);
    const el = target(`<div id="p"><span>${filler}</span> ¥12,800</div>`, '#p');
    const [price] = detectPricesFromElement(el);
    expect(price.textSource).toBe('direct');
    const direct = [...el.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join('');
    expect(direct.slice(price.matchStart, price.matchEnd)).toBe('¥12,800');
  });

  test('prose in a container yields nothing', () => {
    const el = target(`<p id="p">This module requires PHP 8.2 and you can try 100 times.</p>`, '#p');
    expect(detectPricesFromElement(el)).toEqual([]);
  });
});

describe('cents printed raised, without a separator', () => {
  const read = (html: string) => {
    const el = target(html, '#p');
    return { el, found: detectPricesFromElement(el) };
  };

  test('a superscript is the cents', () => {
    const { el, found } = read(`<span id="p">$49<sup>99</sup></span>`);
    expect(found.map((p) => [p.amount, p.currencyCode])).toEqual([[49.99, 'USD']]);
    // Offsets stay those of textContent: the hitbox is built from them.
    expect(el.textContent!.slice(found[0].matchStart, found[0].matchEnd)).toBe('$4999');
  });

  test('with grouping, and the sign inside the superscript', () => {
    expect(read(`<span id="p">$1,299<sup>00</sup></span>`).found[0].amount).toBe(1299);
    expect(read(`<span id="p">12<sup>€99</sup></span>`).found[0].amount).toBe(12.99);
    expect(read(`<span id="p">12<sup>99</sup> €</span>`).found[0].amount).toBe(12.99);
    expect(read(`<span id="p">12<sup>99€</sup></span>`).found[0].amount).toBe(12.99);
  });

  test('raised by style rather than by tag', () => {
    const html = `<div id="p"><span style="font-size:14px">$</span><span style="font-size:32px">49</span>` +
      `<span style="font-size:14px">97</span></div>`;
    expect(read(html).found[0].amount).toBe(49.97);
  });

  test.each([
    ['20% off', 49], ['24 reviews', 49], ['30 day returns', 49],
    ['30-day returns', 49], ['24/7 support', 49], ['50+ sold', 49],
    ['99 each', 49.99], ['99 ea', 49.99],
    ['99', 49.99], ['99 CAD', 49.99], ['99/mo', 49.99],
  ])('smaller type behind a price: %s', (small, amount) => {
    const html = `<div id="p" style="font-size:32px">$49<span style="font-size:14px">${small}</span></div>`;
    expect(read(html).found[0].amount).toBe(amount);
  });

  test.each([
    ['<table><tr><td style="vertical-align:top">Widget</td><td style="vertical-align:top">$12</td><td style="vertical-align:top">49</td></tr></table>', '12 USD'],
    ['<table><tr><td>12</td>\n<td style="vertical-align:top">49 €</td></tr></table>', '49 EUR'],
    ['<h3 style="font-size:24px">God of War 2</h3> <p style="font-size:16px">20 €</p>', '20 EUR'],
    ['<h3 style="font-size:24px">WD-40</h3> <p style="font-size:16px">12,99 €</p>', '12.99 EUR'],
    ['<b style="font-size:24px">Prix : 49</b><i style="font-size:12px">99 €</i>', '49.99 EUR'],
  ])('a number beside a price is not its cents: %s', (html, expected) => {
    const { found } = read(`<div id="p" style="font-size:32px">${html}</div>`);
    expect(found.map((p) => `${p.amount} ${p.currencyCode}`)).toEqual([expected]);
  });

  test('offsets after a raised price still point at the next one', () => {
    const { el, found } = read(`<div id="p">$49<sup>99</sup> or $12<sup>50</sup></div>`);
    expect(found.map((p) => p.amount)).toEqual([49.99, 12.5]);
    expect(el.textContent!.slice(found[1].matchStart, found[1].matchEnd)).toBe('$1250');
  });

  test('a footnote mark is not a digit of the price', () => {
    expect(read(`<span id="p">$49<sup>1</sup></span>`).found[0].amount).toBe(49);
  });

  test('digits of the same size are one number', () => {
    expect(read(`<span id="p"><span>¥12</span><span>99</span></span>`).found[0].amount).toBe(1299);
  });

  test('in a long paragraph the raised cents are still read', () => {
    const { found } = read(`<p id="p">${'word '.repeat(40)}<b>only</b> $49<sup>99</sup> today</p>`);
    expect(found.map((p) => p.amount)).toEqual([49.99]);
  });
});

describe('data-currency alone', () => {
  test('says which dollar the printed price is in, and prices nothing itself', () => {
    const card = '<div data-currency="CAD"><h3 id="title">Desk lamp</h3><b id="price">$79.00</b><i id="euro">79 €</i></div>';
    const read = (selector: string) => detectPricesFromElement(target(card, selector)).map((p) => [p.amount, p.currencyCode]);
    expect(read('#price')).toEqual([[79, 'CAD']]);
    expect(read('#euro')).toEqual([[79, 'EUR']]);
    expect(read('#title')).toEqual([]);
  });
});

describe('data-price on a card that prints its own price', () => {
  const card =
    `<div id="card" data-price="7900" data-currency="USD"><h3 id="title">Desk lamp</h3><b id="price">$79.00</b></div>`;

  test('the printed price wins over the attribute', () => {
    const found = detectPricesFromElement(target(card, '#price'));
    expect(found.map((p) => [p.amount, p.matchedText])).toEqual([[79, '$79.00']]);
  });

  test('the title of the card is not a price', () => {
    expect(detectPricesFromElement(target(card, '#title'))).toEqual([]);
  });
});

describe('inside code', () => {
  test('$1 is a capture group, not a dollar', () => {
    expect(detectPricesFromElement(target(`<code id="p">s/(a)/$1/ and $20</code>`, '#p'))).toEqual([]);
    expect(detectPricesFromElement(target(`<pre><span id="p">print $12</span></pre>`, '#p'))).toEqual([]);
  });

  test('an amount printed like money still reads', () => {
    const el = target(`<code id="p">total: $1,299.00</code>`, '#p');
    expect(detectPricesFromElement(el).map((p) => p.amount)).toEqual([1299]);
  });
});

describe('inline badges', () => {
  test('the extension never reads its own conversion as a price', () => {
    const el = target(`<div id="p">$49.99<span data-pricehover="1">(€47.00)</span></div>`, '#p');
    const found = detectPricesFromElement(el);
    expect(found.map((p) => p.currencyCode)).toEqual(['USD']);
  });
});

describe('texts that touch in the source and not on screen', () => {
  const read = (html: string): string[] => {
    document.body.innerHTML = `<div id="x">${html}</div>`;
    return detectPricesFromElement(document.getElementById('x')!).map((p) => `${p.amount} ${p.currencyCode}`);
  };

  test.each([
    ['<div>$49.99</div><div>$39.99</div>', ['49.99 USD', '39.99 USD']],
    ['<span>$59.99</span><span style="margin-left:8px">$49.99</span>', ['59.99 USD', '49.99 USD']],
    ['<s>59,99 €</s><b>49,99 €</b>', ['59.99 EUR', '49.99 EUR']],
    ['<s>59 kr</s><b>49 kr</b>', ['59 SEK', '49 SEK']],
    ['<div>$49</div><div>120 reviews</div>', ['49 USD']],
    ['<div>$49</div><div>12</div>', ['49 USD']],
    ['<div>10</div><div>€25</div>', ['25 EUR']],
    ['<h3>Desk lamp</h3><b>$79.00</b>', ['79 USD']],
    ['<b>Mug</b><b>79,00 €</b>', ['79 EUR']],
    ['<b>$79.00</b><h3>Desk lamp</h3>', ['79 USD']],
    ['<b>79 kr</b><b>Stol</b>', ['79 SEK']],
    ['<button>S</button><b>$49</b>', ['49 USD']],
    ['<h3>Nintendo Switch 2</h3><p>469,99 €</p>', ['469.99 EUR']],
    ['<h3>Nintendo Switch 2</h3> <p>469,99 €</p>', ['469.99 EUR']],
    ['<span>PlayStation 5</span><span>499 €</span>', ['499 EUR']],
    ['<div>Pack of 12</div><div>9,99 €</div>', ['9.99 EUR']],
    ['<div>1</div><div>49,00 €</div>', ['49 EUR']],
    ['<table><tr><td>1</td><td>9 €</td></tr></table>', ['9 EUR']],
    ['<table><tr><td>CHF</td><td>756</td><td>2</td><td>Swiss franc</td></tr></table>', []],
    ['<table><tr><td>1985-06-15</td><td>1991-12-31</td><td>ARS</td></tr></table>', []],
    ['<table><tr><td>CHF</td><td>1299.00</td></tr></table>', ['1299 CHF']],
    ['<table><tr><td>$</td><td>49</td></tr></table>', ['49 USD']],
    ['<span>$20</span><h3>T-shirt</h3>', ['20 USD']], ['<b>$20</b><b>T-shirt</b>', ['20 USD']],
    ['<div>$49</div><button>M</button>', ['49 USD']], ['<b>$49</b><b>S</b>', ['49 USD']],
    ['<b>$12</b><i>A Game of Thrones</i>', ['12 USD']],
    ['<div>Size M</div><div>49 €</div>', ['49 EUR']],
  ])('%s', (html, expected) => {
    expect(read(html)).toEqual(expected);
  });

  test.each([
    ['<span>$</span><span>49.99</span>', ['49.99 USD']],
    ['<div>$</div><div>49</div>', ['49 USD']],
    ['<div>49,99</div><div>€</div>', ['49.99 EUR']],
    ['<b>49</b><i>,99 €</i>', ['49.99 EUR']],
    ['<span>49€</span><span>99</span>', ['49.99 EUR']],
    ['<b>US</b><b>$49</b>', ['49 USD']], ['<b>CA</b><b>$49</b>', ['49 CAD']],
    ['<b>3</b><b>million euros</b>', ['3000000 EUR']], ['<b>5 000</b><b>F CFA</b>', ['5000 XOF']],
    ['<b>$49</b><i>M</i>', ['49000000 USD']], ['<div>150.000</div><div>đ</div>', ['150000 VND']],
    ['<b>49</b><b>dollars</b>', ['49 USD']], ['<b>12</b><b>€99</b>', ['12.99 EUR']],
    // One box a digit: a price that rolls into place.
    ['<div>$</div><div>1</div><div>4</div><div>9</div>', ['149 USD']],
    ['$<b>1</b>,<b>299</b>', ['1299 USD']],
  ])('keeps one price in several elements: %s', (html, expected) => {
    expect(read(html)).toEqual(expected);
  });

  test('offsets stay those of the page', () => {
    document.body.innerHTML = '<div id="x"><div>$49.99</div><div>$39.99</div></div>';
    const [, second] = detectPricesFromElement(document.getElementById('x')!);
    expect([second!.matchStart, second!.matchEnd]).toEqual([6, 12]);
  });
});
