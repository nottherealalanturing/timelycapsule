import { describe, expect, it } from 'vitest';
import { generateCapsuleKey } from '../capsule-key';
import { toBase64Url } from './bytes';
import * as v2 from './index';

const CAPSULE = '2b0c9a3e-1f6d-4c57-9a1e-0c7f4f5b8d21';
const OTHER = '7d9e1c44-52aa-4e0b-b1a4-9f2a6c3e5b10';
const RECIPIENT = 'c1f4b7a2-90de-4f3a-8b6c-2e5d7a9f1034';

describe('guest capsule keys', () => {
  it('write, survive a reload from the stored record, and build a link the recipient can open', async () => {
    const { capsuleKey, record } = v2.newGuestCapsuleKey(CAPSULE);
    const written = await v2.buildSealedLetter(capsuleKey, CAPSULE, { body: 'from a guest' }, [], async () => new Uint8Array(), null);

    const restored = v2.restoreGuestCapsuleKey(record, CAPSULE);
    expect(restored).toEqual(capsuleKey);
    const link = await v2.buildShareLink({ origin: 'https://example.test', token: 'T'.repeat(26), capsuleKey: restored, capsuleId: CAPSULE, recipientId: RECIPIENT, passphrase: null });
    const parsed = v2.readRecipientLink(link.slice(link.indexOf('#')))!;
    const opened = await v2.openRecipientLetter(parsed, await v2.recipientCapsuleKey(parsed, null), written.contentDocEnc, []);
    expect(opened.letter).toMatchObject({ body: 'from a guest' });
  });

  it('each capsule gets its own key', () => {
    expect(v2.newGuestCapsuleKey(CAPSULE).record).not.toBe(v2.newGuestCapsuleKey(CAPSULE).record);
  });

  it('never restores an older key, another capsule’s record or a damaged one', () => {
    const { record } = v2.newGuestCapsuleKey(CAPSULE);
    const older = toBase64Url(generateCapsuleKey());
    for (const [stored, id] of [[older, CAPSULE], [record, OTHER], [record.slice(0, -1), CAPSULE], [`${record}A`, CAPSULE], ['', CAPSULE]] as const) {
      expect(() => v2.restoreGuestCapsuleKey(stored, id)).toThrow(/not a saved key/);
    }
    expect(() => v2.newGuestCapsuleKey('not-an-id')).toThrow();
  });
});
