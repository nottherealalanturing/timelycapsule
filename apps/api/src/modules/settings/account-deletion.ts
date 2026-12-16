import type { DeletionPreviewResponse } from '@tc/contracts';
import { randomBytes } from 'node:crypto';
import { and, eq, gt, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import { audit } from '../../db/audit.js';
import type { Database } from '../../db/client.js';
import {
  capsuleRecipients,
  capsules,
  keyNonces,
  mediaItems,
  oauthAccounts,
  notifications,
  pushTokens,
  scheduledActions,
  sessions,
  users,
} from '../../db/schema/index.js';
import { ApiError } from '../../lib/errors.js';
import type { Clock } from '../../lib/clock.js';
import { verifyGoogleIdToken, verifyPassword, type GoogleIdTokenPayload } from '../auth/index.js';
import { deleteOutboundMessagesTo } from '../email/index.js';
import { getStorageAdapter } from '../media/index.js';

/** How long a deleted account waits, disabled, before it is erased. Signing in again within it cancels the deletion. */
export const ACCOUNT_DELETION_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

type CapsuleRow = typeof capsules.$inferSelect;

/** States whose capsule is a promise to someone else and so outlives its owner. */
const KEPT_STATES: CapsuleRow['state'][] = ['sealing', 'sealed', 'unlocked'];

export interface DeletionPlan {
  /** Detached from the owner and still delivered. */
  kept: { capsule: CapsuleRow; recipientCount: number }[];
  /** Deleted with the account, files included. */
  removed: CapsuleRow[];
}

/**
 * The single place that decides what survives. A capsule is kept when it is sealed, being sealed or already opened,
 * and is not in the trash (the owner had already thrown it away). Whether anyone can still be reached does not matter.
 */
export async function planDeletion(db: Database, userId: string): Promise<DeletionPlan> {
  const owned = await db.select().from(capsules).where(eq(capsules.ownerId, userId));
  const plan: DeletionPlan = { kept: [], removed: [] };
  for (const capsule of owned) {
    if (!KEPT_STATES.includes(capsule.state) || capsule.trashedAt) {
      plan.removed.push(capsule);
      continue;
    }
    const recipients = await db
      .select({ id: capsuleRecipients.id })
      .from(capsuleRecipients)
      .where(and(eq(capsuleRecipients.capsuleId, capsule.id), ne(capsuleRecipients.status, 'blocked_suppressed')));
    plan.kept.push({ capsule, recipientCount: recipients.length });
  }
  return plan;
}

export async function getDeletionPreview(db: Database, userId: string): Promise<DeletionPreviewResponse> {
  const plan = await planDeletion(db, userId);
  return {
    kept: plan.kept.map(({ capsule, recipientCount }) => ({
      id: capsule.id,
      title: capsule.title,
      type: capsule.type,
      cover: capsule.cover as DeletionPreviewResponse['kept'][number]['cover'],
      recipientCount,
    })),
    deletedCount: plan.removed.length,
  };
}

const PURGE_KEY = (userId: string, requestedAt: Date): string => `account_purge:${userId}:${requestedAt.getTime()}`;

/**
 * Starts the grace period. The person is signed out everywhere and cannot sign in as a normal user until it ends,
 * except that signing in again cancels it. Nothing is erased here. Asking twice returns the same date.
 */
export type DeletionReauth = { password: string } | { googleIdToken: string };

const NONCE_PURPOSE = 'delete_account';
const NONCE_TTL_MS = 10 * 60 * 1000;
const FRESH_GOOGLE_SECONDS = 5 * 60;

/** One live nonce per account; asking again retires the last. The Google token must be minted with it. */
export async function issueDeletionNonce(db: Database, userId: string): Promise<string> {
  const nonce = randomBytes(32);
  await db.delete(keyNonces).where(and(eq(keyNonces.userId, userId), eq(keyNonces.purpose, NONCE_PURPOSE)));
  await db.insert(keyNonces).values({ userId, purpose: NONCE_PURPOSE, nonce, expiresAt: new Date(Date.now() + NONCE_TTL_MS) });
  return nonce.toString('base64url');
}

/** Proves it is the account holder at the keyboard now. Returns the nonce row to spend, for the Google path. */
async function reauthenticate(
  db: Database,
  user: typeof users.$inferSelect,
  reauth: DeletionReauth,
  verify: (token: string) => Promise<GoogleIdTokenPayload>,
): Promise<string | null> {
  if ('password' in reauth) {
    if (!user.passwordHash || !(await verifyPassword(user.passwordHash, reauth.password))) throw ApiError.invalidCredentials();
    return null;
  }
  const payload = await verify(reauth.googleIdToken).catch(() => null);
  const [linked] = payload
    ? await db
        .select()
        .from(oauthAccounts)
        .where(and(eq(oauthAccounts.provider, 'google'), eq(oauthAccounts.providerUserId, payload.sub)))
        .limit(1)
    : [];
  const [nonce] = await db
    .select()
    .from(keyNonces)
    .where(and(eq(keyNonces.userId, user.id), eq(keyNonces.purpose, NONCE_PURPOSE), isNull(keyNonces.usedAt), gt(keyNonces.expiresAt, new Date())))
    .limit(1);
  const age = payload?.issuedAt ? Date.now() / 1000 - payload.issuedAt : Number.POSITIVE_INFINITY;
  if (!payload || !payload.emailVerified || linked?.userId !== user.id || !nonce || payload.nonce !== nonce.nonce.toString('base64url') || age > FRESH_GOOGLE_SECONDS) {
    throw ApiError.invalidCredentials();
  }
  return nonce.id;
}

export async function requestAccountDeletion(
  db: Database,
  userId: string,
  reauth: DeletionReauth,
  clock: Clock,
  verify: (token: string) => Promise<GoogleIdTokenPayload> = verifyGoogleIdToken,
): Promise<{ scheduledFor: Date }> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw ApiError.invalidCredentials();
  const nonceId = await reauthenticate(db, user, reauth, verify);
  if (user.status === 'pending_deletion' && user.deletionRequestedAt) {
    return { scheduledFor: new Date(user.deletionRequestedAt.getTime() + ACCOUNT_DELETION_GRACE_MS) };
  }
  if (user.status !== 'active' && user.status !== 'unverified') throw ApiError.forbidden('Account is not active');

  const requestedAt = clock.now();
  const scheduledFor = new Date(requestedAt.getTime() + ACCOUNT_DELETION_GRACE_MS);
  await db.transaction(async (tx) => {
    const scoped = tx as unknown as Database;
    if (nonceId) {
      const spent = await scoped.update(keyNonces).set({ usedAt: requestedAt }).where(and(eq(keyNonces.id, nonceId), isNull(keyNonces.usedAt))).returning({ id: keyNonces.id });
      if (!spent.length) throw ApiError.invalidCredentials();
    }
    await scoped.update(users).set({ status: 'pending_deletion', deletionRequestedAt: requestedAt }).where(eq(users.id, userId));
    await scoped.delete(sessions).where(eq(sessions.userId, userId));
    await scoped.delete(pushTokens).where(eq(pushTokens.userId, userId));
    await scoped
      .insert(scheduledActions)
      .values({ kind: 'account_purge', subjectId: userId, runAt: scheduledFor, idempotencyKey: PURGE_KEY(userId, requestedAt) })
      .onConflictDoNothing();
    await audit(scoped, { actorType: 'user', actorId: userId, action: 'account.deletion_requested', subjectType: 'user', subjectId: userId });
  });
  return { scheduledFor };
}

