# Changelog

## 2.3.0

### Amounts that were read wrong

- `CHF 1'299.00` was read as 1 franc. Apostrophes group thousands now, straight
  or curly.
- `$49` with a small raised `99` was read as $4,999. Cents in a superscript or
  in smaller type are cents, and so is `49€99`.
- `$3 million` was read as $3, and `$1.5M` or `$10k` not at all. Scales are read
  in the main languages those currencies are used in, from `mld` and `milliards`
  to `億` and `조`.
- `data-price="4999"` on a tag that prints `$49.99` was believed. The price on
  screen decides, and an attribute on a whole product card no longer opens a
  tooltip on its title.
- `echo "$1"` in a code sample is not a dollar.
- Two prices that touch in the page's source, `$59.99` struck out beside
  `$49.99`, showed nothing at all. Each is read on its own, and `$49` beside
  `120 reviews` is no longer $49,120, nor `Switch 2` above `469,99 €` €2,469.99.

### 152 currencies instead of 44

Every currency the rate provider publishes and somebody prints: the Romanian
leu, the Egyptian pound, the Moroccan dirham, the Pakistani rupee and the rest,
with their local spellings. `Rs 499` and `49,- €` are read too. `Rs` joins `$`,
`kr` and `¥` among the symbols a site gives its meaning to, and can be locked.
Names are in your browser's language.

### A tooltip where there was none

- Over an inline badge, in *Mine only* included, where hovering was the only way
  to see the original price.
- Inside modal dialogs, and in the right place on pages that move their `body`.
- In embedded frames and in web components.
- From the keyboard: the focus on a link or a button that holds a price opens
  it.
- Escape closes it, and so does dropping the selection that opened it. It
  follows the price when the page scrolls.

### New

- **Bank fee**, in the settings: what your card adds to a foreign payment, from
  0 to 10%, counted in the amounts shown in your own currency. The tooltip says
  when it is.
- **Lock a site's currency from the popup**, without typing its address in the
  settings.
- **The popup reads requests**: `20 euros to yen`, `100 usd in eur`, `1.5k usd`.
- **The welcome page has a price to try**, and says that tabs already open need
  a reload.

### Lighter

The script on every page went from 100 kB to 68 kB, and no longer carries a UI
framework. Hovering a text with 8,000 prices in it froze the page for five
seconds, and now for about one; at 1,000 nothing is felt.

### Credits

The popup and the settings page name Exchange Rate API, and CoinGecko once
crypto is on, as both providers ask.

## 2.2.1

### A fresh install showed nothing on amazon.com or amazon.co.uk

Every price already in your own currency or in one of your targets was skipped.
A fresh install had euros as its own currency and USD and GBP as targets, so
the first two shops anyone tries answered nothing. Only your own currency is
skipped now: a price in a target lists your currency and the other targets.

Your own currency is also guessed on a fresh install, from the region of your
browser's languages (`en-US` gives dollars, `fr-FR` euros), and stays euros
when no language names a region. The settings page that opens on install shows the
guess, ready to change.

### Japanese prices written with 円 or yen

