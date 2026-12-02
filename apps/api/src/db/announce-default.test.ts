import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import '../env.js';
import { capsules, users } from './schema/index.js';
import { db, pool } from './client.js';
import { createTestCapsule, createTestUser } from '../modules/scheduler/test-helpers.js';

describe('F1 Phase 0: announce_on_seal database default (migration 0015)', () => {
  const userIds: string[] = [];
  afterAll(async () => {
    for (const id of userIds) {
      await db.delete(capsules).where(eq(capsules.ownerId, id));
      await db.delete(users).where(eq(users.id, id));
    }
    await pool.end();
  });

  it('the migrated column default is false', async () => {
    const { rows } = await pool.query(
      "SELECT column_default, is_nullable FROM information_schema.columns WHERE table_name = 'capsules' AND column_name = 'announce_on_seal'",
    );
    expect(rows[0]?.column_default).toBe('false');
  });

  it('a capsule inserted without stating the value is stored as false', async () => {
    const user = await createTestUser(db);
    userIds.push(user.id);
    const row = await createTestCapsule(db, user.id, { state: 'draft' });
    expect(row.announceOnSeal).toBe(false);
  });

  it('an explicit true is still stored as true (owner opt-in)', async () => {
    const user = await createTestUser(db);
    userIds.push(user.id);
    const row = await createTestCapsule(db, user.id, { state: 'draft', announceOnSeal: true });
    expect(row.announceOnSeal).toBe(true);
  });
});
