import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { audit } from '../../db/audit.js';
import type { Database } from '../../db/client.js';
import { emailOtpCodes, pushTokens, users } from '../../db/schema/index.js';
import { revokeAllSessions } from './sessions.js';

type UserRow = typeof users.$inferSelect;

/** Reserved TLD (RFC 2606): nothing can ever be delivered to it or signed up with it by Google. */
export const QUARANTINE_DOMAIN = 'quarantine.invalid';

/**
 * Sets aside an account whose email address was never verified, at the moment
 * someone else proves they own that address.
 *
 * Whoever created it chose its password, holds its sessions and made its
 * encryption keys, and never showed they could read mail sent to the address.
 * Linking the verified owner into it would hand them an account a stranger can
 * still enter. So it is not linked, and not trusted:
 *
 * - every session, pending code and push registration is revoked;
 * - it is suspended and moved off the address, so its password signs in to nothing.
 *
 * Nothing the account holds is deleted or altered: password hash, key wraps,
 * capsules and media stay exactly as they were. The original address and status
 * are recorded in the audit log, so support can reverse this for an owner who
 * simply never finished verifying.
 *
 * Call inside a transaction with the creation of the replacement account.
 */
export async function quarantineUnverifiedAccount(db: Database, user: UserRow, ip: string | null): Promise<void> {
  await revokeAllSessions(db, user.id);
  await db.update(emailOtpCodes).set({ usedAt: new Date() }).where(and(eq(emailOtpCodes.userId, user.id), isNull(emailOtpCodes.usedAt)));
  await db.update(pushTokens).set({ invalidAt: new Date() }).where(and(eq(pushTokens.userId, user.id), isNull(pushTokens.invalidAt)));
  await db
    .update(users)
    .set({
      email: `quarantined-${randomUUID()}@${QUARANTINE_DOMAIN}`,
      pendingEmail: null,
      status: 'suspended',
      updatedAt: new Date(),
    })
    .where(eq(users.id, user.id));
  await audit(db, {
    actorType: 'system',
    action: 'account.quarantined_unverified',
    subjectType: 'user',
    subjectId: user.id,
    metadata: { reason: 'google_sign_in_for_unverified_email', originalEmail: user.email, previousStatus: user.status },
    ip: ip ?? undefined,
  });
}
