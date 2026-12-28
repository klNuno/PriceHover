/**
 * Built on first use. The content script starts on every page and most pages
 * are never hovered, so what only a price needs waits for one.
 */
export function lazy<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}
