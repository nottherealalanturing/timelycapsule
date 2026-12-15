import type { StorageResponse } from '@tc/contracts';
import { and, desc, eq, gt, isNotNull, notInArray, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { capsules, mediaItems, scheduledActions } from '../../db/schema/index.js';
import { getPlanLimits } from '../capsules/index.js';
import { getStorageAdapter } from '../media/index.js';

const AVATAR_UPLOAD_TTL_SECONDS = 15 * 60;

export async function getStorage(db: Database, userId: string): Promise<StorageResponse> {
  const limits = await getPlanLimits(db, userId);

  const [usedRow] = await db
    .select({ value: sql<number>`coalesce(sum(${capsules.sizeBytes}), 0)`.mapWith(Number) })
    .from(capsules)
    .where(eq(capsules.ownerId, userId));

  const largest = await db
    .select({
      id: capsules.id,
      publicId: capsules.publicId,
      title: capsules.title,
      type: capsules.type,
      sizeBytes: capsules.sizeBytes,
    })
    .from(capsules)
    .where(eq(capsules.ownerId, userId))
    .orderBy(desc(capsules.sizeBytes))
    .limit(5);

  // M4. Released bytes are no longer *in* storage — `capsules.size_bytes`
  // was decremented when they went — so they are reported separately rather
  // than folded into usage. Summed from the media rows, which deliberately
  // keep their `size_bytes` after release precisely so the account can still
  // say what it once held.
  const [releasedRow] = await db
    .select({
      bytes: sql<number>`coalesce(sum(${mediaItems.sizeBytes}), 0)`.mapWith(Number),
      capsuleCount: sql<number>`count(distinct ${mediaItems.capsuleId})`.mapWith(Number),
    })
    .from(mediaItems)
    .innerJoin(capsules, eq(capsules.id, mediaItems.capsuleId))
    .where(and(eq(capsules.ownerId, userId), eq(mediaItems.status, 'released')));

  const [next] = await db
    .select({
      capsuleId: capsules.id,
      title: capsules.title,
      type: capsules.type,
      releaseAt: capsules.mediaRetentionUntil,
    })
    .from(capsules)
    .where(and(eq(capsules.ownerId, userId), isNotNull(capsules.mediaRetentionUntil), gt(capsules.mediaRetentionUntil, new Date())))
    .orderBy(capsules.mediaRetentionUntil)
    .limit(1);

  return {
    usedBytes: usedRow?.value ?? 0,
    quotaBytes: limits.storageBytes,
    largest,
    releasedBytes: releasedRow?.bytes ?? 0,
    releasedCapsuleCount: releasedRow?.capsuleCount ?? 0,
    nextRelease: next?.releaseAt
      ? { capsuleId: next.capsuleId, title: next.title, type: next.type, releaseAt: next.releaseAt.toISOString() }
      : null,
  };
}

export async function createAvatarUploadTicket(
  db: Database,
  userId: string,
  contentType: string,
): Promise<{ uploadUrl: string; avatarKey: string }> {
  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
  const avatarKey = `avatars/${userId}/${crypto.randomUUID()}.${ext}`;
  const uploadUrl = await getStorageAdapter().getSignedPutUrl(avatarKey, {
    expiresInSeconds: AVATAR_UPLOAD_TTL_SECONDS,
    contentType,
  });
  return { uploadUrl, avatarKey };
}

/** One export at a time — a pending/enqueued `data_export` row is enough, no need to queue a pile of them. */
export async function requestExport(db: Database, userId: string): Promise<{ jobId: string }> {
  const [existing] = await db
    .select({ id: scheduledActions.id })
    .from(scheduledActions)
    .where(
      and(
        eq(scheduledActions.subjectId, userId),
        eq(scheduledActions.kind, 'data_export'),
        notInArray(scheduledActions.state, ['done', 'failed', 'cancelled']),
      ),
    )
    .limit(1);
  if (existing) return { jobId: existing.id };

  const [row] = await db
    .insert(scheduledActions)
    .values({ kind: 'data_export', subjectId: userId, runAt: new Date() })
    .returning({ id: scheduledActions.id });
  return { jobId: row!.id };
}