/** Called the moment a pending-deletion account signs in again. Everything is exactly as it was. */
export async function cancelAccountDeletion(db: Database, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const scoped = tx as unknown as Database;
    await scoped
      .update(scheduledActions)
      .set({ state: 'cancelled' })
      .where(
        and(
          eq(scheduledActions.subjectId, userId),
          eq(scheduledActions.kind, 'account_purge'),
          inArray(scheduledActions.state, ['pending', 'enqueued']),
        ),
      );
    await scoped.update(users).set({ status: 'active', deletionRequestedAt: null }).where(and(eq(users.id, userId), eq(users.status, 'pending_deletion')));
    await audit(scoped, { actorType: 'user', actorId: userId, action: 'account.deletion_cancelled', subjectType: 'user', subjectId: userId });
  });
}

export type PurgeOutcome = 'purged' | 'already_gone' | 'cancelled' | 'not_due';

async function deleteStoredFiles(rows: (typeof mediaItems.$inferSelect)[]): Promise<void> {
  const adapter = getStorageAdapter();
  for (const row of rows) {
    if (row.status === 'uploading') {
      const uploadId = (row.encMeta as { uploadId?: string } | null)?.uploadId;
      if (row.storageKey && uploadId) await adapter.abortMultipartUpload(row.storageKey, uploadId);
      continue;
    }
    for (const key of [row.storageKey, row.thumbKey, row.previewKey, row.hlsKey]) {
      if (key) await adapter.deleteObject(key);
    }
  }
}

