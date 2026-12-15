/**
 * Storing and changing account key material. The signature checks protect against someone
 * who has account access alone. They cannot protect clients from the server itself:
 * clients verify the master-key tag instead.
 */
import { randomBytes } from 'node:crypto';
import type { KeysetBundleWire, KeysetUploadWire } from '@tc/contracts';
import { and, asc, eq, gt, gte, isNotNull, isNull } from 'drizzle-orm';
import { audit } from '../../db/audit.js';
import type { Database } from '../../db/client.js';
import { capsules, keyNonces, keysetPending, keysets, keysetStates, users } from '../../db/schema/index.js';
import { ApiError } from '../../lib/errors.js';
import {
  decodeUpload,
  encodeUpload,
  parseConsistentUpload,
  parseState,
  sha256,
  transitionStatement,
  verifySignature,
  ZERO_HASH,
  type ParsedState,
  type Upload,
} from './state.js';

export const NONCE_TTL_MS = 10 * 60 * 1000;
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

export type NoncePurpose = 'register' | 'change';
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export const rejected = (why: string) => new ApiError('key_change_rejected', why, 409);

export async function getKeyset(db: Database, userId: string, sinceEpoch?: number): Promise<KeysetBundleWire | null> {
  const [row] = await db.select().from(keysets).where(eq(keysets.userId, userId)).limit(1);
  if (!row) return null;
  const from = sinceEpoch && sinceEpoch > 0 ? Math.min(sinceEpoch, row.epoch) : row.epoch;
  const states = await db
    .select()
    .from(keysetStates)
    .where(and(eq(keysetStates.userId, userId), gte(keysetStates.epoch, from)))
    .orderBy(asc(keysetStates.epoch));
  return {
    userId,
    chain: states.map((s) => ({ state: s.state.toString('base64url'), tag: s.tag.toString('base64url') })),
    envelope: row.envelope.toString('base64url'),
    wrappedAuthKey: row.wrappedAuthKey.toString('base64url'),
  };
}

/** One live nonce per account and purpose; asking again retires the last. */
export async function issueNonce(db: Database, userId: string, purpose: NoncePurpose): Promise<Buffer> {
  const nonce = randomBytes(32);
  await db.delete(keyNonces).where(and(eq(keyNonces.userId, userId), eq(keyNonces.purpose, purpose)));
  await db.insert(keyNonces).values({ userId, purpose, nonce, expiresAt: new Date(Date.now() + NONCE_TTL_MS) });
  return nonce;
}

export async function activeNonce(db: Database, userId: string, purpose: NoncePurpose) {
  const [row] = await db
    .select()
    .from(keyNonces)
    .where(and(eq(keyNonces.userId, userId), eq(keyNonces.purpose, purpose), isNull(keyNonces.usedAt), gt(keyNonces.expiresAt, new Date())))
    .limit(1);
  if (!row) throw rejected('The request expired. Start again.');
  return row;
}

/** Inside the transaction that acts on it, so a nonce authorizes one change at most. */
async function consumeNonce(tx: Tx, id: string): Promise<void> {
  const used = await tx
    .update(keyNonces)
    .set({ usedAt: new Date() })
    .where(and(eq(keyNonces.id, id), isNull(keyNonces.usedAt)))
    .returning({ id: keyNonces.id });
  if (used.length === 0) throw rejected('The request expired. Start again.');
}

/** A first keyset: epoch 1, no previous state, signed by the key it names. */
function checkRegistration(userId: string, upload: Upload, signature: Buffer, nonce: Buffer): ParsedState {
  const state = parseConsistentUpload(upload);
  if (!state || state.epoch !== 1 || !state.previousHash.equals(ZERO_HASH)) throw rejected('The key data is not consistent.');
  const statement = transitionStatement({
    userId,
    keysetId: state.keysetId,
    oldEpoch: 0,
    oldStateHash: ZERO_HASH,
    newStateHash: sha256(upload.state),
    nonce,
  });
  if (!verifySignature(state.publicKey, statement, signature)) throw rejected('The key data is not signed correctly.');
  return state;
}

export async function registerKeyset(db: Database, userId: string, wire: KeysetUploadWire, signature: string): Promise<void> {
  const upload = decodeUpload(wire);
  const nonce = await activeNonce(db, userId, 'register');
  const state = checkRegistration(userId, upload, Buffer.from(signature, 'base64url'), nonce.nonce);
  await db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).limit(1).for('update');
    if (!user || user.cryptoVersion !== 'none') throw rejected('This account already has encryption keys. They are never replaced here.');
    const [wrapped] = await tx
      .select({ id: capsules.id })
      .from(capsules)
      .where(and(eq(capsules.ownerId, userId), isNotNull(capsules.ownerKeyWrap)))
      .limit(1);
    if (wrapped) throw rejected('This account has capsules encrypted with earlier keys. They are never replaced here.');
    const [taken] = await tx.select({ userId: keysets.userId }).from(keysets).where(eq(keysets.keysetId, state.keysetId)).limit(1);
    if (taken) throw rejected('The key data is not consistent.');
    await consumeNonce(tx, nonce.id);
    await tx.insert(keysets).values({
      userId,
      keysetId: state.keysetId,
      epoch: 1,
      publicKey: state.publicKey,
      envelopeId: state.envelopeId,
      envelope: upload.envelope,
      wrappedAuthKey: upload.wrappedAuthKey,
    });
    await tx.insert(keysetStates).values({ userId, epoch: 1, state: upload.state, tag: upload.tag });
    await tx.update(users).set({ cryptoVersion: 'v2', updatedAt: new Date() }).where(eq(users.id, userId));
  });
  await audit(db, { actorType: 'user', actorId: userId, action: 'keys.registered', subjectType: 'user', subjectId: userId });
}