`1,290円`, `14,036 yen` and `28,133Yen`, what Japanese shops and their
machine translations print, went unread: only `¥` was. `円`, `yen`, `Yen` and
`YEN` are now read after the amount, never before it, and not inside a word, so
`円500` and `半径500円形` stay text. Contributed by Cameron8310 (#3).

### The card's header rounded the page's own price

The header repeats the price the page printed, and it went through the rounding
setting: `£7.89` showed as `≈£7.9`, `1.23456 USDT` as `≈1.23 USDT`. It now
prints every digit the page had, at least the currency's minor unit, and no
tilde.

## 2.2.0

### The extension ran on one tab at a time, and only after a click

No tooltip anywhere, no rewritten price anywhere, until the toolbar icon was
clicked, and then only on that one tab. It reads exactly like a broken install,
and it had been that way since 1.4.0.

The cause was `activeTab`, added in 1.4.0 to give the popup the current tab's
URL for the per-site pause switch. It is described everywhere as the permission
that costs nothing, and at rest it does. What it also does is put the extension
into the click-to-grant model in both browsers' site-access UI, and a content
script declared on `<all_urls>` then waits for a click it should never have
needed. 1.2.4 asked for `storage` alone and ran everywhere.

So `activeTab` is gone and nothing replaces it. The manifest asks for exactly
what 1.2.4 asked for: `storage`, and `open.er-api.com`. The content script has
been declared on `<all_urls>` since 1.0.0 and that is what grants page access,
at install, in both browsers, which is why 1.2.4 ran everywhere with no host
permission of its own. The popup keeps the current site's name, because
`tabs.query` needs no permission to run and returns a URL for a tab the
extension already reaches.

Both browsers remember a profile's site-access answer per extension id and
carry it across reinstalls, so a profile that was once set to "on click" keeps
withholding pages from every later build, and a manifest cannot argue with it.
That state used to hide behind `activeTab`, which made a click look like it
woke the extension up. With the crutch gone it is simply broken, so the
settings page now notices, says so, and has a button that asks for the access
back. Pages already open still need a reload afterwards: a content script is
never injected into a tab that was loaded before the grant.

### Riyals, dinars and rand went unread

`44.99 SR`, `3.99 KD`, `47.49 QR` and `R 199.50` are how the Gulf and South
African storefronts print their prices, and how Steam and SteamDB list them.
None of the four converted. `SR`, `QR` and `KD` were only read in front of the
amount, because behind one they also match "error code 500 KD"; a bare `R` was
only read glued to the digits, because detached it also matches "see section
R 5". Both readings now exist, on the condition the amount is printed the way
money is printed: a thousands group, or a full two-digit minor unit. That is the
same bar `PHP`, `TRY`, `COP` and `CRC` have always had to clear, and it splits
the two cleanly, since a code number is round and bare and a price is not.

### Inline mode can show your currency instead of the page's

A second choice under "Rewrite prices in the page": both prices, as before, or
only yours. Replacing does not delete anything. The site's own text stays in the
page, unsplit and unedited, collapsed by a style on the element that holds it,
and the tooltip shows it above the converted rows, unrounded. Turning the
setting off puts the element's `style` attribute back exactly as it was, and so
does a page that drops the badge on its own.

It applies only where the price is the entire content of its element, which is
what a price cell or a price tag is. A price sitting in a sentence still gets a
badge beside it: collapsing that would take the sentence with it.

### Inline mode pushed the page around

A price table gained a line on every row it annotated. Two causes, both about
line boxes rather than about prices.

A collapsed element kept its own line height, so the line held a strut half a
leading tall above and below the baseline, and the badge added its own box on
top of that. Five pixels a row, on every row: a forty-row table grew by a fifth
of itself. The collapsed element now hands its line height to the badge and
keeps none.

The other one is a cell too narrow for both the price and the badge, which
wrapped and cost the row a whole line. A badge is decoration, and decoration
does not get to relayout the site, so it is now inserted, measured, and taken
back if the text it annotates grew taller than a browser's rounding. The hover
still answers on those prices.

The badge is also set in the page's own size now. At 0.85em it read as a
footnote beside the price it converts.

### `$`, `kr` and `¥` read from the page, not only from the domain

A domain says which market a site sells to, and most sites have no market
domain at all. The page itself usually says more, in more or less trustworthy
places, and they are now believed in this order:

1. **A code printed beside the token.** `$49.99 CAD` and `CAD $49.99` are
   Canadian prices, wherever they are, and are not flagged as a guess.
2. **Your lock for the site** (below).
3. **The row the price sits in.** SteamDB lists every region on one page, so a
   `¥ 69` on the Chinese Yuan row was read as yen, like the `¥ 1,980` two rows
   down. A table row or list item that names exactly one currency of the
   token's family, by code or by name, now decides for the prices in it. A row
   that already prints that currency unambiguously (`CDN$ 54.99` beside a bare
   `$40.04`) does not, since there the bare `$` is the US conversion.
4. **The domain and `<html lang>`**, as before.
5. **What pages of the same site said.** A page that states its currency
   clearly (a declared `og:price:currency` or `priceCurrency`, prices written
   with their code, a picker showing `CAD`) is remembered for the whole site,
   so the next page, which rarely repeats it, reads its `$` the same way. It
   takes a clear winner: a page that lists a dozen currencies, as SteamDB
   does, teaches nothing. Currency names in prose do not count, and neither
   does a country: a US store shipping to Canada still prices in dollars.

Remembered sites are listed in the settings, each removable, and the list is
kept on the device only, capped at 300 sites, and never written from a private
window, where Chrome shares extension storage with the normal profile. The
tooltip's note now reads "Currency read from the site, not from the price",
since the domain is no longer the only source.

### A site's currency can be locked

The Sites list now takes a second kind of entry. Beside "Pause", "Lock the
currency" fixes what `$`, `kr` or `¥` means on that site: `amazon.com` with
`$ = CAD` reads every bare dollar there as Canadian. A lock beats every guess
and holds with page reading switched off, because it is not a guess, and the
tooltip does not flag it as one. Only a code printed beside the price (`$49
USD`) overrides it.

### The popup calculator reads crypto

`0.5 btc`, `100 eur eth` and `3 solana` convert once crypto is on, for all
twenty-four assets, including those a page is not trusted with. A long round
amount is fine here, since the user typed the code: on a page `ETH 8092` is a
Zurich postcode, in the calculator it is what was asked. Fiat keeps every word
it had, so `sol` is still the Peruvian sol and Solana is typed `solana`. A
crypto amount typed there fetches the crypto rates if they are missing or more
than an hour old.

### The settings page said the extension could not read pages, on every Chrome

The banner meant for a profile set to "on click" showed on fresh installs too.
It asked `chrome.permissions.contains` for `<all_urls>`, and Chrome answers
that from the explicit host list alone, which the content script's matches are
never on since `<all_urls>` moved to the optional list. It now reads
`chrome.permissions.getAll()`, which reports the content script's origins while
they are granted and drops them once withheld. Checked in Helium (Chromium 154) both ways,
by switching the extension's site access to "on click" and back.

## 2.1.2

- The page-wide `itemscope` fix from 2.1.1 only closed half the hole. Requiring the price to sit on the hovered element's line of descent still let every container that *encloses* the annotation claim it, and on a page whose `<body>` carries the `itemscope` that is most of the page: the empty space beside the "Steam price history" heading on SteamDB kept answering `$39.99`. An enclosing `itemscope` is now searched only when the hovered element carries part of the annotation itself, which is what the release before 2.0.0 did before the subtree lookup was added.

## 2.1.1

- A page could hand the same price to every element on it. Schema.org markup is trusted over any regex, and rightly so, but the price was read out of the enclosing `itemscope` no matter how far away it sat. SteamDB puts one `itemscope` on `<body>` with a single `<meta itemprop="price">`, so hovering anything at all, the word "Sales" in the site header included, reported the app's price in a currency nothing on screen was written in. The annotation is now only trusted when it sits on the hovered element's own line of descent.
- A price in a wide container did not always answer. The hover delay judged the point where the pointer crossed into the element, not where it came to rest: enter a 220 px table cell through the empty margin, settle on the 74 px price inside it, and nothing was ever shown, because the decision had already been taken 28 px away. It now reads where the pointer actually is.

## 2.1.0

### Sub-cent prices were being rounded into wrong ones

A tenth of a yen printed as `€0.00061`, and a whole yen as `€0.01`, which is
sixty-four percent too much. Only an amount that rounded to *exactly* zero was
rescued; everything just above that kept a single significant digit, and the
`integer` mode printed `€0`.

- Two significant digits are now kept below one unit whatever the rounding mode asked for, one for `integer`, which still keeps whole numbers whole wherever a whole number says something. `1 JPY` is `€0.0061`, not `€0.01`.
- No mode prints zero for a price that is worth something, in any currency.
- Past eight decimals (one satoshi's worth of euro) an amount is stated as a bound, `<€0.00000001`, rather than padded with zeroes.
- Per-unit and prorated prices below one unit are detected: `$0.0075`, `€0.000015`. Three decimals used to be the ceiling, so those matched nothing at all. An amount with an integer part keeps that ceiling, so `€1234.5678` is still not a price.

### Crypto, off by default

24 assets: BTC, ETH, XMR, USDT, USDC, XRP, BNB, SOL, DOGE, ADA, TRX, AVAX,
LINK, DOT, LTC, BCH, XLM, SHIB, UNI, ATOM, ETC, NEAR, APT, FIL.

- Off until you turn it on in Settings → **Currencies**. Your browser asks before granting access to `api.coingecko.com`, and turning the switch back off hands the permission back and deletes the cached rates. Revoking it from the browser's own panel does the same.
- Crypto rates refresh at most once an hour, and only when a crypto amount is actually in play: a crypto row in your list, or a price written in crypto on the page. A profile without crypto makes exactly the requests it made before: one host, once a day.
- The tooltip's staleness warning is per source. A fresh euro rate no longer vouches for an hours-old bitcoin one.
- Crypto formatting never goes through `Intl` currency formatting, which prints an unknown three-letter ticker with two decimals (`BTC 0.00`) and throws outright on a four-letter one (`DOGE`).
- Prices written in crypto are read on the page too, for BTC, ETH, XMR, USDT, USDC, DOGE, XRP, LTC, BCH and the `₿` and `Ξ` glyphs. The other fourteen assets convert but are not tokens: `ATOM`, `LINK`, `NEAR`, `ETC` and friends are ordinary words in an all-caps heading, and `SOL` is the Peruvian sol.
- Crypto is a target, not a base currency.

### Settings

- The page was redrawn. Cards on a surface, real toggles instead of the browser's checkboxes, and the segmented controls read as one control rather than a row of buttons.
- The help text under each setting says the same thing in about half the words.
- The greeting shown on first run came back on every reload. Dismissing it now sticks.
- With crypto on, the crypto rates get their own line under About, with their own refresh button. They come from a different host on a different clock, so a single button could not honestly report both.
- The "rates may be out of date" warning is finally coloured. It rendered in the same grey as a fresh label, which is a warning nobody saw.

## 2.0.0

The major bump is for the reading change, not the feature list: a `$` price on
a country domain now converts as that country's dollar. Anyone who preferred
the old behaviour can restore it under Behaviour → *Read `$`, `kr` and `¥` from
the site's country*. Settings from 1.x are migrated on first run; the old flat
currency list becomes your base currency plus targets, in the order it was in.

### Correctness

- `$` no longer always means US dollars. On a country domain, or a page whose `lang` names a region, `$`, `kr` and `¥` are read as the local currency. `$49` on a `.ca` site is Canadian, `1 099 kr` on a `.no` site is Norwegian, `¥` on a `.cn` site is yuan. The tooltip says when it made that call. This was the one thing the extension got confidently, silently wrong. Switch it off under Behaviour if you prefer the old reading.
- Vanity ccTLDs (`.co`, `.io`, `.ai`, `.me`, `.tv`, `.to`) are deliberately not treated as country signals.
- Price ranges are understood: `€10 – €20`, `€10-20` and `10-20 kr` convert as one range instead of one price, or none. `€10-20% off` is still a single price.
- Every currency now rounds to its own minor unit. `KWD 12.500` was truncated to two decimals because the formatter hardcoded a cap for everything but JPY and KRW.
- Added ISK, so `kr` can resolve to all four krona currencies.
- Three-decimal currencies read a comma as thousands again. Kuwait writes `1,250.500` exactly as the US writes `1,250.50`, so the rule that keeps `KD 12.500` at twelve and a half was applying to the wrong separator: `KD 1,250` showed as 1.25 dinars, and `KWD 1,250.500` as 1 250 500.
- A trailing group of three after a lone zero is decimals, not thousands. `$0.001` converted as one dollar.
- `CA $30` is Canadian. A qualifier one space from its sign fell through to the bare `$` and read as thirty US dollars. `C$` and `AU$` are understood too.
- `USD 12.5` and `12.5 USD` convert. A single fraction digit was rejected behind every alphabetic token, which was aimed at `PHP 8.2` and caught every ISO code with it. The popup calculator refused `12.5 usd` for the same reason.
- Prose stopped being read as prices in four more shapes: `Requires PHP 8`, an all-caps `TRY 100 TIMES`, `CRC32`, `COP21`, `R2-D2`, and a twenty-digit order number after a `$`.
- A discount line is not a price. `-$5.00` converted to a positive five dollars, which says the opposite of what the page says.
- A figure space (U+2007) groups an amount like any other space. `1 234,56 €` read as 234.56.
- `€10-20 % off` is a price and a discount, like `€10-20% off` already was. A merged range no longer leaves its upper bound behind as a second price with an overlapping hitbox.
- An amount too small for its currency's minor unit prints its real value instead of zero. One VND is four hundredths of a US cent, and every rounding mode said `$0.00`.

### Interface

- A hover delay, 180 ms by default. Sweeping the pointer across a page of prices no longer flashes a tooltip on every one of them, and does no detection work either.
- Scrolling moves the tooltip with the price instead of dismissing it. A nudge of the wheel used to hide it until you left the element and came back.
- The tooltip can be clicked: a click on any row copies the amount. Reaching it works at any pointer speed. The gap between the price and the card was checked against the pointer's previous position, so a hand that crossed it in one movement lost the tooltip on the way.
- Your own currency is an explicit setting now, shown first in the tooltip and never converted away from. The popup lists your chosen currencies before the other forty.
- The tooltip flips below a price only when it actually fits below. It used to flip whenever it did not fit above, and clip off the bottom of the screen.
- Keyboard focus is visible in the popup. The checkbox is a clipped pixel for screen readers, and nothing drew a ring for it, so tabbing through the list showed nothing at all.
- Optional rounding. A conversion is an estimate; `≈€1,235` says so where `€1,234.56` pretends otherwise.
- Rate freshness is visible in the popup and the options page, with a refresh button, and the tooltip warns when rates are more than two days old.
- A first install opens the options page instead of leaving an unexplained icon in the toolbar.

### Features

- A master switch and a per-site pause, both reachable from the popup. A misfire on one site no longer means uninstalling.
- Inline mode: PriceHover can write your currency beside every price on the page instead of waiting for a hover. It only ever appends (the site's own text is never rewritten) and it skips editable fields, `code`, `pre` and anything machine-read.
- A full options page: currencies with drag-free reordering, behaviour, paused sites, rates and privacy.
- Translated into English, French, Spanish, German, Brazilian Portuguese, Italian, Japanese and Simplified Chinese. Amounts are formatted in the browser's language too.

### Performance

- Text with no digit in it is skipped before the regex runs. That is most of the text on most pages, and it takes a hover over a paragraph from 160 µs to 0.1 µs.
- The tooltip and its shadow root are built on the first price found, not on every page load. Pages with no price now mount nothing.
- Semantic markup is checked with one selector match instead of walking six ancestors and reading four attributes from each.
- Exchange rates are read from storage on first need rather than on every page load.
- The tooltip measures itself once per layout, not on every reposition.

### Privacy

- The rate request is made by the background, never by the content script. A fetch issued from a page carries that page's origin, so `open.er-api.com` was told the address of every site where a price was hovered, which is exactly what bundling the flags was meant to prevent. It also ran under the visited page's own content security policy, so a site with a strict `connect-src` blocked it and left the tooltip empty on a cold start.
- The tooltip's clipboard fallback no longer puts a scratch element in the page. It lived in `document.body`, where a site could read the converted amount, or intercept the copy event and substitute its own text while PriceHover still said "Copied".
- Inline mode never splits the page's own text nodes. It appended without rewriting, but the split alone was enough to make a framework holding that node duplicate the text around the badge.

### Permissions

- Added `activeTab`, which is what lets the popup name the site you are on so you can pause it. It grants access to one tab, only when you click the extension icon, and shows no install warning. The extension still contacts exactly one host.

### License

- Relicensed from MIT to **GPL-3.0-or-later**. A fork that gets distributed, published to a store included, now has to release its source under the same terms. Every dependency is GPL-compatible, and only Svelte (MIT) ships inside the extension.

## 1.3.0

### Privacy

- Country flags are now bundled inside the extension instead of being loaded from `flagcdn.com`. The tooltip used to request an image from a third party on every page where a price was hovered, which handed that host the origin of the visited page. The extension now contacts a single host, `open.er-api.com`, for exchange rates and nothing else.
- `PRIVACY.md` matched neither the manifest nor the code: it listed an `alarms` permission removed in 1.2.4, listed a `flagcdn.com` host permission that never existed, and claimed no external request was made. Rewritten to match what ships.

### Detection

- Currency matching is case-sensitive. `try 100 times`, `requires php 8.2` and similar prose no longer register as TRY and PHP amounts.
- Ambiguous short tokens got positional rules. `RM`, `SR`, `QR`, `KD` and `Rp` only count in front of the amount, so `Version 5 RM` and `error code 500 KD` are ignored. A bare `R` only means rand when glued to the digits (`R199`), so `see section R 5` is ignored.
- Amounts are no longer silently truncated. `€1234.5678` used to display as €1234.56; it now matches nothing.
- Fixed a thousands-separator bug: `1.234,567` returned 1.234567 instead of 1234567.
- `KWD` and other three-decimal currencies keep their decimals instead of being read as thousands.
- Added `Kč`, `Ft`, `US$`, `S/`, `Fr.`, `kr.`, `د.إ` and `﷼`, which were listed as currency symbols or printed in the wild but absent from the matcher.
- Indian lakh grouping is understood: `₹1,49,900` reads as 149900 instead of matching nothing.
- Semantic detection (`itemprop="price"`, `data-price`) works again, on two counts. It reported a price with no text offsets and the hitbox rewrite silently dropped every one of them; and it only ever walked ancestors, while real schema.org markup puts `priceCurrency` in a `<meta>` *beside* the price, so it almost never found both halves. It now searches inside the enclosing `itemscope` and rejects currencies the extension cannot convert.

### Correctness

- The hover cache is invalidated when an element's text changes, so a price updated in place (SPA, on-site currency switcher) no longer shows a stale conversion.
- Exchange rate payloads are validated. A malformed response is rejected instead of producing `NaN` conversions.
- The tooltip appears on its own once rates finish loading, instead of staying silent on the first hover of a cold start.
- Teardown moved from the deprecated `unload` event to `pagehide`, which also fires for back/forward cache navigations.
- The popup reads its version from the manifest. It was hardcoded and already one release behind.

### Project

- Unit tests for the detector and the rate parser, run in CI along with a typecheck. There were none.
- `tsc --noEmit` passes. It never did: `@types/chrome` was missing and `wxt.config.ts` still set `extensionApi`, removed in WXT 0.20.
- The version lives in `package.json` only. It used to be spread across `package.json`, `wxt.config.ts` and the popup markup, with all three disagreeing.
- The release workflow no longer submits to the Chrome Web Store or AMO, since both are published by hand. It pins every action to a commit SHA, installs with a frozen lockfile, and refuses to release when the tag and `package.json` disagree.
- Dropped `tailwindcss` and `@tailwindcss/vite`, unused anywhere in the codebase.
