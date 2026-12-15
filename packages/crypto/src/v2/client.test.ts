/** Whole flows as an owner and a recipient would run them, including what a hostile server might serve. */
import { describe, expect, it, vi } from 'vitest';
import { encryptBytes } from '../aes';
import { concatBytes, toBase64Url } from '../encoding';
import { encodeCapsuleKeyForLink, generateCapsuleKey, wrapCapsuleKeyForOwner, wrapCapsuleKeyWithPassphrase } from '../capsule-key';
import { generateMasterKey } from '../master-key';
import * as v2 from './index';
import { standardFragment } from './links';
import * as objects from './objects';

vi.setConfig({ testTimeout: 60_000 });

const text = (s: string) => new TextEncoder().encode(s);
const id = () => v2.randomUuid();
const letter = { type: 'doc', content: 'hello' };

async function account(): Promise<v2.UnlockedKeys> {
  const userId = id();
  const created = await v2.createKeyset({ userId, nonce: crypto.getRandomValues(new Uint8Array(32)) });
  const u = created.upload;
  const bundle = { chain: [{ state: u.state, tag: u.tag }], envelope: u.envelope, wrappedAuthKey: u.wrappedAuthKey };
  return v2.toUnlockedKeys(userId, created.masterKey, bundle, await v2.verifyKeyset(created.masterKey, bundle, null));
}

/** A sealed capsule with two attachments, as the server would hold it. */
async function sealedCapsule(keys: v2.UnlockedKeys) {
  const capsuleId = id();
  const { capsuleKey, ownerKeyWrap } = await v2.newCapsuleKey(keys, capsuleId);
  const files = await Promise.all(['photo', 'voice'].map((name) => v2.encryptAttachment(capsuleKey, capsuleId, text(name))));
  const draft = await v2.encryptLetter(capsuleKey, capsuleId, { ...letter, content: 'first draft' }, null);
  const sealed = await v2.buildSealedLetter(capsuleKey, capsuleId, letter, files.map((f) => f.mediaId), async (m) => files.find((f) => f.mediaId === m)!.blob, draft.pin);
  const served = files.map((f) => ({ id: f.mediaId, released: false }));
  return { capsuleId, capsuleKey, ownerKeyWrap, files, served, draft, contentDocEnc: sealed.contentDocEnc, pin: sealed.pin };
}

/** An older capsule, written the way the current app writes one. */
async function olderCapsule() {
  const masterKey = generateMasterKey();
  const capsuleKey = generateCapsuleKey();
  const older = async (bytes: Uint8Array) => {
    const { iv, ciphertext } = await encryptBytes(capsuleKey, bytes);
    return concatBytes(iv, ciphertext);
  };
  return {
    keys: { kind: 'legacy' as const, userId: id(), masterKey },
    capsuleKey,
    ownerKeyWrap: await wrapCapsuleKeyForOwner(capsuleKey, masterKey),
    contentDocEnc: toBase64Url(await older(text(JSON.stringify(letter)))),
    file: await older(text('old photo')),
    fragment: encodeCapsuleKeyForLink(capsuleKey),
  };
}

