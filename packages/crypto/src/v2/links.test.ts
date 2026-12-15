import { describe, expect, it } from 'vitest';
import * as api from './index';
import * as objects from './objects';
import * as links from './links';

// The package's public surface, plus the internal functions these tests exercise directly.
const v2 = { ...api, ...objects, ...links };

const key = () => crypto.getRandomValues(new Uint8Array(32));
const id = () => v2.randomUuid();

describe('link fragments', () => {
  const ck = key();
  const [c, r] = [id(), id()];
  const good = v2.standardFragment(ck, c, r);

  it('round-trips both new forms and still reads the old one', () => {
    expect(v2.parseLinkFragment(`#${good}`)).toEqual({ format: 'v2', capsuleKey: ck, capsuleId: c, recipientId: r });
    const protectedKey = crypto.getRandomValues(new Uint8Array(81));
    const p = v2.passphraseFragment({ protectedKey, kind: 2, hint: 'café', capsuleId: c, recipientId: r });
    expect(v2.parseLinkFragment(p)).toEqual({ format: 'v2-passphrase', protectedKey, kind: 2, hint: 'café', capsuleId: c, recipientId: r });
    expect(p).not.toContain(Buffer.from(ck).toString('base64url'));
    expect(v2.parseLinkFragment(`k=${Buffer.from(ck).toString('base64url')}`)).toEqual({ format: 'legacy', capsuleKey: ck });
    // Tracking parameters on an old link are tolerated; a second key is not.
    const older = `k=${Buffer.from(ck).toString('base64url')}`;
    expect(v2.parseLinkFragment(`x=1&${older}&x=2`)?.format).toBe('legacy');
    expect(v2.parseLinkFragment(`${older}&${older}`)).toBeNull();
  });

  it.each([
    ['unknown name', `${good}&x=1`],
    ['repeated name', `${good}&c=${good.split('c=')[1]!.split('&')[0]}`],
    ['missing recipient', good.replace(/&r=.*/, '')],
    ['short key', good.replace(/k2=.{5}/, 'k2=')],
    ['both key forms', `${good}&p2=abc`],
    ['a legacy key smuggled next to a new one', `${good}&k=abc`],
    ['padding', good.replace('&c=', '=&c=')],
    ['empty', ''],
    ['a short legacy key', 'k=c2hvcnQ'],
  ])('rejects %s', (_name, fragment) => {
    expect(v2.parseLinkFragment(fragment)).toBeNull();
  });
});

describe('building links', () => {
  const token = 'ABCDEFGHJKMNPQRSTVWXYZ2345';
  const fragment = v2.standardFragment(key(), id(), id());
  it('puts new links under /o/ and keeps the key after the #', () => {
    const url = new URL(v2.buildRecipientLink('https://example.test/', token, fragment));
    expect(url.pathname).toBe(`/o/${token}`);
    expect(url.search).toBe('');
    expect(url.hash).toBe(`#${fragment}`);
  });
  it('cannot build an older link, or take a token that could reshape the address', () => {
    expect(() => v2.buildRecipientLink('https://example.test', token, 'k=abc')).toThrow(/new-format/);
    for (const bad of ['a/b', 'a#b', 'a?b', '']) expect(() => v2.buildRecipientLink('https://example.test', bad, fragment)).toThrow(/token/);
  });
  it('never throws on arbitrary input, and only ever returns a complete link', () => {
    const pieces = ['k', 'k2', 'p2', 't', 'c', 'r', 'h', '=', '&', '#', 'A', '_', '-', '%', '.', '1', '2', ' ', '\u00e9'];
    let state = 7;
    const next = (n: number) => (state = (state * 48271) % 2147483647) % n;
    for (let run = 0; run < 5000; run += 1) {
      const input = Array.from({ length: next(40) }, () => pieces[next(pieces.length)]).join('');
      const parsed = v2.parseLinkFragment(input);
      if (parsed && parsed.format !== 'v2-passphrase') expect(parsed.capsuleKey).toHaveLength(32);
    }
  });
});
