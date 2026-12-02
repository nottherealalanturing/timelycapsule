import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRecipientLink, copyLink, mailtoHref, shareCapability, shareLink } from '../src/lib/share-links';

const LINK = buildRecipientLink('https://timelycapsule.com', 'tok123', 'k=SECRETKEY');

afterEach(() => vi.unstubAllGlobals());

describe('share links (F1 Phase 0)', () => {
  it('builds the same link shape the recipient page reads', () => {
    expect(LINK).toBe('https://timelycapsule.com/c/tok123#k=SECRETKEY');
  });

  it('detects native sharing, and falls back when it is missing or refuses links', () => {
    expect(shareCapability(undefined)).toBe('manual');
    expect(shareCapability({})).toBe('manual');
    expect(shareCapability({ share: async () => {} })).toBe('native');
    expect(shareCapability({ share: async () => {}, canShare: () => false })).toBe('manual');
    expect(shareCapability({ share: async () => {}, canShare: () => { throw new Error('x'); } })).toBe('manual');
  });

  it('shares through the native sheet, treats cancel as not an error, and reports other failures', async () => {
    const share = vi.fn(async () => {});
    expect(await shareLink({ share }, LINK, 'T')).toBe('shared');
    expect(share).toHaveBeenCalledWith({ title: 'T', url: LINK });
    const abort = Object.assign(new Error('closed'), { name: 'AbortError' });
    expect(await shareLink({ share: async () => { throw abort; } }, LINK, 'T')).toBe('cancelled');
    expect(await shareLink({ share: async () => { throw new Error('boom'); } }, LINK, 'T')).toBe('failed');
    expect(await shareLink({}, LINK, 'T')).toBe('unsupported');
  });

  it('copies through the clipboard, and says so when it cannot', async () => {
    const writeText = vi.fn(async () => {});
    expect(await copyLink({ clipboard: { writeText } }, LINK)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(await copyLink({}, LINK)).toBe(false);
    expect(await copyLink({ clipboard: { writeText: async () => { throw new Error('denied'); } } }, LINK)).toBe(false);
  });

  it('puts the link only in the mailto the owner opens on their own device', () => {
    const href = mailtoHref(LINK, 'Sam');
    expect(href.startsWith('mailto:?')).toBe(true);
    expect(decodeURIComponent(href)).toContain(LINK);
  });

  it('never touches the network', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', fetchSpy);
    vi.stubGlobal('navigator', { sendBeacon: fetchSpy });
    await shareLink({ share: async () => {} }, LINK, 'T');
    await copyLink({ clipboard: { writeText: async () => {} } }, LINK);
    mailtoHref(LINK, 'Sam');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the share code carries no request, logging or telemetry call', () => {
    for (const file of ['../src/lib/share-links.ts', '../src/components/composer/SharePanel.tsx']) {
      const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      for (const banned of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /api-client/, /\btrack\s*\(/, /analytics/, /console\./, /posthog/i, /sentry/i]) {
        expect(code, `${file} must not match ${banned}`).not.toMatch(banned);
      }
    }
  });
});
