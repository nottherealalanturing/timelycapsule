import type { Capsule, CapsuleActivityResponse, ExtendCapsuleRequest } from '@tc/contracts';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { audit } from '../../db/audit.js';
import { ApiError } from '../../lib/errors.js';
import { auditEvents, capsuleRecipients, capsuleReplies, capsules, entitlements, mediaItems, scheduledActions } from '../../db/schema/index.js';
import { assertNamesStoredContent, assertNewFormat, isNewFormatAccount, staleWrite } from '../protocol/index.js';
import { assertWithinActiveCapsuleLimit } from './entitlements.js';
import { validateSeals } from './seals.js';
import { getPlanLimits } from './entitlements.js';
import { buildSealedEntitlementSnapshot, getMediaRetention } from './sealed-entitlement.js';
import {
  assertCanExtend,
  assertCanPurge,
  assertCanRestore,
  assertCanSeal,
  assertCanTrash,
  assertCanWithdraw,
  assertExtendWithinBounds,
  assertUnlockAtWithinBounds,
  MAX_UNLOCK_HORIZON_MS,
} from './state-machine.js';
import { toCapsule } from './mappers.js';
import { findOwnedCapsuleOrThrow } from './service.js';

const PURGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const REMINDER_T7D_MS = 7 * 24 * 60 * 60 * 1000;
const REMINDER_T1D_MS = 24 * 60 * 60 * 1000;

/**
 * M4 — how far ahead of a media release the owner is warned. Two warnings,
 * named here rather than inlined at the call site for the same reason the
 * reminder offsets above are: they are policy, and policy that is buried in
 * an expression is policy nobody can find to change.
 */
const RELEASE_WARNING_T30D_MS = 30 * 24 * 60 * 60 * 1000;
const RELEASE_WARNING_T7D_MS = 7 * 24 * 60 * 60 * 1000;

type CapsuleRow = typeof capsules.$inferSelect;
type RecipientRow = typeof capsuleRecipients.$inferSelect;

function isReminderOptedIn(recipient: RecipientRow): boolean {
  const optIn = recipient.reminderOptIn as { enabled?: boolean } | null;
  return !optIn || optIn.enabled !== false;
}

/**
 * Pre-unlock reminders (03-ARCHITECTURE.md §11 matrix: "T-7d/T-1d recipient
 * opt-in; sender always T-1d"). Called at seal time and again on extend
 * (after the caller has cancelled any previously-scheduled reminders for
 * this capsule — see `cancelPendingReminders`). Recipient reminders only
 * make sense once the recipient actually has a link to be reminded about —
 * scheduled regardless of `announceOnSeal` here since opting in only
 * becomes possible once the recipient has seen their countdown page
 * (T-15), which itself requires the announce email to have gone out.
 */
async function scheduleReminders(db: Database, capsuleId: string, unlockAt: Date, now: Date): Promise<void> {
  const t7d = new Date(unlockAt.getTime() - REMINDER_T7D_MS);
  const t1d = new Date(unlockAt.getTime() - REMINDER_T1D_MS);

  if (t1d.getTime() > now.getTime()) {
    await db.insert(scheduledActions).values({
      kind: 'reminder',
      // subjectId=capsuleId (not ownerId) — the reminder handler needs to know WHICH
      // capsule this reminder is about, not just which user; it derives ownerId from
      // the capsule row, and disambiguates "owner reminder" vs "recipient reminder" by
      // which table the id resolves against (capsules vs capsule_recipients — disjoint
      // UUID spaces, so no ambiguity).
      subjectId: capsuleId,
      runAt: t1d,
      // Unlock time is baked into the key (rather than a fixed `owner:t1d` suffix) so that
      // rescheduling after an extend — a new unlockAt, hence a new reminder time — doesn't
      // collide with the still-unique-indexed key of the row `cancelPendingReminders` just cancelled.
      idempotencyKey: `reminder:${capsuleId}:owner:t1d:${unlockAt.getTime()}`,
    });
  }

  const recipients = await db
    .select()
    .from(capsuleRecipients)
    .where(and(eq(capsuleRecipients.capsuleId, capsuleId), ne(capsuleRecipients.status, 'blocked_suppressed')));

  for (const recipient of recipients) {
    if (!isReminderOptedIn(recipient)) continue;
    if (t7d.getTime() > now.getTime()) {
      await db.insert(scheduledActions).values({
        kind: 'reminder',
        subjectId: recipient.id,
        runAt: t7d,
        idempotencyKey: `reminder:${recipient.id}:t7d:${unlockAt.getTime()}`,
      });
    }
    if (t1d.getTime() > now.getTime()) {
      await db.insert(scheduledActions).values({
        kind: 'reminder',
        subjectId: recipient.id,
        runAt: t1d,
        idempotencyKey: `reminder:${recipient.id}:t1d:${unlockAt.getTime()}`,
      });
    }
  }
}

