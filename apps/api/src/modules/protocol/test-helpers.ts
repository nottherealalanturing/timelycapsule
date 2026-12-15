/** Shared by the new-format rollout tests. Test-only. */
import { randomUUID } from 'node:crypto';
import { createKeyset } from '../../../../../packages/crypto/src/v2/index.js';
import { eq, inArray } from 'drizzle-orm';
import type express from 'express';
import request from 'supertest';
import { db } from '../../db/client.js';
import { capsules, guestSessions, mediaItems, scheduledActions, users } from '../../db/schema/index.js';
import { signup } from '../auth/index.js';

export const PASSWORD = 'correct horse battery staple';
export const CURRENT = { 'TC-Protocol': '2' };
const meta = { platform: 'web' as const, ip: '127.0.0.1', userAgent: 'vitest', deviceName: null };

export const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
export const b64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

export function setFlags(v2: boolean, pause = false): void {
  process.env.TC_V2 = v2 ? 'on' : '';
  process.env.TC_PAUSE_CREATION = pause ? 'on' : '';
}

const userIds: string[] = [];
export const sessionIds: string[] = [];
export const capsuleIds: string[] = [];

export type Kind = 'none' | 'legacy' | 'v2';

export interface Account {
  id: string;
  email: string;
  auth: { Authorization: string };
}

export function trackUser(id: string): void {
  userIds.push(id);
}

/** Registers a real first keyset built by the client library. */
export async function registerKeys(app: express.Express, auth: Account['auth']) {
  const challenge = await request(app).post('/v1/keys/nonce').set(auth).set(CURRENT).send({ purpose: 'register' }).expect(201);
  const created = await createKeyset({ userId: challenge.body.userId, nonce: Buffer.from(challenge.body.nonce, 'base64url') });
  const upload = {
    envelope: b64url(created.upload.envelope),
    wrappedAuthKey: b64url(created.upload.wrappedAuthKey),
    state: b64url(created.upload.state),
    tag: b64url(created.upload.tag),
  };
  const body = { upload, signature: b64url(created.upload.signature) };
  const res = await request(app).post('/v1/keys').set(auth).set(CURRENT).send(body).expect(201);
  return { created, body, bundle: res.body.keyset };
}

/** Creates an account of the given version and leaves the switches as it found them. */
export async function makeAccount(app: express.Express, kind: Kind): Promise<Account> {
  const before = [process.env.TC_V2, process.env.TC_PAUSE_CREATION];
  const email = `v2-${randomUUID()}@example.test`;
  setFlags(kind !== 'legacy');
  const wraps = kind === 'legacy' ? { masterKeyWrap: b64(Buffer.from('old-master')), recoveryKeyWrap: b64(Buffer.from('old-recovery')) } : {};
  const session = await signup(db, { email, password: PASSWORD, displayName: 'Rollout', ...wraps }, meta, true);
  trackUser(session.user.id);
  const account = { id: session.user.id, email, auth: { Authorization: `Bearer ${session.tokens.accessToken}` } };
  if (kind === 'v2') await registerKeys(app, account.auth);
  [process.env.TC_V2, process.env.TC_PAUSE_CREATION] = before;
  return account;
}

export async function cleanup(): Promise<void> {
  const owned = userIds.length ? await db.select({ id: capsules.id }).from(capsules).where(inArray(capsules.ownerId, userIds)) : [];
  for (const id of [...capsuleIds, ...owned.map((c) => c.id)]) {
    await db.delete(scheduledActions).where(eq(scheduledActions.subjectId, id));
    await db.delete(mediaItems).where(eq(mediaItems.capsuleId, id));
    await db.delete(capsules).where(eq(capsules.id, id));
  }
  for (const id of sessionIds) await db.delete(guestSessions).where(eq(guestSessions.id, id));
  for (const id of userIds) {
    await db.delete(scheduledActions).where(eq(scheduledActions.subjectId, id));
    await db.delete(users).where(eq(users.id, id));
  }
}