/**
 * Erases the account once its grace period is over. Safe to run any number of times and to retry after any failure.
 *
 * Order matters and is the whole safety argument:
 *  1. Files of the capsules that are going away are deleted first. If that fails nothing else has changed and the job
 *     retries; deleting an object twice is harmless.
 *  2. One transaction then detaches the kept capsules (owner cleared, `owner_deleted_at` set), removes the rest,
 *     cancels jobs that can no longer do anything, and finally removes the user row. A failure rolls all of it back.
 *
 * The user row is only removed after the kept capsules no longer point at it, so the cascade from users to capsules can
 * never touch them. Recipient links, ciphertext, recipient records, replies, media and the unlock and delivery jobs of
 * kept capsules are not modified except for the owner fields.
 */
export async function purgeAccount(db: Database, userId: string, clock: Clock): Promise<PurgeOutcome> {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return 'already_gone';
  if (user.status !== 'pending_deletion' || !user.deletionRequestedAt) return 'cancelled';
  if (clock.now().getTime() < user.deletionRequestedAt.getTime() + ACCOUNT_DELETION_GRACE_MS) return 'not_due';

  const plan = await planDeletion(db, userId);
  const removedIds = plan.removed.map((c) => c.id);
  const keptIds = plan.kept.map((k) => k.capsule.id);

  if (removedIds.length) {
    const media = await db.select().from(mediaItems).where(inArray(mediaItems.capsuleId, removedIds));
    await deleteStoredFiles(media);
  }
  if (user.avatarKey) await getStorageAdapter().deleteObject(user.avatarKey);

  return db.transaction(async (tx): Promise<PurgeOutcome> => {
    const scoped = tx as unknown as Database;
    // Lock the account and re-check: a sign-in that cancelled the deletion a moment ago must win.
    const [locked] = await scoped.select().from(users).where(eq(users.id, userId)).for('update').limit(1);
    if (!locked) return 'already_gone';
    if (locked.status !== 'pending_deletion') return 'cancelled';

    if (keptIds.length) {
      // Names the owner for the key-wrap guard (migration 0018); local to this transaction.
      await scoped.execute(sql`select set_config('tc.owner_purge', ${userId}, true)`);
      await scoped
        .update(capsules)
        .set({ ownerId: null, ownerKeyWrap: null, ownerDeletedAt: clock.now(), deletionDecision: null })
        .where(and(inArray(capsules.id, keptIds), eq(capsules.ownerId, userId)));
    }

    if (removedIds.length) {
      const recipients = await scoped
        .select({ id: capsuleRecipients.id })
        .from(capsuleRecipients)
        .where(inArray(capsuleRecipients.capsuleId, removedIds));
      const recipientIds = recipients.map((r) => r.id);
      // Notifications point at recipients without a delete rule, so they go first.
      if (recipientIds.length) await scoped.delete(notifications).where(inArray(notifications.recipientId, recipientIds));
      await scoped
        .update(scheduledActions)
        .set({ state: 'cancelled' })
        .where(and(inArray(scheduledActions.subjectId, [...removedIds, ...recipientIds]), inArray(scheduledActions.state, ['pending', 'enqueued'])));
      await scoped.delete(capsules).where(and(inArray(capsules.id, removedIds), eq(capsules.ownerId, userId)));
    }

    // Anything still queued for the person themselves has no one to act for.
    await scoped
      .update(scheduledActions)
      .set({ state: 'cancelled' })
      .where(
        and(
          eq(scheduledActions.subjectId, userId),
          notInArray(scheduledActions.kind, ['account_purge']),
          inArray(scheduledActions.state, ['pending', 'enqueued']),
        ),
      );

    // The record of mail sent to them holds their address and has no link to the account but that.
    await deleteOutboundMessagesTo(scoped, locked.email);
    await scoped.delete(users).where(eq(users.id, userId));
    await audit(scoped, {
      actorType: 'system',
      action: 'account.purged',
      subjectType: 'user',
      subjectId: userId,
      metadata: { keptCapsules: keptIds.length, removedCapsules: removedIds.length },
    });
    return 'purged';
  });
}
