// Real @tc/crypto throughout. The fake API keeps exactly what the server keeps
// and follows modules/auth/service.ts: the recovery-key lookup does not consume
// the token; reset stores a new masterKeyWrap only when one is sent.
import {
  decryptBytes,
  encryptBytes,
  formatRecoveryCode,
  generateCapsuleKey,
  generateMasterKey,
  generateRecoveryCode,
  unwrapCapsuleKeyForOwner,
  unwrapMasterKeyWithPassword,
  wrapCapsuleKeyForOwner,
  wrapMasterKeyWithPassword,
  wrapMasterKeyWithRecoveryCode,
} from '@tc/crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PasswordResetError, resetWithoutRecoveryCode, resetWithRecoveryCode, type PasswordResetApi } from '../src/lib/password-reset';

// Nearly all the time here is real Argon2id with production parameters (64 MiB,
// 3 passes; up to 7 derivations in one test). Memory-hard hashing slows sharply
// when other packages' tests share the machine: on a CI runner the first test
// needed about 7 s, over Vitest's 5 s default. This file only.
vi.setConfig({ testTimeout: 30_000 });

const OLD = 'old-password-for-tests';
const NEW = 'new-password-for-tests';
const LETTER = 'written before the reset';
const text = (b: Uint8Array) => new TextDecoder().decode(b);

async function makeAccount() {
  const masterKey = generateMasterKey();
  const code = generateRecoveryCode();
  const server = {
    password: OLD,
    masterKeyWrap: await wrapMasterKeyWithPassword(masterKey, OLD),
    recoveryKeyWrap: (await wrapMasterKeyWithRecoveryCode(masterKey, code)) as string | null,
    tokenUsed: false,
  };
  const capsuleKey = generateCapsuleKey();
  const capsule = {
    ownerKeyWrap: await wrapCapsuleKeyForOwner(capsuleKey, masterKey),
    content: await encryptBytes(capsuleKey, new TextEncoder().encode(LETTER)),
  };
  const api = {
    getResetRecoveryKey: vi.fn(async () => {
      if (server.tokenUsed) throw new Error('invalid_or_expired_code');
      return { recoveryKeyWrap: server.recoveryKeyWrap };
    }),
    resetPassword: vi.fn(async (input: { newPassword: string; masterKeyWrap?: string }) => {
      if (server.tokenUsed) throw new Error('invalid_or_expired_code');
      server.tokenUsed = true;
      server.password = input.newPassword;
      if (input.masterKeyWrap) server.masterKeyWrap = input.masterKeyWrap;
    }),
  } satisfies PasswordResetApi;
  return { server, api, capsule, recoveryCode: formatRecoveryCode(code), masterKey };
}

async function openOldCapsule(account: Awaited<ReturnType<typeof makeAccount>>, password: string) {
  const masterKey = await unwrapMasterKeyWithPassword(account.server.masterKeyWrap, password);
  const key = await unwrapCapsuleKeyForOwner(account.capsule.ownerKeyWrap, masterKey);
  return text(await decryptBytes(key, account.capsule.content.iv, account.capsule.content.ciphertext));
}

async function writeNewCapsule(account: Awaited<ReturnType<typeof makeAccount>>, password: string) {
  const masterKey = await unwrapMasterKeyWithPassword(account.server.masterKeyWrap, password);
  const key = generateCapsuleKey();
  const wrap = await wrapCapsuleKeyForOwner(key, masterKey);
  const sealed = await encryptBytes(key, new TextEncoder().encode('written after the reset'));
  const reopened = await unwrapCapsuleKeyForOwner(wrap, masterKey);
  return text(await decryptBytes(reopened, sealed.iv, sealed.ciphertext));
}

let account: Awaited<ReturnType<typeof makeAccount>>;
beforeEach(async () => {
  account = await makeAccount();
});

