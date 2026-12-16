import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import '../../env.js';
import { db } from '../../db/client.js';
import { outboundMessages } from '../../db/schema/index.js';
import { countBouncesForAddress, deleteExpiredOutboundMessages, deleteOutboundMessagesTo, recordQueued } from './ledger.js';

const DAY = 24 * 60 * 60 * 1000;
const addresses: string[] = [];
const address = () => {
  const a = `retention-${randomUUID()}@example.com`;
  addresses.push(a);
  return a;
};
const rowsFor = (to: string) => db.select().from(outboundMessages).where(eq(outboundMessages.toRef, to));

afterAll(async () => {
  await db.delete(outboundMessages).where(inArray(outboundMessages.toRef, addresses));
});

describe('the email ledger', () => {
  it('keeps no payload', async () => {
    const to = address();
    await recordQueued(db, { toRef: to, template: 'opened-notice' });
    expect((await rowsFor(to))[0]?.payload).toBeNull();
  });

  it('deletes rows older than 90 days and keeps status and bounce counts within them', async () => {
    const to = address();
    const now = new Date();
    const row = (age: number) => ({ channel: 'email' as const, toRef: to, template: `age-${age}`, state: 'bounced' as const, createdAt: new Date(now.getTime() - age * DAY) });
    await db.insert(outboundMessages).values([row(1), row(89), row(91), row(400)]);
    expect(await deleteExpiredOutboundMessages(db, now)).toBeGreaterThanOrEqual(2);
    expect((await rowsFor(to)).map((r) => [r.template, r.state]).sort()).toEqual([['age-1', 'bounced'], ['age-89', 'bounced']]);
    expect(await countBouncesForAddress(db, to)).toBe(2);
  });

  it('deletes everything addressed to one account, whatever the case, and nothing else', async () => {
    const mine = address();
    const other = address();
    await recordQueued(db, { toRef: mine.toUpperCase(), template: 'a' });
    addresses.push(mine.toUpperCase());
    await recordQueued(db, { toRef: mine, template: 'b' });
    await recordQueued(db, { toRef: other, template: 'c' });
    await deleteOutboundMessagesTo(db, mine);
    expect(await rowsFor(mine)).toHaveLength(0);
    expect(await rowsFor(mine.toUpperCase())).toHaveLength(0);
    expect(await rowsFor(other)).toHaveLength(1);
  });
});