describe('owner and recipient, new format', () => {
  it('seals, shares a link, and the recipient reads the letter and the files', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const recipientId = id();
    const url = new URL(await v2.buildShareLink({ origin: 'https://example.test', token: 'TOKEN', capsuleKey: c.capsuleKey, capsuleId: c.capsuleId, recipientId, passphrase: null }));
    const link = v2.readRecipientLink(url.hash)!;
    expect(link.format).toBe('v2');
    const capsuleKey = await v2.recipientCapsuleKey(link, null);
    const opened = await v2.openRecipientLetter(link, capsuleKey, c.contentDocEnc, c.served);
    expect(opened.letter).toMatchObject(letter);
    expect(opened.problems).toEqual([]);
    const file = c.files[0]!;
    await expect(v2.openAttachment(opened, file.mediaId, file.blob)).resolves.toEqual(text('photo'));
    const mine = await v2.openOwnerLetter(keys, c.capsuleId, { state: 'sealed', ownerKeyWrap: c.ownerKeyWrap, contentDocEnc: c.contentDocEnc }, c.served, c.pin);
    expect(mine.versionChecked).toBe(true);
    expect(mine.problems).toEqual([]);
  });

  it('the same with a passphrase on the link', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const passphrase = v2.generateLinkPassphrase();
    const url = new URL(await v2.buildShareLink({ origin: 'https://example.test', token: 'TOKEN', capsuleKey: c.capsuleKey, capsuleId: c.capsuleId, recipientId: id(), passphrase: { passphrase, kind: 1, hint: 'where' } }));
    expect(url.hash).not.toContain(toBase64Url(c.capsuleKey));
    const link = v2.readRecipientLink(url.hash)!;
    await expect(v2.recipientCapsuleKey(link, null)).rejects.toThrow();
    await expect(v2.recipientCapsuleKey(link, v2.generateLinkPassphrase())).rejects.toThrow();
    await expect(v2.recipientCapsuleKey(link, passphrase.toLowerCase())).resolves.toEqual(c.capsuleKey);
  });

  it('a server cannot pass off a draft, another capsule or an older-format letter as the sealed one', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const other = await sealedCapsule(keys);
    const link = v2.parseLinkFragment(standardFragment(c.capsuleKey, c.capsuleId, id()))!;
    const { draft } = c;
    await expect(v2.openRecipientLetter(link, c.capsuleKey, draft.contentDocEnc, [])).rejects.toThrow(v2.CapsuleVerificationError);
    await expect(v2.openRecipientLetter(link, c.capsuleKey, other.contentDocEnc, other.served)).rejects.toThrow();
    const { iv, ciphertext } = await encryptBytes(c.capsuleKey, text(JSON.stringify(letter)));
    await expect(v2.openRecipientLetter(link, c.capsuleKey, toBase64Url(concatBytes(iv, ciphertext)), [])).rejects.toThrow(/version 2/);
    await expect(v2.openOwnerLetter(keys, c.capsuleId, { state: 'sealed', ownerKeyWrap: c.ownerKeyWrap, contentDocEnc: draft.contentDocEnc }, [], null)).rejects.toThrow(v2.CapsuleVerificationError);
  });

  it('checks a sealed list even if the server claims the capsule is still a draft', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const opened = await v2.openOwnerLetter(keys, c.capsuleId, { state: 'draft', ownerKeyWrap: c.ownerKeyWrap, contentDocEnc: c.contentDocEnc }, c.served.slice(1), null);
    expect(opened.problems.join()).toMatch(/missing/);
  });

  it('refuses a swapped, altered or unlisted file', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const opened = await v2.openOwnerLetter(keys, c.capsuleId, { state: 'sealed', ownerKeyWrap: c.ownerKeyWrap, contentDocEnc: c.contentDocEnc }, c.served, c.pin);
    const [a, b] = c.files;
    const open = (mediaId: string, ciphertext: Uint8Array) => v2.openAttachment(opened, mediaId, ciphertext);
    await expect(open(a!.mediaId, b!.blob)).rejects.toThrow(v2.CapsuleVerificationError);
    const replaced = await v2.encryptAttachment(c.capsuleKey, c.capsuleId, text('photo'), a!.mediaId);
    await expect(open(a!.mediaId, replaced.blob)).rejects.toThrow(v2.CapsuleVerificationError);
    const extra = await v2.encryptAttachment(c.capsuleKey, c.capsuleId, text('extra'));
    await expect(open(extra.mediaId, extra.blob)).rejects.toThrow(/not sealed/);
  });

  it('cannot be made to skip the sealed list', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const capsule = { state: 'draft', ownerKeyWrap: c.ownerKeyWrap, contentDocEnc: c.contentDocEnc };
    await expect(v2.openOwnerLetter(keys, c.capsuleId, capsule, null as unknown as [], c.pin)).rejects.toThrow(/required/);
    const opened = await v2.openOwnerLetter(keys, c.capsuleId, capsule, [], c.pin);
    const a = c.files[0]!;
    const replaced = await v2.encryptAttachment(c.capsuleKey, c.capsuleId, text('photo'), a.mediaId);
    // Editing or copying what was handed out changes nothing about what may be opened.
    opened.attachments!.rows.length = 0;
    (opened.letter as { tcSealed: { attachments: unknown[] } }).tcSealed.attachments.length = 0;
    await expect(v2.openAttachment(opened, a.mediaId, replaced.blob)).rejects.toThrow(/not the one sealed/);
    await expect(v2.openAttachment(opened, a.mediaId, a.blob)).resolves.toEqual(text('photo'));
    await expect(v2.openAttachment({ ...opened, attachments: null }, a.mediaId, replaced.blob)).rejects.toThrow(/Open the letter/);
  });

  it('notices an earlier version of a letter on a device that has seen a later one', async () => {
    const keys = await account();
    const capsuleId = id();
    const { capsuleKey, ownerKeyWrap } = await v2.newCapsuleKey(keys, capsuleId);
    const one = await v2.encryptLetter(capsuleKey, capsuleId, { n: 1 }, null);
    const two = await v2.encryptLetter(capsuleKey, capsuleId, { n: 2 }, one.pin);
    const otherTwo = await v2.encryptLetter(capsuleKey, capsuleId, { n: 'two, written elsewhere' }, one.pin);
    const open = (contentDocEnc: string | null, seen: v2.DraftPin | null, state = 'draft') =>
      v2.openOwnerLetter(keys, capsuleId, { state, ownerKeyWrap, contentDocEnc }, [], seen);
    await expect(open(two.contentDocEnc, one.pin)).resolves.toMatchObject({ letter: { n: 2 }, pin: two.pin, versionChecked: true });
    await expect(open(one.contentDocEnc, two.pin)).rejects.toThrow(v2.StaleDraftError);
    await expect(open(otherTwo.contentDocEnc, two.pin)).rejects.toThrow(v2.StaleDraftError);
    await expect(open(null, two.pin)).rejects.toThrow(v2.StaleDraftError);
    // With no record there is nothing to compare with, and the result says so.
    await expect(open(one.contentDocEnc, null)).resolves.toMatchObject({ letter: { n: 1 }, versionChecked: false });
    await expect(open(two.contentDocEnc, { ...two.pin, capsuleId: id() })).rejects.toThrow(/version record/);
    await expect(v2.copyLetterToDraft(keys, { id: capsuleId, state: 'draft', ownerKeyWrap, contentDocEnc: one.contentDocEnc }, id(), two.pin)).rejects.toThrow(v2.StaleDraftError);
  });

  it('notices a draft served in place of the sealed letter', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const capsule = { state: 'draft', ownerKeyWrap: c.ownerKeyWrap, contentDocEnc: c.draft.contentDocEnc };
    await expect(v2.openOwnerLetter(keys, c.capsuleId, capsule, c.served, c.pin)).rejects.toThrow(v2.StaleDraftError);
  });

  it('never puts decrypted content into an error', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const link = v2.parseLinkFragment(standardFragment(c.capsuleKey, c.capsuleId, id()))!;
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) => vi.spyOn(console, name));
    for (const content of ['SECRET-WORDS not json', '"SECRET-WORDS"', '{"note":"SECRET-WORDS"}', '["SECRET-WORDS"]', 'null']) {
      const bad = v2.toStandardBase64(await objects.sealContent(c.capsuleKey, c.capsuleId, text(content)));
      const error = await v2.openRecipientLetter(link, c.capsuleKey, bad, []).then(() => null, (e: Error) => e);
      expect(error, content).toBeInstanceOf(v2.UnreadableContentError);
      expect(`${error!.message} ${error!.stack} ${JSON.stringify(error)} ${String((error as { cause?: unknown }).cause)}`).not.toContain('SECRET');
    }
    const wrongKey = v2.parseLinkFragment(standardFragment(crypto.getRandomValues(new Uint8Array(32)), c.capsuleId, id()))!;
    await expect(v2.openRecipientLetter(wrongKey, await v2.recipientCapsuleKey(wrongKey, null), c.contentDocEnc, [])).rejects.toThrow(v2.DecryptError);
    for (const spy of logs) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('will not seal over a missing, foreign or repeated file', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const other = await sealedCapsule(keys);
    const ids = [c.files[0]!.mediaId];
    await expect(v2.buildSealedLetter(c.capsuleKey, c.capsuleId, letter, ids, async () => Promise.reject(new Error('gone')), null)).rejects.toThrow('gone');
    await expect(v2.buildSealedLetter(c.capsuleKey, c.capsuleId, letter, ids, async () => other.files[0]!.blob, null)).rejects.toThrow();
    await expect(v2.buildSealedLetter(c.capsuleKey, c.capsuleId, letter, [ids[0]!, ids[0]!], async () => c.files[0]!.blob, null)).rejects.toThrow(/twice/);
  });

  it('copies a letter under a new key that does not carry the old seal', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const copyId = id();
    const copy = await v2.copyLetterToDraft(keys, { id: c.capsuleId, state: 'sealed', ownerKeyWrap: c.ownerKeyWrap, contentDocEnc: c.contentDocEnc }, copyId, c.pin);
    expect(await v2.openCapsuleKey(keys, copyId, copy.ownerKeyWrap)).not.toEqual(c.capsuleKey);
    const opened = await v2.openOwnerLetter(keys, copyId, { state: 'draft', ownerKeyWrap: copy.ownerKeyWrap, contentDocEnc: copy.contentDocEnc! }, [], copy.pin!);
    expect(opened.letter).toEqual(letter);
  });

  it('carries replies both ways and binds them to thread and author', async () => {
    const keys = await account();
    const c = await sealedCapsule(keys);
    const thread = v2.replyThreadFromLink(v2.parseLinkFragment(standardFragment(c.capsuleKey, c.capsuleId, id()))!, c.capsuleKey);
    const sent = await v2.encryptReply(thread, 'recipient', 'thank you 🌊');
    const reply = { id: sent.messageId, author: 'recipient' as const, bodyEnc: sent.bodyEnc };
    await expect(v2.decryptReply(thread, reply)).resolves.toBe('thank you 🌊');
    await expect(v2.decryptReply(thread, { ...reply, author: 'sender' })).rejects.toThrow();
    await expect(v2.decryptReply({ ...thread, older: false, recipientId: id(), capsuleId: c.capsuleId }, reply)).rejects.toThrow();
  });
});

