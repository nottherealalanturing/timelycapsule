/**
 * The smallest browser the two telemetry SDKs need, so the real SDKs run in
 * Node and every byte they try to send can be inspected.
 */
import { vi } from 'vitest';

export interface SentRequest {
  url: string;
  body: string;
}

export function installFakeBrowser(initialUrl: string) {
  const sent: SentRequest[] = [];
  const store = new Map<string, string>();
  let current = new URL(initialUrl);
  const location = {
    get href() { return current.href; },
    get pathname() { return current.pathname; },
    get search() { return current.search; },
    get hash() { return current.hash; },
    get host() { return current.host; },
    get hostname() { return current.hostname; },
    get origin() { return current.origin; },
    get protocol() { return current.protocol; },
    toString() { return current.href; },
  };
  const localStorage = {
    get length() { return store.size; },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  const element = () => ({
    setAttribute() {}, getAttribute: () => null, appendChild() {}, addEventListener() {}, removeEventListener() {},
    style: {}, href: '', protocol: 'https:', host: '', search: '', hash: '', pathname: '',
  });
  const document = {
    referrer: `${initialUrl}`,
    title: 'TimelyCapsule',
    cookie: '',
    visibilityState: 'visible',
    documentElement: element(),
    body: element(),
    head: element(),
    createElement: element,
    getElementsByTagName: () => [],
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    get location() { return location; },
    get URL() { return location.href; },
  };
  const navigator = { userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140 Safari/537.36', language: 'en', onLine: true, doNotTrack: null };
  const fetch = async (input: unknown, init?: { body?: unknown }) => {
    let body = init?.body ?? '';
    if (body instanceof Blob) body = await body.text();
    else if (body instanceof Uint8Array) body = new TextDecoder().decode(body);
    sent.push({ url: String(input), body: String(body) });
    return new Response('{}', { status: 200 });
  };
  const window: Record<string, unknown> = {
    location, document, navigator, localStorage, sessionStorage: localStorage, fetch,
    addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval,
    screen: { width: 1280, height: 800 }, innerWidth: 1280, innerHeight: 800,
    history: { pushState() {}, replaceState() {} }, performance, crypto: globalThis.crypto,
  };
  window.window = window;
  window.self = window;
  vi.stubGlobal('window', window);
  vi.stubGlobal('self', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('location', location);
  vi.stubGlobal('navigator', navigator);
  vi.stubGlobal('localStorage', localStorage);
  vi.stubGlobal('fetch', fetch);

  return {
    sent,
    localStorage,
    /** In-app navigation: the address changes, the page (and the SDKs) stay. */
    navigate(url: string) { current = new URL(url, current); },
    allPayloads: () => sent.map((r) => `${r.url}\n${r.body}`).join('\n'),
  };
}
