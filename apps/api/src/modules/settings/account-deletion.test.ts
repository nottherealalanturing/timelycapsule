import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { createApp } from '../../app.js';
import { db, pool } from '../../db/client.js';
import {
  capsuleRecipients,
  capsuleReplies,
  capsules,
  mediaItems,
  notifications,
  oauthAccounts,
  outboundMessages,
  scheduledActions,
  sessions,
  users,
} from '../../db/schema/index.js';
import type { Clock } from '../../lib/clock.js';
import { systemClock } from '../../lib/clock.js';
import { createSession, hashPassword } from '../auth/index.js';
import { getStorageAdapter } from '../media/index.js';
import { generateAccessToken, hashAccessToken } from '../recipients/index.js';
import { HANDLERS, runAction } from '../scheduler/index.js';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { TEST_GOOGLE_CLIENT_ID, verifyGoogleIdToken } from '../auth/index.js';
import { ACCOUNT_DELETION_GRACE_MS, cancelAccountDeletion, getDeletionPreview, issueDeletionNonce, purgeAccount, requestAccountDeletion } from './account-deletion.js';

const app = createApp(db);
const PASSWORD = 'correct-horse-battery-staple';
const CIPHERTEXT = Buffer.from('iv-and-ciphertext-bytes').toString('base64');
const userIds: string[] = [];
const capsuleIds: string[] = [];
const storage = getStorageAdapter();

const at = (ms: number): Clock => ({ now: () => new Date(ms) });
const afterGrace = (): Clock => at(Date.now() + ACCOUNT_DELETION_GRACE_MS + 60_000);

async function signup() {
  // Inserted directly, with a real session: sign-up itself is rate limited and is not what these tests are about.
  const email = `deletion-${randomUUID()}@example.com`;
  const [user] = await db
    .insert(users)
    .values({ email, displayName: 'Deleting User', status: 'active', passwordHash: await hashPassword(PASSWORD), emailVerifiedAt: new Date() })
    .returning();
  userIds.push(user!.id);
  const { tokens } = await createSession(db, user!.id, { platform: 'web' } as Parameters<typeof createSession>[2]);
  return { userId: user!.id, email, token: tokens.accessToken, refresh: tokens.refreshToken };
}

async function makeCapsule(ownerId: string, overrides: Partial<typeof capsules.$inferInsert> = {}) {
  const [capsule] = await db
    .insert(capsules)
    .values({ ownerId, type: 'personal', publicId: randomUUID().slice(0, 8).toUpperCase(), state: 'sealed', contentDocEnc: Buffer.from('ciphertext'), ...overrides })
    .returning();
  capsuleIds.push(capsule!.id);
  return capsule!;
}

async function addRecipient(capsuleId: string, status: 'added' | 'opened' = 'added') {
  const rawToken = generateAccessToken();
  const [recipient] = await db
    .insert(capsuleRecipients)
    .values({ capsuleId, email: `recipient-${randomUUID()}@example.com`, displayName: 'Recipient', accessTokenHash: hashAccessToken(rawToken), status })
    .returning();
  return { recipient: recipient!, rawToken };
}

async function addMedia(capsuleId: string, uploaderId: string, key: string) {
  await storage.putObject(key, Buffer.from('encrypted-bytes'), 'application/octet-stream');
  const [row] = await db
    .insert(mediaItems)
    .values({ capsuleId, uploaderId, kind: 'image', status: 'ready', storageKey: key, sizeBytes: 15, originalName: 'file', position: 0 } as typeof mediaItems.$inferInsert)
    .returning();
  return row!;
}