/**
 * M4 — schedules the automatic release of this capsule's media, plus the
 * two warnings that must precede it.
 *
 * No-ops entirely when `retentionUntil` is null, which covers both a
 * `forever` promise and a capsule holding no media: neither has a release
 * to schedule, and writing rows for them would create retention state that
 * can only ever fire against nothing.
 *
 * `runAt` is included in each idempotency key so a later reschedule (a
 * retention change, an extend that moves the whole timeline) can cancel and
 * re-insert without colliding with the unique index on the row it just
 * cancelled — the same reasoning `scheduleReminders` uses for `unlockAt`.
 * A warning whose moment has already passed is simply not scheduled, rather
 * than firing immediately and telling someone their media goes in −3 days.
 */
export async function scheduleMediaRelease(db: Database, capsuleId: string, retentionUntil: Date | null, now: Date): Promise<void> {
  if (!retentionUntil) return;
  const at = retentionUntil.getTime();

  for (const [kind, runAt] of [
    ['media_release_warning', new Date(at - RELEASE_WARNING_T30D_MS)],
    ['media_release_warning', new Date(at - RELEASE_WARNING_T7D_MS)],
    ['media_release', retentionUntil],
  ] as const) {
    if (runAt.getTime() <= now.getTime()) continue;
    await db
      .insert(scheduledActions)
      .values({
        kind,
        subjectId: capsuleId,
        runAt,
        idempotencyKey: `${kind}:${capsuleId}:${runAt.getTime()}`,
      })
      .onConflictDoNothing({ target: scheduledActions.idempotencyKey });
  }
}

/**
 * Cancels any pending release/warning rows for a capsule. Called when the
 * owner releases early (the schedule is moot — the bytes are already gone)
 * and when a capsule is withdrawn (it is bound for `purgeCapsuleNow`, which
 * removes objects *and* rows; a release in between would half-erase a
 * record on its way to being erased completely).
 */
async function cancelPendingMediaRelease(db: Database, capsuleId: string): Promise<void> {
  await db
    .update(scheduledActions)
    .set({ state: 'cancelled' })
    .where(
      and(
        inArray(scheduledActions.kind, ['media_release', 'media_release_warning']),
        eq(scheduledActions.subjectId, capsuleId),
        eq(scheduledActions.state, 'pending'),
      ),
    );
}

export { cancelPendingMediaRelease };

/** Extend moves unlockAt, so any reminders scheduled against the old date are wrong — cancel before rescheduling. */
async function cancelPendingReminders(db: Database, capsuleId: string): Promise<void> {
  const recipients = await db.select({ id: capsuleRecipients.id }).from(capsuleRecipients).where(eq(capsuleRecipients.capsuleId, capsuleId));
  const subjectIds = [capsuleId, ...recipients.map((r) => r.id)];
  if (subjectIds.length === 0) return;
  await db
    .update(scheduledActions)
    .set({ state: 'cancelled' })
    .where(and(eq(scheduledActions.kind, 'reminder'), inArray(scheduledActions.subjectId, subjectIds), eq(scheduledActions.state, 'pending')));
}

async function hasOpenedRecipient(db: Database, capsuleId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: capsuleRecipients.id })
    .from(capsuleRecipients)
    .where(and(eq(capsuleRecipients.capsuleId, capsuleId), eq(capsuleRecipients.status, 'opened')))
    .limit(1);
  return Boolean(row);
}

