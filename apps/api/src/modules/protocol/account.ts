import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { users } from '../../db/schema/index.js';

/** Whether this account's writes must be in the new format. Goes by the account, not by a switch or header. */
export async function isNewFormatAccount(db: Database, userId: string): Promise<boolean> {
  const [row] = await db.select({ cryptoVersion: users.cryptoVersion }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.cryptoVersion === 'v2';
}
