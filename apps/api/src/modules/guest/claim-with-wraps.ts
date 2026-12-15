/**
 * Claiming a guest capsule into a new-format account: ownership and the owner's key wrap move in
 * one transaction, or nothing moves. The browser keeps its copy of the capsule key until it has
 * reopened the capsule from the server. Older-format capsules cannot be claimed this way and stay
 * as they are, reachable by their link.
 */
import { and, eq } from 'drizzle-orm';
import { audit } from '../../db/audit.js';
import type { Database } from '../../db/client.js';
import { capsules, guestSessions } from '../../db/schema/index.js';
import { ApiError } from '../../lib/errors.js';
import { assertNewFormat, isNewFormatAccount, keysRequired } from '../protocol/index.js';
import { hashGuestToken } from './token.js';

export async function claimWithWraps(
  db: Database,
  userId: string,
  guestToken: string,
  wraps: { capsuleId: string; ownerKeyWrap: string }[],
): Promise<string[]> {
  if (!(await isNewFormatAccount(db, userId))) throw keysRequired();
  const { claimed, alreadyDone } = await db.transaction(async (tx) => {
    const [session] = await tx
      .select()
      .from(guestSessions)
      .where(eq(guestSessions.tokenHash, hashGuestToken(guestToken)))
      .limit(1)
      .for('update');
    if (!session) throw ApiError.guestSessionInvalid();
    const rows = await tx.select().from(capsules).where(eq(capsules.guestSessionId, session.id)).for('update');
    if (session.claimedAt) {
      // A retry after a lost response succeeds, for the same account only.
      if (session.claimedByUserId === userId) return { claimed: rows.map((r) => r.id), alreadyDone: true };
      throw ApiError.guestSessionInvalid();
    }
    const wrapFor = new Map(wraps.map((w) => [w.capsuleId, Buffer.from(w.ownerKeyWrap, 'base64')]));
    if (wrapFor.size !== wraps.length || wrapFor.size !== rows.length || rows.some((r) => !wrapFor.has(r.id))) {
      throw ApiError.validationFailed({ wraps: 'Every capsule saved in this session needs its key wrap' });
    }
    for (const row of rows) {
      if (row.contentDocEnc) assertNewFormat(row.contentDocEnc, 'content');
      const wrap = wrapFor.get(row.id)!;
      assertNewFormat(wrap, 'ownerWrap');
      await tx
        .update(capsules)
        .set({ ownerId: userId, ownerKeyWrap: wrap, updatedAt: new Date() })
        .where(and(eq(capsules.id, row.id), eq(capsules.guestSessionId, session.id)));
    }
    await tx.update(guestSessions).set({ claimedByUserId: userId, claimedAt: new Date() }).where(eq(guestSessions.id, session.id));
    return { claimed: rows.map((r) => r.id), alreadyDone: false };
  });
  if (!alreadyDone) {
    for (const id of claimed) {
      await audit(db, { actorType: 'user', actorId: userId, action: 'capsule.claimed', subjectType: 'capsule', subjectId: id });
    }
  }
  return claimed;
}
