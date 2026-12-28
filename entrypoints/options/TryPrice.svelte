<script lang="ts">
  import { onDestroy } from 'svelte';
  import { convertPrice } from '../../src/convert';
  import { formatCurrencyAmount } from '../../src/formatter';
  import { t } from '../../src/i18n';
  import { MESSAGE, send } from '../../src/messages';
  import { parseRates } from '../../src/rates';
  import { bankFee, displayCurrencies } from '../../src/settings';
  import type { Settings } from '../../src/settings';
  import { createTooltip } from '../../src/tooltip';
  import { STORAGE } from '../../src/types';
  import type { ExchangeRates } from '../../src/types';

  /**
   * A price to try the tooltip on. Content scripts do not run in extension
   * pages, so the first thing a new user hovers would otherwise do nothing.
   */
  let { settings, ratesTimestamp }: { settings: Settings; ratesTimestamp: number } = $props();

  const AMOUNT = 49.99;
  const code = $derived(settings.baseCurrency === 'USD' ? 'EUR' : 'USD');
  const label = $derived(formatCurrencyAmount(AMOUNT, code, 'source'));

  let button: HTMLButtonElement;
  let rates = $state<ExchangeRates | null>(null);
  /** Said here: the page's own error line is far below the first screen. */
  let failed = $state(false);
  const tooltip = createTooltip();
  onDestroy(() => tooltip.destroy());

  async function readRates(): Promise<ExchangeRates | null> {
    const stored = await chrome.storage.local.get(STORAGE.RATES).catch(() => null);
    return parseRates(stored?.[STORAGE.RATES]);
  }

  // The first fetch of a new install is often still running when this page
  // opens, so the table is read again when its date changes.
  $effect(() => {
    void ratesTimestamp;
    void readRates().then((next) => { if (next) rates = next; });
  });

  async function open(): Promise<void> {
    if (tooltip.copying) return;
    if (!rates) {
      await send(MESSAGE.REFRESH_RATES);
      rates = await readRates();
      failed = !rates;
      if (!rates || !button.matches(':hover, :focus-visible')) return;
    }
    const source = { amount: AMOUNT, currencyCode: code };
    const conversions = convertPrice(source, rates, displayCurrencies(settings), settings.rounding, bankFee(settings));
    if (!conversions.length) return;
    const rect = button.getBoundingClientRect();
    tooltip.show(
      { source, conversions, base: settings.baseCurrency, stale: false, bankFeePercent: settings.bankFeePercent },
      { x: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom },
      button,
    );
  }

  /** The gap between the price and the card, which the pointer crosses to click a row. */
  const REACH = 12;

  function onMove(event: MouseEvent): void {
    if (!tooltip.visible || button.matches(':hover, :focus-visible')) return;
    const card = tooltip.rect();
    if (card && event.clientX >= card.left - REACH && event.clientX <= card.right + REACH &&
        event.clientY >= card.top - REACH && event.clientY <= card.bottom + REACH) return;
    tooltip.hide();
  }
</script>

<svelte:window onmousemove={onMove} onscroll={() => tooltip.hide()}
  onkeydown={(e) => { if (e.key === 'Escape') tooltip.hide(); }} />

<p class="try">
  <span>{t('welcomeTry')}</span>
  <button
    bind:this={button} type="button"
    onmouseenter={open} onfocus={open} onclick={open}
    onblur={() => { if (!tooltip.copying) tooltip.hide(); }}
  >{label}</button>
  {#if failed && !rates}<span class="failed" role="alert">{t('refreshFailed')}</span>{/if}
</p>

<style>
  .try { display: flex; align-items: center; gap: 10px; margin-top: 10px; font-size: 13px; color: var(--fg2); }
  button {
    font: inherit; font-size: 15px; font-weight: 680; font-variant-numeric: tabular-nums;
    color: var(--fg); background: var(--surface2);
    border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 5px 12px; cursor: default;
  }
  button:focus-visible { outline: 2px solid var(--focus); outline-offset: 1px; }
  .failed { font-size: 12.5px; color: var(--danger); }
</style>
