/**
 * The content script cannot open the options page or force a rate refresh on
 * its own, since both live in the background. Every message here is safe to
 * lose: the caller gets `null` and carries on without the answer.
 */
export const MESSAGE = {
  OPEN_OPTIONS: 'openOptions',
  REFRESH_RATES: 'refreshRates',
  /**
   * Separate from `REFRESH_RATES` because the two can fail independently: the
   * crypto host may be unreachable, or its permission revoked, while the fiat
   * one answers fine. One result for both would report either a success that
   * did not happen or a failure that did not either.
   */
  REFRESH_CRYPTO: 'refreshCryptoRates',
  /**
   * The artwork for the rows a tooltip is about to show. The whole set is
   * 50 kB, and a content script is parsed again in every page and every frame.
   */
  FLAGS: 'flags',
} as const;

/** Country code to data URI. A missing one has no artwork. */
export type FlagImages = Record<string, string>;

export type MessageType = (typeof MESSAGE)[keyof typeof MESSAGE];

export interface RefreshResult {
  ok: boolean;
  timestamp?: number;
  /**
   * Nothing was attempted, so nothing failed: the feature is off, or its
   * permission is not held. A caller that treats this as a failure backs off
   * from a host it never asked anything of.
   */
  skipped?: boolean;
}

export function send<T = unknown>(type: MessageType, payload?: object): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ ...payload, type }, (response) => {
        // Reading lastError is what suppresses the "unchecked runtime.lastError"
        // console noise when nothing is listening.
        void chrome.runtime.lastError;
        resolve((response as T) ?? null);
      });
    } catch {
      resolve(null);
    }
  });
}