describe('reset with the recovery code', () => {
  it('keeps existing capsules openable and allows new ones with the new password', async () => {
    await resetWithRecoveryCode(account.api, { token: 't', recoveryCode: account.recoveryCode, newPassword: NEW });
    expect(account.server.password).toBe(NEW);
    expect(await openOldCapsule(account, NEW)).toBe(LETTER);
    expect(await writeNewCapsule(account, NEW)).toBe('written after the reset');
    await expect(unwrapMasterKeyWithPassword(account.server.masterKeyWrap, OLD)).rejects.toThrow();
  });

  it('accepts the code typed in lower case with spaces', async () => {
    const typed = ` ${account.recoveryCode.toLowerCase().replace(/-/g, '- ')} `;
    await resetWithRecoveryCode(account.api, { token: 't', recoveryCode: typed, newPassword: NEW });
    expect(await openOldCapsule(account, NEW)).toBe(LETTER);
  });

  it.each([
    ['another account’s code', () => formatRecoveryCode(generateRecoveryCode())],
    ['garbage', () => 'not a code !!'],
    ['an empty string', () => ''],
  ])('changes nothing for %s, and the link can be retried', async (_n, wrong) => {
    const before = { ...account.server };
    await expect(resetWithRecoveryCode(account.api, { token: 't', recoveryCode: wrong(), newPassword: NEW })).rejects.toMatchObject({
      problem: 'wrong_recovery_code',
    });
    expect(account.api.resetPassword).not.toHaveBeenCalled();
    expect(account.server).toEqual(before);
    await resetWithRecoveryCode(account.api, { token: 't', recoveryCode: account.recoveryCode, newPassword: NEW });
    expect(await openOldCapsule(account, NEW)).toBe(LETTER);
  });

  it('contacts the server for nothing when the new password is too weak', async () => {
    await expect(resetWithRecoveryCode(account.api, { token: 't', recoveryCode: account.recoveryCode, newPassword: 'short' })).rejects.toBeInstanceOf(PasswordResetError);
    expect(account.api.getResetRecoveryKey).not.toHaveBeenCalled();
  });

  it('stops, without resetting, when no recovery kit is on file', async () => {
    account.server.recoveryKeyWrap = null;
    await expect(resetWithRecoveryCode(account.api, { token: 't', recoveryCode: account.recoveryCode, newPassword: NEW })).rejects.toMatchObject({
      problem: 'no_recovery_kit',
    });
    expect(account.api.resetPassword).not.toHaveBeenCalled();
  });

  it('never sends the recovery code or the master key to the server', async () => {
    await resetWithRecoveryCode(account.api, { token: 't', recoveryCode: account.recoveryCode, newPassword: NEW });
    const sent = JSON.stringify([account.api.getResetRecoveryKey.mock.calls, account.api.resetPassword.mock.calls]);
    expect(sent).not.toContain(account.recoveryCode);
    expect(sent).not.toContain(Buffer.from(account.masterKey).toString('base64'));
    expect(sent).not.toContain(Buffer.from(account.masterKey).toString('base64url'));
  });
});

describe('reset without the recovery code', () => {
  it('refuses unless the consequence was explicitly accepted', async () => {
    await expect(resetWithoutRecoveryCode(account.api, { token: 't', newPassword: NEW, acknowledgedLoss: false })).rejects.toMatchObject({
      problem: 'not_acknowledged',
    });
    expect(account.api.resetPassword).not.toHaveBeenCalled();
  });

  it('destroys nothing: the wraps stay, and a later reset with the code restores access', async () => {
    const wraps = { m: account.server.masterKeyWrap, r: account.server.recoveryKeyWrap };
    await resetWithoutRecoveryCode(account.api, { token: 't', newPassword: NEW, acknowledgedLoss: true });
    expect(account.api.resetPassword.mock.calls[0]![0]).not.toHaveProperty('masterKeyWrap');
    expect({ m: account.server.masterKeyWrap, r: account.server.recoveryKeyWrap }).toEqual(wraps);
    // The stated consequence is real: the new password opens nothing…
    await expect(openOldCapsule(account, NEW)).rejects.toThrow();
    await expect(writeNewCapsule(account, NEW)).rejects.toThrow();
    // …and it is reversible with the code.
    account.server.tokenUsed = false;
    await resetWithRecoveryCode(account.api, { token: 't2', recoveryCode: account.recoveryCode, newPassword: 'third-password-here' });
    expect(await openOldCapsule(account, 'third-password-here')).toBe(LETTER);
    expect(await writeNewCapsule(account, 'third-password-here')).toBe('written after the reset');
  });
});
