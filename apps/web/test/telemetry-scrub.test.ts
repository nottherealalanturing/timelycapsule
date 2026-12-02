import { describe, expect, it } from 'vitest';
import { isSensitiveLocation, scrubDeep, scrubString, templatePath } from '../src/lib/telemetry/scrub';
import { FAKE, ORIGIN, REVEAL_URL, survivors } from './helpers/secrets';

describe('scrubString', () => {
  const cases: Record<string, string> = {
    'reveal link': REVEAL_URL,
    'relative reveal link': `navigate to /c/${FAKE.recipientToken}#k=${FAKE.capsuleKey} failed`,
    'API reveal path': `GET /v1/r/${FAKE.recipientToken}?gate=1 404`,
    'API reveal path with identity proof': `GET /v1/r/${FAKE.recipientToken}?identityGate=${FAKE.identityGate} 200`,
    'absolute API URL with proof': `https://api.timelycapsule.com/v1/r/${FAKE.recipientToken}?identityGate=${encodeURIComponent(FAKE.identityGate)}`,
    'proof as a bare parameter': `request failed identityGate=${FAKE.identityGate}`,
    'proof in JSON': JSON.stringify({ identityGate: FAKE.identityGate, placeGate: FAKE.identityGate }),
    'bare fragment': `#k=${FAKE.capsuleKey}`,
    'encoded link': encodeURIComponent(REVEAL_URL),
    'reset link': `${ORIGIN}/reset?token=${FAKE.resetToken}`,
    'guest signup': `/signup?guestToken=${FAKE.guestToken}`,
    'presigned URL': `https://b.acc.r2.cloudflarestorage.com/media/a/b/photo.png?X-Amz-Signature=${FAKE.signature}`,
    'key quoted alone': `bad key ${FAKE.capsuleKey}`,
    'token quoted alone': `unknown token ${FAKE.recipientToken}`,
    'bearer header': `Authorization: Bearer ${FAKE.resetToken}`,
    'JSON text': JSON.stringify({ link: REVEAL_URL, guestToken: FAKE.guestToken }),
  };
  it.each(Object.entries(cases))('removes secrets from a %s', (_name, input) => {
    expect(survivors(scrubString(input))).toEqual([]);
  });

  it('keeps what is needed to debug', () => {
    expect(scrubString('TypeError: Cannot read properties of undefined')).toBe('TypeError: Cannot read properties of undefined');
    expect(scrubString(`${ORIGIN}/_next/static/chunks/0abc123DEF456ghi789JKL.js?dpl=1`)).toBe(
      `${ORIGIN}/_next/static/chunks/0abc123DEF456ghi789JKL.js`,
    );
    expect(scrubString(`${ORIGIN}/settings/profile`)).toBe(`${ORIGIN}/settings/profile`);
  });

  it('drops every path segment that is not a fixed route name', () => {
    expect(templatePath(`/c/${FAKE.recipientToken}`)).toBe('/c/[id]');
    expect(templatePath('/capsule/2cf3134e-9c00-40eb-a5ef-8dc57dca2b5b/edit')).toBe('/capsule/[id]/edit');
    expect(templatePath('/c/short')).toBe('/c/[id]');
  });

  it('reaches nested values and object keys', () => {
    const out = scrubDeep({ a: [{ b: { c: REVEAL_URL } }], [REVEAL_URL]: 1, event_id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' });
    expect(survivors(JSON.stringify(out))).toEqual([]);
    expect(JSON.stringify(out)).toContain('a1b2c3d4e5f60718293a4b5c6d7e8f90');
  });

  it('knows which pages are sensitive', () => {
    for (const url of [REVEAL_URL, `${ORIGIN}/try`, `${ORIGIN}/try/capsule/1`, `${ORIGIN}/reset?token=x`, `${ORIGIN}/signup?guestToken=x`, `${ORIGIN}/x#k=abc`]) {
      expect(isSensitiveLocation(new URL(url)), url).toBe(true);
    }
    for (const url of [`${ORIGIN}/`, `${ORIGIN}/home`, `${ORIGIN}/pricing`, `${ORIGIN}/capsule/1`, `${ORIGIN}/careers`]) {
      expect(isSensitiveLocation(new URL(url)), url).toBe(false);
    }
  });
});