/** A person with every kind of capsule the policy distinguishes. */
async function buildAccount() {
  const owner = await signup();
  const id = owner.userId;
  const key = (n: string) => `deletion-test/${id}/${n}`;

  const sealedDue = await makeCapsule(id, { state: 'sealed', unlockAt: new Date(Date.now() - 60_000), title: 'sealed, due', ownerKeyWrap: Buffer.from('owner-wrap-1') });
  const sealedRecipient = await addRecipient(sealedDue.id);
  const sealedMedia = await addMedia(sealedDue.id, id, key('sealed'));
  const unlockJob = (await db.insert(scheduledActions).values({ kind: 'capsule_unlock', subjectId: sealedDue.id, runAt: new Date(Date.now() - 1000) }).returning())[0]!;

  const unlocked = await makeCapsule(id, { state: 'unlocked', unlockAt: new Date(Date.now() - 3600_000), title: 'already opened', ownerKeyWrap: Buffer.from('owner-wrap-2') });
  const unlockedRecipient = await addRecipient(unlocked.id, 'opened');
  await db.insert(capsuleReplies).values({ capsuleId: unlocked.id, recipientId: unlockedRecipient.recipient.id, author: 'recipient', bodyEnc: CIPHERTEXT });

  const draft = await makeCapsule(id, { state: 'draft', title: 'draft' });
  await addRecipient(draft.id);
  const draftMedia = await addMedia(draft.id, id, key('draft'));
  const draftJob = (await db.insert(scheduledActions).values({ kind: 'reminder', subjectId: draft.id, runAt: new Date(Date.now() + 86_400_000) }).returning())[0]!;

  const noRecipient = await makeCapsule(id, { state: 'sealed', title: 'sealed, nobody to receive it', ownerKeyWrap: Buffer.from('owner-wrap-3') });
  const trashed = await makeCapsule(id, { state: 'sealed', trashedAt: new Date(), title: 'in the trash' });
  await addRecipient(trashed.id);

  // A bystander whose data must never change.
  const other = await signup();
  const otherCapsule = await makeCapsule(other.userId, { state: 'sealed', title: 'someone else' });
  const otherRecipient = await addRecipient(otherCapsule.id);

  return { owner, sealedDue, sealedRecipient, sealedMedia, unlockJob, unlocked, unlockedRecipient, draft, draftMedia, draftJob, noRecipient, trashed, other, otherCapsule, otherRecipient };
}

afterAll(async () => {
  await db.execute(`DROP TRIGGER IF EXISTS tc_test_block_user_delete ON users` as never).catch(() => {});
  if (capsuleIds.length) await db.delete(capsules).where(inArray(capsules.id, capsuleIds));
  if (userIds.length) {
    await db.delete(scheduledActions).where(inArray(scheduledActions.subjectId, userIds));
    await db.delete(users).where(inArray(users.id, userIds));
  }
  await pool.end();
});