async function hasThirdPartyRecipients(db: Database, capsuleId: string, type: CapsuleRow['type']): Promise<boolean> {
  if (type === 'self') return false;
  const [row] = await db
    .select({ id: capsuleRecipients.id })
    .from(capsuleRecipients)
    .where(eq(capsuleRecipients.capsuleId, capsuleId))
    .limit(1);
  return Boolean(row);
}

export async function sealCapsule(db: Database, ownerId: string, capsuleId: string, baseContentSha256?: string): Promise<Capsule> {
  const row = await findOwnedCapsuleOrThrow(db, ownerId, capsuleId);
  assertCanSeal(row);

  // A new-format capsule is sealed only with its letter and key in that format, and only the
  // letter the sealing device named: otherwise another device's draft could be sealed instead.
  const newFormat = await isNewFormatAccount(db, ownerId);
  if (newFormat) {
    assertNewFormat(row.contentDocEnc, 'content');
    assertNewFormat(row.ownerKeyWrap, 'ownerWrap');
    assertNamesStoredContent(baseContentSha256, row.contentDocEnc);
  }

  if (!row.unlockAt) {
    throw ApiError.validationFailed({ unlockAt: 'unlockAt must be set before sealing' });
  }
  assertUnlockAtWithinBounds(row.unlockAt);

  const limits = await getPlanLimits(db, ownerId);
  validateSeals(row.seals as Parameters<typeof validateSeals>[0], row.type, limits);

  // Media pipeline lands in T-10 — no capsule can have media rows yet, but
  // this check is written forward-compatibly: any non-'ready' media blocks sealing.
  const media = await db.select({ status: mediaItems.status }).from(mediaItems).where(eq(mediaItems.capsuleId, capsuleId));
  if (media.some((m) => m.status !== 'ready')) {
    throw ApiError.uploadIncomplete();
  }

  await assertWithinActiveCapsuleLimit(db, ownerId);

  const now = new Date();

  // --- M4: the promise this capsule is being sealed with -----------------
  //
  // Captured here, once, and never revisited. From this instant the
  // capsule's storage behaviour is a property of the capsule, not of
  // whatever the owner's subscription happens to say next year.
  const [planRow] = await db.select({ plan: entitlements.plan }).from(entitlements).where(eq(entitlements.userId, ownerId)).limit(1);
  const hasMedia = media.length > 0;
  const retentionUntil =
    hasMedia && limits.mediaRetentionAfterUnlockMs !== null
      ? new Date(row.unlockAt.getTime() + limits.mediaRetentionAfterUnlockMs)
      : null;

  // The invariant, enforced server-side rather than trusted to the
  // composer: media may never be released before the capsule it belongs to
  // has even opened.
  if (retentionUntil && retentionUntil.getTime() < row.unlockAt.getTime()) {
    throw ApiError.validationFailed({ retentionUntil: 'Media retention cannot end before the capsule opens' });
  }

  const snapshot = buildSealedEntitlementSnapshot({
    plan: planRow?.plan ?? 'free',
    limits,
    sealedAt: now,
    retentionUntil,
    hasMedia,
    maxHorizonMs: MAX_UNLOCK_HORIZON_MS,
  });

  const [sealed] = (await db
    .update(capsules)
    .set({
      state: 'sealed',
      sealedAt: now,
      updatedAt: now,
      sealedEntitlementSnapshot: snapshot,
      // Denormalised alongside the snapshot in the same statement so the
      // index can never disagree with the promise it indexes.
      mediaRetentionUntil: retentionUntil,
    })
    .where(
      and(
        eq(capsules.id, capsuleId),
        eq(capsules.state, 'draft'),
        newFormat ? eq(capsules.contentDocEnc, row.contentDocEnc!) : undefined,
      ),
    )
    .returning()) as [CapsuleRow | undefined];
  if (!sealed) throw staleWrite();

  await db.insert(scheduledActions).values({
    kind: 'capsule_unlock',
    subjectId: capsuleId,
    runAt: row.unlockAt,
    idempotencyKey: `capsule_unlock:${capsuleId}`,
  });

  await scheduleMediaRelease(db, capsuleId, retentionUntil, now);

  // Announce email is NOT scheduled server-side (T-14 correction to T-13 — see PROGRESS.md
  // decisions log): the "something is waiting" email needs the recipient's magic link, whose
  // #k= fragment is the raw capsule key — something the server is never allowed to hold. The
  // owner's browser (which has that key in memory right up to this seal call) is responsible
  // for constructing each recipient's link and POSTing it to `POST .../recipients/:id/announce`
  // immediately after a successful seal.
  await scheduleReminders(db, capsuleId, row.unlockAt, now);

  await audit(db, { actorType: 'user', actorId: ownerId, action: 'capsule.sealed', subjectType: 'capsule', subjectId: capsuleId });
  return toCapsule(sealed);
}