describe('older accounts and links: read, never write', () => {
  it('the owner reads an older letter and file', async () => {
    const o = await olderCapsule();
    const opened = await v2.openOwnerLetter(o.keys, id(), { state: 'sealed', ownerKeyWrap: o.ownerKeyWrap, contentDocEnc: o.contentDocEnc }, [], null);
    expect(opened).toMatchObject({ letter, older: true, problems: [] });
    await expect(v2.openAttachment(opened, id(), o.file)).resolves.toEqual(text('old photo'));
  });

  it('the recipient reads through an older link and can reply', async () => {
    const o = await olderCapsule();
    const link = v2.readRecipientLink(`#${o.fragment}`)!;
    expect(link.format).toBe('legacy');
    const capsuleKey = await v2.recipientCapsuleKey(link, null);
    expect((await v2.openRecipientLetter(link, capsuleKey, o.contentDocEnc, [])).letter).toEqual(letter);
    const thread = v2.replyThreadFromLink(link, capsuleKey);
    const sent = await v2.encryptReply(thread, 'recipient', 'still here');
    await expect(v2.decryptReply(thread, { id: sent.messageId, author: 'recipient', bodyEnc: sent.bodyEnc })).resolves.toBe('still here');
  });

  it('no writer accepts an older key', async () => {
    const o = await olderCapsule();
    const keys = await account();
    const capsuleId = id();
    // Both routes an older key can arrive by: an older account's wrap and an older link.
    const fromAccount = await v2.openCapsuleKey(o.keys, capsuleId, o.ownerKeyWrap);
    const link = v2.readRecipientLink(`#${o.fragment}`)!;
    const fromLink = await v2.recipientCapsuleKey(link, null);
    for (const key of [fromAccount, fromLink, o.capsuleKey]) {
      const writes = [
        () => v2.encryptLetter(key, capsuleId, letter, null),
        () => v2.encryptAttachment(key, capsuleId, text('x')),
        () => v2.buildSealedLetter(key, capsuleId, letter, [], async () => new Uint8Array(), null),
        () => v2.buildShareLink({ origin: 'https://example.test', token: 'T', capsuleKey: key, capsuleId, recipientId: id(), passphrase: null }),
        () => v2.ownerWrapFor(keys, capsuleId, key),
        () => v2.encryptReply({ older: false, capsuleKey: key, capsuleId, recipientId: id() }, 'recipient', 'x'),
      ];
      for (const write of writes) await expect(write()).rejects.toThrow(v2.OlderKeyWriteError);
    }
  });

  it('a current key cannot be used to write the older format', async () => {
    const keys = await account();
    const { capsuleKey } = await v2.newCapsuleKey(keys, id());
    await expect(v2.encryptReply({ older: true, capsuleKey }, 'recipient', 'x')).rejects.toThrow(/older format/);
  });

  it('the public surface has no function that writes with an arbitrary key', () => {
    const internal = ['sealContent', 'sealMedia', 'sealReply', 'sealOwnerWrap', 'sealRecoveryEnvelope', 'sealAuthKey', 'sealDeviceInner', 'sealLinkPassphrase', 'sealLocalDraft', 'sealWithKey', 'sealWithSecret', 'standardFragment', 'passphraseFragment', 'buildRecipientLink', 'registerCapsuleKey'];
    for (const name of internal) expect(v2, name).not.toHaveProperty(name);
  });

  it('the sender cannot reply on an older capsule', async () => {
    const o = await olderCapsule();
    await expect(v2.encryptReply({ older: true, capsuleKey: o.capsuleKey }, 'owner', 'no')).rejects.toThrow();
  });

  it('a stored passphrase key still opens', async () => {
    const o = await olderCapsule();
    const stored = await wrapCapsuleKeyWithPassphrase(o.capsuleKey, 'the old passphrase');
    await expect(v2.openOlderPassphraseSeal('the old passphrase', stored)).resolves.toEqual(o.capsuleKey);
  });

  it('writers refuse older keys at compile time', async () => {
    const o = await olderCapsule();
    // Never called: the two lines only have to fail the type check without the suppressions.
    const unused = () => {
      // @ts-expect-error older keys cannot make a new capsule
      void v2.newCapsuleKey(o.keys, id());
      // @ts-expect-error older keys cannot wrap a capsule key
      void v2.ownerWrapFor(o.keys, id(), o.capsuleKey);
    };
    expect(typeof unused).toBe('function');
  });
});