describe('account deletion lifecycle', () => {
  it('previews what is kept and what is deleted, with no decision to make', async () => {
    const a = await buildAccount();
    const preview = await getDeletionPreview(db, a.owner.userId);
    expect(preview.kept.map((k) => k.id).sort()).toEqual([a.sealedDue.id, a.unlocked.id, a.noRecipient.id].sort());
    expect(preview.deletedCount).toBe(2); // draft, trashed
    const res = await request(app).get('/v1/me/deletion-preview').set('Authorization', `Bearer ${a.owner.token}`);
    expect(res.status).toBe(200);
    expect(res.body.kept).toHaveLength(3);
  });

  it('needs the password, disables the account at once, and writes nothing destructive during the grace period', async () => {
    const a = await buildAccount();
    const wrong = await request(app).delete('/v1/me').set('Authorization', `Bearer ${a.owner.token}`).send({ password: 'nope' });
    expect(wrong.status).toBe(401);
    expect((await db.select().from(users).where(eq(users.id, a.owner.userId)))[0]?.status).toBe('active');

    const res = await request(app).delete('/v1/me').set('Authorization', `Bearer ${a.owner.token}`).send({ password: PASSWORD });
    expect(res.status).toBe(202);
    const scheduledFor = new Date(res.body.scheduledFor).getTime();
    expect(Math.abs(scheduledFor - (Date.now() + ACCOUNT_DELETION_GRACE_MS))).toBeLessThan(60_000);

    // Disabled: every session is gone, so the old token and refresh token are useless.
    expect(await db.select().from(sessions).where(eq(sessions.userId, a.owner.userId))).toHaveLength(0);
    expect((await request(app).get('/v1/me/storage').set('Authorization', `Bearer ${a.owner.token}`)).status).toBe(401);
    expect((await request(app).post('/v1/auth/refresh').send({ refreshToken: a.owner.refresh })).status).toBe(401);

    // Nothing was erased yet.
    expect((await db.select().from(capsules).where(eq(capsules.ownerId, a.owner.userId))).length).toBe(5);
    expect(await storage.headObject(`deletion-test/${a.owner.userId}/draft`)).not.toBeNull();
  });

  it('is idempotent: asking again returns the same date and queues one purge', async () => {
    const a = await buildAccount();
    const first = await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    const second = await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    expect(second.scheduledFor.getTime()).toBe(first.scheduledFor.getTime());
    const jobs = await db.select().from(scheduledActions).where(and(eq(scheduledActions.subjectId, a.owner.userId), eq(scheduledActions.kind, 'account_purge')));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.runAt.getTime()).toBe(first.scheduledFor.getTime());
  });

  it('signing in again cancels the deletion and changes nothing else', async () => {
    const a = await buildAccount();
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    const login = await request(app).post('/v1/auth/login').send({ email: a.owner.email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.user.status).toBe('active');
    expect(login.body.deletionCancelled).toBe(true); // the app can tell the person
    const again = await request(app).post('/v1/auth/login').send({ email: a.owner.email, password: PASSWORD });
    expect(again.body.deletionCancelled).toBeUndefined();
    const [user] = await db.select().from(users).where(eq(users.id, a.owner.userId));
    expect(user?.status).toBe('active');
    expect(user?.deletionRequestedAt).toBeNull();
    const [job] = await db.select().from(scheduledActions).where(and(eq(scheduledActions.subjectId, a.owner.userId), eq(scheduledActions.kind, 'account_purge')));
    expect(job?.state).toBe('cancelled');
    expect(await purgeAccount(db, a.owner.userId, afterGrace())).toBe('cancelled');
    expect((await db.select().from(capsules).where(eq(capsules.ownerId, a.owner.userId))).length).toBe(5);
  });

  it('does not purge before the grace period ends', async () => {
    const a = await buildAccount();
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    expect(await purgeAccount(db, a.owner.userId, systemClock)).toBe('not_due');
    expect((await db.select().from(users).where(eq(users.id, a.owner.userId))).length).toBe(1);
  });

  it('a failure part-way leaves everything as it was, and a retry then completes', async () => {
    const a = await buildAccount();
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);

    // Make the very last step (removing the user) fail after the earlier steps in the same transaction have run.
    await pool.query(`
      CREATE OR REPLACE FUNCTION tc_test_block_user_delete() RETURNS trigger AS $$
      BEGIN IF OLD.id = '${a.owner.userId}' THEN RAISE EXCEPTION 'blocked for test'; END IF; RETURN OLD; END; $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS tc_test_block_user_delete ON users;
      CREATE TRIGGER tc_test_block_user_delete BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION tc_test_block_user_delete();`);
    await expect(purgeAccount(db, a.owner.userId, afterGrace())).rejects.toThrow();

    const owned = await db.select().from(capsules).where(eq(capsules.ownerId, a.owner.userId));
    expect(owned).toHaveLength(5); // nothing detached, nothing removed
    expect(owned.every((c) => c.ownerDeletedAt === null)).toBe(true);
    expect((await db.select().from(users).where(eq(users.id, a.owner.userId)))[0]?.status).toBe('pending_deletion');
    expect((await db.select().from(scheduledActions).where(eq(scheduledActions.id, a.draftJob.id)))[0]?.state).toBe('pending');

    await pool.query('DROP TRIGGER tc_test_block_user_delete ON users');
    expect(await purgeAccount(db, a.owner.userId, afterGrace())).toBe('purged');
  });

  it('a file that cannot be deleted stops the purge before the database changes, and a retry completes', async () => {
    const a = await buildAccount();
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    const original = storage.deleteObject.bind(storage);
    let failures = 1;
    storage.deleteObject = async (key: string) => {
      if (failures-- > 0) throw new Error('storage unavailable');
      return original(key);
    };
    try {
      await expect(purgeAccount(db, a.owner.userId, afterGrace())).rejects.toThrow('storage unavailable');
      expect((await db.select().from(users).where(eq(users.id, a.owner.userId))).length).toBe(1);
      expect((await db.select().from(capsules).where(eq(capsules.ownerId, a.owner.userId))).length).toBe(5);
      expect(await purgeAccount(db, a.owner.userId, afterGrace())).toBe('purged');
    } finally {
      storage.deleteObject = original;
    }
  });

  it('after the grace period: kept capsules survive intact, the rest is gone, and a repeated run changes nothing', async () => {
    const a = await buildAccount();
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    const sealedBefore = (await db.select().from(capsules).where(eq(capsules.id, a.sealedDue.id)))[0]!;

    const purgeJob = (await db.select().from(scheduledActions).where(and(eq(scheduledActions.subjectId, a.owner.userId), eq(scheduledActions.kind, 'account_purge'))))[0]!;
    await runAction(db, afterGrace(), { actionId: purgeJob.id, subjectId: a.owner.userId }, HANDLERS.account_purge);
    expect((await db.select().from(scheduledActions).where(eq(scheduledActions.id, purgeJob.id)))[0]?.state).toBe('done');
    // Retried or redelivered: harmless.
    await runAction(db, afterGrace(), { actionId: purgeJob.id, subjectId: a.owner.userId }, HANDLERS.account_purge);

    // The person is gone.
    expect(await db.select().from(users).where(eq(users.id, a.owner.userId))).toHaveLength(0);
    expect((await request(app).post('/v1/auth/login').send({ email: a.owner.email, password: PASSWORD })).status).toBe(401);

    // Sealed capsule: detached, same ciphertext and unlock time, recipient and link untouched.
    const [sealedAfter] = await db.select().from(capsules).where(eq(capsules.id, a.sealedDue.id));
    expect(sealedAfter?.ownerId).toBeNull();
    expect(sealedAfter?.ownerDeletedAt).not.toBeNull();
    expect(sealedAfter?.state).toBe('sealed');
    expect(sealedAfter?.contentDocEnc?.equals(sealedBefore.contentDocEnc!)).toBe(true);
    expect(sealedAfter?.unlockAt?.getTime()).toBe(sealedBefore.unlockAt?.getTime());
    const [recipientAfter] = await db.select().from(capsuleRecipients).where(eq(capsuleRecipients.id, a.sealedRecipient.recipient.id));
    expect(recipientAfter?.accessTokenHash).toBe(a.sealedRecipient.recipient.accessTokenHash);
    expect(recipientAfter?.email).toBe(a.sealedRecipient.recipient.email);

    // Already-opened capsule and its reply survive.
    expect((await db.select().from(capsules).where(eq(capsules.id, a.unlocked.id)))[0]?.state).toBe('unlocked');
    expect(await db.select().from(capsuleReplies).where(eq(capsuleReplies.capsuleId, a.unlocked.id))).toHaveLength(1);

    // Media needed for delivery survives, in the database and in storage, with no uploader.
    const [mediaAfter] = await db.select().from(mediaItems).where(eq(mediaItems.id, a.sealedMedia.id));
    expect(mediaAfter?.uploaderId).toBeNull();
    expect(await storage.headObject(a.sealedMedia.storageKey!)).not.toBeNull();

    // A sealed capsule with no recipient is kept too: retention does not depend on who can be reached.
    expect((await db.select().from(capsules).where(eq(capsules.id, a.noRecipient.id)))[0]?.ownerId).toBeNull();

    // The owner's key wrap is gone from every kept capsule; the ciphertext is untouched.
    for (const c of [a.sealedDue, a.unlocked, a.noRecipient]) {
      const [row] = await db.select().from(capsules).where(eq(capsules.id, c.id));
      expect(row?.ownerKeyWrap).toBeNull();
      expect(row?.contentDocEnc?.equals(Buffer.from('ciphertext'))).toBe(true);
    }

    // Drafts and the trashed capsule are gone with their files and jobs.
    for (const gone of [a.draft, a.trashed]) {
      expect(await db.select().from(capsules).where(eq(capsules.id, gone.id))).toHaveLength(0);
    }
    expect(await db.select().from(mediaItems).where(eq(mediaItems.id, a.draftMedia.id))).toHaveLength(0);
    expect(await storage.headObject(a.draftMedia.storageKey!)).toBeNull();
    expect((await db.select().from(scheduledActions).where(eq(scheduledActions.id, a.draftJob.id)))[0]?.state).toBe('cancelled');

    // The scheduled unlock of a kept capsule is untouched and still runs, with no owner.
    expect((await db.select().from(scheduledActions).where(eq(scheduledActions.id, a.unlockJob.id)))[0]?.state).toBe('pending');
    await runAction(db, systemClock, { actionId: a.unlockJob.id, subjectId: a.sealedDue.id }, HANDLERS.capsule_unlock);
    expect((await db.select().from(capsules).where(eq(capsules.id, a.sealedDue.id)))[0]?.state).toBe('unlocked');

    // A bystander is untouched.
    expect((await db.select().from(capsules).where(eq(capsules.id, a.otherCapsule.id)))[0]?.ownerId).toBe(a.other.userId);
    expect(await db.select().from(capsuleRecipients).where(eq(capsuleRecipients.id, a.otherRecipient.recipient.id))).toHaveLength(1);
  });

  it('keeps existing recipient links working, keeps replies readable, and refuses new replies', async () => {
    const a = await buildAccount();
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    expect(await purgeAccount(db, a.owner.userId, afterGrace())).toBe('purged');

    const link = a.unlockedRecipient.rawToken;
    const reveal = await request(app).get(`/v1/r/${link}`);
    expect(reveal.status).toBe(200);
    expect(reveal.body.status).toBe('unlocked');
    expect(reveal.body.senderName).toBe('Someone');
    expect(reveal.body.repliesClosed).toBe(true);

    const listed = await request(app).get(`/v1/r/${link}/replies`);
    expect(listed.status).toBe(200);
    expect(listed.body.data).toHaveLength(1);

    const refused = await request(app).post(`/v1/r/${link}/replies`).send({ bodyEnc: CIPHERTEXT });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('replies_closed');
    expect(await db.select().from(capsuleReplies).where(eq(capsuleReplies.capsuleId, a.unlocked.id))).toHaveLength(1);
  });

  it('never refuses replies to a bystander capsule or to an unclaimed guest capsule that merely has no owner', async () => {
    const owner = await signup();
    const guestLike = await makeCapsule(owner.userId, { state: 'unlocked', unlockAt: new Date(Date.now() - 1000) });
    const { rawToken } = await addRecipient(guestLike.id, 'opened');
    await db.update(capsules).set({ ownerId: null }).where(eq(capsules.id, guestLike.id));
    const ok = await request(app).post(`/v1/r/${rawToken}/replies`).send({ bodyEnc: CIPHERTEXT });
    expect(ok.status).toBe(201);
  });

  it('a user who uploaded media can now be removed at all (the old reference blocked it)', async () => {
    const u = await signup();
    const c = await makeCapsule(u.userId, { state: 'sealed' });
    await addRecipient(c.id);
    await addMedia(c.id, u.userId, `deletion-test/${u.userId}/m`);
    await requestAccountDeletion(db, u.userId, { password: PASSWORD }, systemClock);
    expect(await purgeAccount(db, u.userId, afterGrace())).toBe('purged');
    expect((await db.select().from(capsules).where(inArray(capsules.id, [c.id])))[0]?.ownerDeletedAt).not.toBeNull();
  });
});