export async function withdrawCapsule(db: Database, ownerId: string, capsuleId: string): Promise<Capsule> {
  const row = await findOwnedCapsuleOrThrow(db, ownerId, capsuleId);
  const opened = await hasOpenedRecipient(db, capsuleId);
  assertCanWithdraw(row, opened);

  const now = new Date();
  const [updated] = (await db
    .update(capsules)
    .set({ state: 'withdrawn', withdrawnAt: now, purgeAfter: new Date(now.getTime() + PURGE_RETENTION_MS), updatedAt: now })
    .where(eq(capsules.id, capsuleId))
    .returning()) as [CapsuleRow];

  await db
    .update(scheduledActions)
    .set({ state: 'cancelled' })
    .where(and(eq(scheduledActions.subjectId, capsuleId), eq(scheduledActions.kind, 'capsule_unlock'), eq(scheduledActions.state, 'pending')));

  await db.insert(scheduledActions).values({
    kind: 'trash_purge',
    subjectId: capsuleId,
    runAt: updated.purgeAfter!,
    idempotencyKey: `trash_purge:${capsuleId}:${now.getTime()}`,
  });

  await cancelPendingReminders(db, capsuleId);
  // Bound for `purgeCapsuleNow`, which removes the objects *and* the rows.
  // Releasing in the meantime would half-erase a record already on its way
  // to being erased entirely.
  await cancelPendingMediaRelease(db, capsuleId);

  await audit(db, { actorType: 'user', actorId: ownerId, action: 'capsule.withdrawn', subjectType: 'capsule', subjectId: capsuleId });
  return toCapsule(updated);
}

export async function extendCapsule(
  db: Database,
  ownerId: string,
  capsuleId: string,
  input: ExtendCapsuleRequest,
): Promise<Capsule> {
  const row = await findOwnedCapsuleOrThrow(db, ownerId, capsuleId);
  assertCanExtend(row);

  const newUnlockAt = new Date(input.newUnlockAt);
  assertExtendWithinBounds(row.unlockAt!, newUnlockAt);

  // M4: the promise is "kept this long *after it opens*", so moving the
  // opening moves the retention with it. Re-anchored from the term stored
  // in the snapshot rather than by shifting the old date, so the result is
  // exactly what the capsule was sealed promising — the snapshot itself is
  // never rewritten. A `forever` or legacy capsule yields null and keeps
  // none of this machinery.
  const retention = getMediaRetention(row);
  const newRetentionUntil =
    retention.afterUnlockMs !== null ? new Date(newUnlockAt.getTime() + retention.afterUnlockMs) : null;

  const [updated] = (await db
    .update(capsules)
    .set({
      unlockAt: newUnlockAt,
      extendedOnce: true,
      updatedAt: new Date(),
      ...(newRetentionUntil ? { mediaRetentionUntil: newRetentionUntil } : {}),
    })
    .where(eq(capsules.id, capsuleId))
    .returning()) as [CapsuleRow];

  await db
    .update(scheduledActions)
    .set({ runAt: newUnlockAt })
    .where(and(eq(scheduledActions.subjectId, capsuleId), eq(scheduledActions.kind, 'capsule_unlock'), eq(scheduledActions.state, 'pending')));

  await cancelPendingReminders(db, capsuleId);
  await scheduleReminders(db, capsuleId, newUnlockAt, new Date());

  if (newRetentionUntil) {
    await cancelPendingMediaRelease(db, capsuleId);
    await scheduleMediaRelease(db, capsuleId, newRetentionUntil, new Date());
  }

  await audit(db, {
    actorType: 'user',
    actorId: ownerId,
    action: 'capsule.extended',
    subjectType: 'capsule',
    subjectId: capsuleId,
    metadata: { newUnlockAt: newUnlockAt.toISOString() },
  });
  return toCapsule(updated);
}

