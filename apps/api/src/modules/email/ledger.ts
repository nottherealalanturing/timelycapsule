import { and, eq, lt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { outboundMessages } from '../../db/schema/index.js';

type OutboundMessage = typeof outboundMessages.$inferSelect;

export async function recordQueued(
  db: Database,
  input: { toRef: string; template: string },
): Promise<OutboundMessage> {
  const [row] = (await db
    .insert(outboundMessages)
    .values({
      channel: 'email',
      toRef: input.toRef,
      template: input.template,
      // `payload` is deliberately never written: nothing reads it, and it held names, titles, links and addresses.
      state: 'queued',
    })
    .returning()) as [OutboundMessage];
  return row;
}

export async function markSent(db: Database, id: string, providerId: string | null): Promise<void> {
  await db
    .update(outboundMessages)
    .set({ state: 'sent', providerId: providerId ?? undefined })
    .where(eq(outboundMessages.id, id));
}

export async function markFailed(db: Database, id: string, attempts: number): Promise<void> {
  await db.update(outboundMessages).set({ state: 'failed', attempts }).where(eq(outboundMessages.id, id));
}

/** Used by the Resend webhook, which only knows the provider's message id. */
export async function markStateByProviderId(
  db: Database,
  providerId: string,
  state: 'delivered' | 'bounced' | 'failed',
): Promise<void> {
  await db.update(outboundMessages).set({ state }).where(eq(outboundMessages.providerId, providerId));
}

/** "2 hard bounces → address flagged" (03-ARCHITECTURE.md §11) — counts every bounced send to this address, any template. */
export async function countBouncesForAddress(db: Database, toRef: string): Promise<number> {
  const rows = await db
    .select({ id: outboundMessages.id })
    .from(outboundMessages)
    .where(and(eq(outboundMessages.toRef, toRef), eq(outboundMessages.state, 'bounced')));
  return rows.length;
}

/** How long a ledger row is kept. Delivery status and bounce counts only span this period. */
export const OUTBOUND_RETENTION_DAYS = 90;

/** Deletes rows older than the retention period. Nothing that delivers a capsule reads this table. */
export async function deleteExpiredOutboundMessages(db: Database, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - OUTBOUND_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db.delete(outboundMessages).where(lt(outboundMessages.createdAt, cutoff)).returning({ id: outboundMessages.id });
  return rows.length;
}

/** For account purge: every row addressed to this address, whatever its case. */
export async function deleteOutboundMessagesTo(db: Database, address: string): Promise<void> {
  await db.delete(outboundMessages).where(sql`lower(${outboundMessages.toRef}) = lower(${address})`);
}