describe('owner key wrap on final deletion', () => {
  it('the database still refuses every other way of changing or removing a wrap', async () => {
    const u = await signup();
    const c = await makeCapsule(u.userId, { state: 'sealed', ownerKeyWrap: Buffer.from('wrap') });
    await expect(db.update(capsules).set({ ownerKeyWrap: null }).where(eq(capsules.id, c.id))).rejects.toThrow();
    await expect(db.update(capsules).set({ ownerKeyWrap: Buffer.from('other') }).where(eq(capsules.id, c.id))).rejects.toThrow();
    // Detaching the owner is not enough on its own, nor is naming the wrong owner.
    await expect(db.update(capsules).set({ ownerId: null, ownerKeyWrap: null, ownerDeletedAt: new Date() }).where(eq(capsules.id, c.id))).rejects.toThrow();
    // Even inside a transaction that names some other owner.
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(`select set_config('tc.owner_purge', $1, true)`, [randomUUID()]);
      await expect(
        client.query(`update capsules set owner_id = null, owner_key_wrap = null, owner_deleted_at = now() where id = $1`, [c.id]),
      ).rejects.toThrow();
    } finally {
      await client.query('rollback').catch(() => {});
      client.release();
    }
    expect((await db.select().from(capsules).where(eq(capsules.id, c.id)))[0]?.ownerKeyWrap?.toString()).toBe('wrap');
  });

  it('the wrap goes only inside the purge, and recipients still open the capsule afterwards', async () => {
    const a = await buildAccount();
    const link = a.sealedRecipient.rawToken;
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    expect(await purgeAccount(db, a.owner.userId, afterGrace())).toBe('purged');
    // The sealed capsule is due; its recipient opens it with the link alone.
    await runAction(db, systemClock, { actionId: a.unlockJob.id, subjectId: a.sealedDue.id }, HANDLERS.capsule_unlock);
    const res = await request(app).get(`/v1/r/${link}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('unlocked');
  });
});

describe('notices during the grace period', () => {
  const count = async (userId: string) => (await db.select().from(notifications).where(eq(notifications.userId, userId))).length;
  const sent = async (email: string) => (await db.select().from(outboundMessages).where(eq(outboundMessages.toRef, email))).length;

  it('no owner notice or email while deletion is pending; they return after cancelling', async () => {
    const owner = await signup();
    const c = await makeCapsule(owner.userId, { state: 'unlocked', unlockAt: new Date(Date.now() - 1000) });
    const one = await addRecipient(c.id);
    const two = await addRecipient(c.id);
    await requestAccountDeletion(db, owner.userId, { password: PASSWORD }, systemClock);

    // Opened and replied during the grace period: nothing is written or sent to the owner.
    expect((await request(app).get(`/v1/r/${one.rawToken}`)).status).toBe(200);
    expect((await request(app).post(`/v1/r/${one.rawToken}/replies`).send({ bodyEnc: CIPHERTEXT })).status).toBe(201);
    expect(await count(owner.userId)).toBe(0);
    expect(await sent(owner.email)).toBe(0);

    // Cancelling restores normal behaviour.
    await cancelAccountDeletion(db, owner.userId);
    expect((await request(app).get(`/v1/r/${two.rawToken}`)).status).toBe(200);
    expect((await request(app).post(`/v1/r/${two.rawToken}/replies`).send({ bodyEnc: CIPHERTEXT })).status).toBe(201);
    expect(await count(owner.userId)).toBe(2);
    expect(await sent(owner.email)).toBeGreaterThan(0);
  });

  it('a deleted owner is never written to, and nothing is queued for a pending address', async () => {
    const { writeNotification } = await import('../notifications/index.js');
    const u = await signup();
    await requestAccountDeletion(db, u.userId, { password: PASSWORD }, systemClock);
    await writeNotification(db, { userId: u.userId, category: 'social', title: 'x' });
    expect(await count(u.userId)).toBe(0);
    expect(await sent(u.email)).toBe(0);
  });
});

describe('Google-only accounts', () => {
  let sign!: (payload: Record<string, unknown>) => Promise<string>;
  let ready = false;
  let verify: (token: string) => ReturnType<typeof verifyGoogleIdToken>;

  async function googleUser() {
    const email = `g-${randomUUID()}@example.com`;
    const [user] = await db.insert(users).values({ email, displayName: 'G', status: 'active', emailVerifiedAt: new Date() }).returning();
    userIds.push(user!.id);
    const sub = `sub-${randomUUID()}`;
    await db.insert(oauthAccounts).values({ userId: user!.id, provider: 'google', providerUserId: sub });
    return { userId: user!.id, email, sub };
  }

  const setup = async () => {
    if (ready) return;
    ready = true;
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'k';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });
    sign = (payload) =>
      new SignJWT(payload)
        .setProtectedHeader({ alg: 'RS256', kid: 'k' })
        .setIssuer('https://accounts.google.com')
        .setAudience(process.env.GOOGLE_OAUTH_WEB_CLIENT_ID ?? TEST_GOOGLE_CLIENT_ID)
        .setIssuedAt((payload.iat as number | undefined) ?? Math.floor(Date.now() / 1000))
        .setExpirationTime('1h')
        .sign(privateKey);
    verify = (token) => verifyGoogleIdToken(token, jwks);
  };

  it('accepts a fresh token bound to the nonce, once, and rejects every weaker one', async () => {
    await setup();
    const g = await googleUser();
    const other = await googleUser();
    const claims = (u: { sub: string; email: string }, nonce: string, extra: Record<string, unknown> = {}) => ({ sub: u.sub, email: u.email, email_verified: true, name: 'G', nonce, ...extra });

    // No nonce issued yet.
    await expect(requestAccountDeletion(db, g.userId, { googleIdToken: await sign(claims(g, 'x')) }, systemClock, verify)).rejects.toThrow();
    const nonce = await issueDeletionNonce(db, g.userId);
    // Wrong nonce, someone else's Google identity, an old token, an unverified email: all refused.
    await expect(requestAccountDeletion(db, g.userId, { googleIdToken: await sign(claims(g, 'wrong')) }, systemClock, verify)).rejects.toThrow();
    await expect(requestAccountDeletion(db, g.userId, { googleIdToken: await sign(claims(other, nonce)) }, systemClock, verify)).rejects.toThrow();
    await expect(requestAccountDeletion(db, g.userId, { googleIdToken: await sign({ ...claims(g, nonce), iat: Math.floor(Date.now() / 1000) - 3600 }) }, systemClock, verify)).rejects.toThrow();
    await expect(requestAccountDeletion(db, g.userId, { googleIdToken: await sign(claims(g, nonce, { email_verified: false })) }, systemClock, verify)).rejects.toThrow();
    expect((await db.select().from(users).where(eq(users.id, g.userId)))[0]?.status).toBe('active');

    const token = await sign(claims(g, nonce));
    const ok = await requestAccountDeletion(db, g.userId, { googleIdToken: token }, systemClock, verify);
    expect(ok.scheduledFor.getTime()).toBeGreaterThan(Date.now());
    expect((await db.select().from(users).where(eq(users.id, g.userId)))[0]?.status).toBe('pending_deletion');
    // The nonce is spent: the same token cannot be replayed to start a second deletion after cancelling.
    await cancelAccountDeletion(db, g.userId);
    await expect(requestAccountDeletion(db, g.userId, { googleIdToken: token }, systemClock, verify)).rejects.toThrow();
  });

  it('signing in with Google during the grace period cancels the deletion', async () => {
    await setup();
    const g = await googleUser();
    const nonce = await issueDeletionNonce(db, g.userId);
    await requestAccountDeletion(db, g.userId, { googleIdToken: await sign({ sub: g.sub, email: g.email, email_verified: true, name: 'G', nonce }) }, systemClock, verify);
    const { googleOAuth } = await import('../auth/index.js');
    const meta = { platform: 'web' as const, ip: '127.0.0.1', userAgent: 'vitest', deviceName: null };
    const res = await googleOAuth(db, await sign({ sub: g.sub, email: g.email, email_verified: true, name: 'G' }), meta, verify);
    expect(res.user.status).toBe('active');
    expect((await db.select().from(users).where(eq(users.id, g.userId)))[0]?.deletionRequestedAt).toBeNull();
  });
});

describe('repeated requests', () => {
  it('cancelling twice and cancelling something never requested are harmless', async () => {
    const u = await signup();
    await cancelAccountDeletion(db, u.userId);
    await requestAccountDeletion(db, u.userId, { password: PASSWORD }, systemClock);
    await cancelAccountDeletion(db, u.userId);
    await cancelAccountDeletion(db, u.userId);
    expect((await db.select().from(users).where(eq(users.id, u.userId)))[0]?.status).toBe('active');
    // And a fresh request after cancelling starts a new, separate countdown.
    await requestAccountDeletion(db, u.userId, { password: PASSWORD }, at(Date.now() + 1000));
    const jobs = await db.select().from(scheduledActions).where(and(eq(scheduledActions.subjectId, u.userId), eq(scheduledActions.kind, 'account_purge')));
    expect(jobs.map((j) => j.state).sort()).toEqual(['cancelled', 'pending']);
  });
});

describe('the record of mail sent to a purged account', () => {
  it('is deleted with the account, and mail to other people is kept', async () => {
    const a = await buildAccount();
    const other = `bystander-${randomUUID()}@example.com`;
    await db.insert(outboundMessages).values([
      { channel: 'email', toRef: a.owner.email, template: 'opened-notice' },
      { channel: 'email', toRef: other, template: 'capsule-unlocked' },
    ]);
    await requestAccountDeletion(db, a.owner.userId, { password: PASSWORD }, systemClock);
    expect(await purgeAccount(db, a.owner.userId, afterGrace())).toBe('purged');
    expect(await db.select().from(outboundMessages).where(eq(outboundMessages.toRef, a.owner.email))).toHaveLength(0);
    expect(await db.select().from(outboundMessages).where(eq(outboundMessages.toRef, other))).toHaveLength(1);
    await db.delete(outboundMessages).where(eq(outboundMessages.toRef, other));
  });
});
