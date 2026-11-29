/**
 * The address of the restaurant on the cloud, as the owner was given it, for example
 * https://restaurant-erp-black.vercel.app/r/shah-e-lasani. Only that one place is ever opened in the window.
 */
export interface Address {
  /** the normalised address the window opens */
  url: string;
  /** the site part, the only place the window may navigate to */
  origin: string;
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/;

export function parseAddress(input: string): Address | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  // a till on the restaurant's own network may use plain http; anything on the internet must use https
  const ok = u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL.test(u.hostname));
  if (!ok || u.username || u.password) return null;
  const path = u.pathname.replace(/\/+$/, '');
  return { url: `${u.origin}${path}/`, origin: u.origin };
}