/**
 * A change must build directly on the current state (next epoch, naming its hash) and change
 * exactly one thing: the recovery envelope, or the signing key.
 */
function checkNextState(current: typeof keysets.$inferSelect, currentBytes: Buffer, upload: Upload): ParsedState {
  const next = parseConsistentUpload(upload);
  const previous = parseState(currentBytes);
  if (!next || !previous) throw rejected('The key data is not consistent.');
  if (next.keysetId !== current.keysetId || next.epoch !== current.epoch + 1 || !next.previousHash.equals(sha256(currentBytes))) {
    throw rejected('The account’s keys changed in the meantime. Start again.');
  }
  const newEnvelope = !next.envelopeHash.equals(previous.envelopeHash);
  const newAuthKey = !next.publicKey.equals(previous.publicKey);
  if (newEnvelope === newAuthKey) throw rejected('Change the recovery key or the signing key, one at a time.');
  const sameEnvelopeId = next.envelopeId === previous.envelopeId;
  const sameWrappedKey = next.wrappedKeyHash.equals(previous.wrappedKeyHash);
  // A new envelope has a new identifier and leaves the signing key alone; a new signing key is the reverse.
  if (newEnvelope ? sameEnvelopeId || !sameWrappedKey : !sameEnvelopeId || sameWrappedKey) {
    throw rejected('The key data is not consistent.');
  }
  return next;
}

async function currentState(db: Database | Tx, userId: string) {
  const [row] = await db.select().from(keysets).where(eq(keysets.userId, userId)).limit(1);
  if (!row) throw rejected('This account has no encryption keys.');
  const [state] = await db
    .select()
    .from(keysetStates)
    .where(and(eq(keysetStates.userId, userId), eq(keysetStates.epoch, row.epoch)))
    .limit(1);
  return { row, state: state! };
}

export async function stagePending(db: Database, userId: string, wire: KeysetUploadWire): Promise<void> {
  const upload = decodeUpload(wire);
  const { row, state } = await currentState(db, userId);
  checkNextState(row, state.state, upload);
  const values = { userId, ...upload, expiresAt: new Date(Date.now() + PENDING_TTL_MS) };
  await db.insert(keysetPending).values(values).onConflictDoUpdate({ target: keysetPending.userId, set: values });
}

export async function getPending(db: Database, userId: string) {
  const [row] = await db
    .select()
    .from(keysetPending)
    .where(and(eq(keysetPending.userId, userId), gt(keysetPending.expiresAt, new Date())))
    .limit(1);
  return row ? { upload: encodeUpload(row), expiresAt: row.expiresAt.toISOString() } : null;
}

export async function cancelPending(db: Database, userId: string): Promise<void> {
  await db.delete(keysetPending).where(eq(keysetPending.userId, userId));
}

/** Activates the pending state in one transaction. Copies made earlier (backups, downloads) are not affected. */
export async function commitPending(db: Database, userId: string, signature: string, newKeySignature: string | null): Promise<number> {
  const nonce = await activeNonce(db, userId, 'change');
  const epoch = await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
    const [pending] = await tx
      .select()
      .from(keysetPending)
      .where(and(eq(keysetPending.userId, userId), gt(keysetPending.expiresAt, new Date())))
      .limit(1);
    if (!pending) throw rejected('There is no pending key change.');
    const { row, state } = await currentState(tx, userId);
    const next = checkNextState(row, state.state, pending);
    const statement = transitionStatement({
      userId,
      keysetId: row.keysetId,
      oldEpoch: row.epoch,
      oldStateHash: sha256(state.state),
      newStateHash: sha256(pending.state),
      nonce: nonce.nonce,
    });
    // Authorized by the key the account has now, never by one that arrives with the change.
    if (!verifySignature(row.publicKey, statement, Buffer.from(signature, 'base64url'))) {
      throw rejected('The change is not signed by this account’s current key.');
    }
    if (!next.publicKey.equals(row.publicKey)) {
      if (!newKeySignature || !verifySignature(next.publicKey, statement, Buffer.from(newKeySignature, 'base64url'))) {
        throw rejected('The new key did not prove that it works.');
      }
    }
    await consumeNonce(tx, nonce.id);
    await tx
      .update(keysets)
      .set({
        epoch: next.epoch,
        publicKey: next.publicKey,
        envelopeId: next.envelopeId,
        envelope: pending.envelope,
        wrappedAuthKey: pending.wrappedAuthKey,
        updatedAt: new Date(),
      })
      .where(eq(keysets.userId, userId));
    await tx.insert(keysetStates).values({ userId, epoch: next.epoch, state: pending.state, tag: pending.tag });
    await tx.delete(keysetPending).where(eq(keysetPending.userId, userId));
    return next.epoch;
  });
  await audit(db, { actorType: 'user', actorId: userId, action: 'keys.changed', subjectType: 'user', subjectId: userId, metadata: { epoch } });
  return epoch;
}