export async function trashCapsule(db: Database, ownerId: string, capsuleId: string): Promise<Capsule> {
  const row = await findOwnedCapsuleOrThrow(db, ownerId, capsuleId);
  const [opened, thirdParty] = await Promise.all([
    hasOpenedRecipient(db, capsuleId),
    hasThirdPartyRecipients(db, capsuleId, row.type),
  ]);
  assertCanTrash(row, { anyRecipientOpened: opened, hasThirdPartyRecipients: thirdParty });

  const now = new Date();
  const [updated] = (await db
    .update(capsules)
    .set({ trashedAt: now, purgeAfter: new Date(now.getTime() + PURGE_RETENTION_MS), updatedAt: now })
    .where(eq(capsules.id, capsuleId))
    .returning()) as [CapsuleRow];

  await audit(db, { actorType: 'user', actorId: ownerId, action: 'capsule.trashed', subjectType: 'capsule', subjectId: capsuleId });
  return toCapsule(updated);
}

export async function restoreCapsule(db: Database, ownerId: string, capsuleId: string): Promise<Capsule> {
  const row = await findOwnedCapsuleOrThrow(db, ownerId, capsuleId);
  assertCanRestore(row);

  const [updated] = (await db
    .update(capsules)
    .set({ trashedAt: null, purgeAfter: null, updatedAt: new Date() })
    .where(eq(capsules.id, capsuleId))
    .returning()) as [CapsuleRow];

  await audit(db, { actorType: 'user', actorId: ownerId, action: 'capsule.restored', subjectType: 'capsule', subjectId: capsuleId });
  return toCapsule(updated);
}

/**
 * Deletes R2 objects then the capsule row (cascades the rest) — shared by
 * the scheduler's automatic 30-day `trash_purge` handler and the owner's
 * immediate "Delete forever" action (§5.10). No-ops if the capsule is
 * already gone (redelivered scheduler job racing an immediate purge).
 */
export async function purgeCapsuleNow(db: Database, capsuleId: string): Promise<void> {
  const media = await db.select({ storageKey: mediaItems.storageKey }).from(mediaItems).where(eq(mediaItems.capsuleId, capsuleId));
  const { getStorageAdapter } = await import('../media/index.js');
  const adapter = getStorageAdapter();
  for (const item of media) {
    if (item.storageKey) {
      await adapter.deleteObject(item.storageKey);
    }
  }
  await db.delete(capsules).where(eq(capsules.id, capsuleId));
}

export async function purgeCapsule(db: Database, ownerId: string, capsuleId: string): Promise<void> {
  const row = await findOwnedCapsuleOrThrow(db, ownerId, capsuleId);
  assertCanPurge(row);
  await purgeCapsuleNow(db, capsuleId);
  await audit(db, { actorType: 'user', actorId: ownerId, action: 'capsule.purged', subjectType: 'capsule', subjectId: capsuleId });
}

/**
 * **"One reading only" — the destructive fulfilment of `expiry_strict`.**
 *
 * Deliberately not `releaseCapsuleMedia`/M4's release: that machinery keeps
 * the record, metadata, history and replies and only reclaims bytes — the
 * opposite of what "the record is destroyed once they have read it" is
 * promised to mean. This is closer to `purgeCapsuleNow`, except the capsule
 * row survives as a tombstone (`state: 'expired'`) rather than being
 * hard-deleted: `capsule_recipients` rows are left alone on purpose, so a
 * recipient's own link keeps resolving to the honest "this capsule has
 * expired" page (`reveal/service.ts` already handles `state === 'expired'`
 * — see `03-ARCHITECTURE.md`'s "envelope kept for expired page") instead of
 * a masked 404 that can't tell "never existed" from "was destroyed."
 *
 * R2 objects deleted first (M4 discipline) — only once every delete has
 * succeeded does the DB transaction run, so a crash mid-way never lets the
 * database claim destruction while ciphertext still sits in the bucket.
 * The reverse gap (objects gone, DB not yet updated) is the same accepted,
 * self-healing transient window `purgeCapsuleNow`/`releaseCapsuleMedia`
 * already have — the scheduled action simply retries, and every step here
 * is naturally idempotent (an already-gone R2 key deletes as a no-op; the
 * DB writes converge to the same end state on a repeat run).
 *
 * Re-derives its own authority from the row rather than trusting that it
 * was scheduled for a good reason — mirrors `capsuleUnlockHandler`. Only
 * ever proceeds from `unlocked`; anything else (already `expired`, or
 * withdrawn/trashed on its way to `purgeCapsuleNow`) is a no-op.
 */
