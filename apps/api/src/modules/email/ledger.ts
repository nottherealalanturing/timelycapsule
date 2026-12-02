import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { outboundMessages } from '../../db/schema/index.js';

type OutboundMessage = typeof outboundMessages.$inferSelect;

const KEY_FRAGMENT = /#(?:k|k2|p2)=[^\s"'<>)]*/g;

/** Defence in depth: whatever a caller passes, a capsule-key fragment is never persisted to the ledger. */
export function scrubKeyFragments(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(KEY_FRAGMENT, '#[redacted]');
  if (Array.isArray(value)) return value.map(scrubKeyFragments);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubKeyFragments(v)]));
  }
  return value;
}

export async function recordQueued(
  db: Database,
  input: { toRef: string; template: string; payload?: unknown },
): Promise<OutboundMessage> {
  const [row] = (await db
    .insert(outboundMessages)
    .values({
      channel: 'email',
      toRef: input.toRef,
      template: input.template,
      payload: scrubKeyFragments(input.payload),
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
