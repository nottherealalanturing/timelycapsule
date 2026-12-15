import { customType, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './identity';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/**
 * New-format account key material (packages/crypto/V2.md). Every value here is
 * public or was encrypted on the user's device; the server can open none of it.
 */
export const keysets = pgTable(
  'keysets',
  {
    userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
    keysetId: uuid('keyset_id').notNull(),
    epoch: integer('epoch').notNull(),
    publicKey: bytea('public_key').notNull(),
    envelopeId: uuid('envelope_id').notNull(),
    envelope: bytea('envelope').notNull(),
    wrappedAuthKey: bytea('wrapped_auth_key').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('keysets_keyset_id_unique').on(t.keysetId)],
);

/** Every state record, so a device can follow the chain from the one it pinned. No keys or envelopes. */
export const keysetStates = pgTable(
  'keyset_states',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    epoch: integer('epoch').notNull(),
    state: bytea('state').notNull(),
    tag: bytea('tag').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.epoch] })],
);

/** A key change that has been uploaded and not yet signed. One per account, short-lived. */
export const keysetPending = pgTable('keyset_pending', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  envelope: bytea('envelope').notNull(),
  wrappedAuthKey: bytea('wrapped_auth_key').notNull(),
  state: bytea('state').notNull(),
  tag: bytea('tag').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** Single-use, expiring values that signatures (and Google re-sign-in) must name. */
export const keyNonces = pgTable('key_nonces', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull(),
  nonce: bytea('nonce').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
});