export async function expireCapsule(db: Database, capsuleId: string): Promise<void> {
  const [row] = (await db.select().from(capsules).where(eq(capsules.id, capsuleId)).limit(1)) as [CapsuleRow?];
  if (!row) return; // purged since scheduling — nothing to expire.
  if (row.state !== 'unlocked') return; // already expired, or withdrawn/trashed — idempotent no-op.

  const media = await db.select({ storageKey: mediaItems.storageKey }).from(mediaItems).where(eq(mediaItems.capsuleId, capsuleId));
  const { getStorageAdapter } = await import('../media/index.js');
  const adapter = getStorageAdapter();
  const failed: string[] = [];
  for (const item of media) {
    if (!item.storageKey) continue;
    try {
      await adapter.deleteObject(item.storageKey);
    } catch {
      failed.push(item.storageKey);
    }
  }
  if (failed.length > 0) {
    // Nothing in the DB has been touched yet — thrown so `runAction` hands
    // the row back to the promoter for a full, safe retry.
    throw new Error(`Capsule expiry incomplete for ${capsuleId}: ${failed.length} of ${media.length} object(s) could not be deleted`);
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.delete(mediaItems).where(eq(mediaItems.capsuleId, capsuleId));
    await tx.delete(capsuleReplies).where(eq(capsuleReplies.capsuleId, capsuleId));
    await tx
      .update(capsules)
      .set({ state: 'expired', expiredAt: now, contentDocEnc: null, sizeBytes: 0, updatedAt: now })
      .where(eq(capsules.id, capsuleId));
  });

  // No media survives to release, and nothing further should remind anyone
  // about a capsule that no longer has anything to open.
  await cancelPendingMediaRelease(db, capsuleId);
  await cancelPendingReminders(db, capsuleId);

  await audit(db, { actorType: 'system', action: 'capsule.expired', subjectType: 'capsule', subjectId: capsuleId });
}

/**
 * The read-triggered entry point (`reveal/service.ts`'s confirm-read call)
 * — schedules the destructive work above through the ordinary
 * promoter/dispatch pipeline rather than doing it inline in the recipient's
 * own request. A no-op for every non-strict capsule (the overwhelming
 * majority), and idempotent for a strict one: a second confirm-read call
 * (retry, double-render) collides on the idempotency key and inserts
 * nothing further.
 */
export async function scheduleCapsuleExpiry(db: Database, capsule: CapsuleRow): Promise<void> {
  if (!capsule.expiryStrict || capsule.state !== 'unlocked') return;
  await db
    .insert(scheduledActions)
    .values({
      kind: 'capsule_expire',
      subjectId: capsule.id,
      runAt: new Date(),
      idempotencyKey: `capsule_expire:${capsule.id}`,
    })
    .onConflictDoNothing({ target: scheduledActions.idempotencyKey });
}

export async function getCapsuleActivity(db: Database, ownerId: string, capsuleId: string): Promise<CapsuleActivityResponse> {
  await findOwnedCapsuleOrThrow(db, ownerId, capsuleId);

  const rows = await db
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.subjectType, 'capsule'), eq(auditEvents.subjectId, capsuleId)))
    .orderBy(desc(auditEvents.createdAt))
    .limit(100);

  return {
    data: rows.map((r) => ({
      action: r.action,
      actorType: r.actorType,
      metadata: r.metadata,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
