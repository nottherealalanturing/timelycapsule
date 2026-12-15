import type { Reply, ReplyThread } from '@tc/contracts';
import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { ApiError } from '../../lib/errors.js';
import { capsuleReplies, capsuleRecipients, capsules } from '../../db/schema/index.js';
import { hashAccessToken } from '../recipients/index.js';
import { sendReplyReceived } from '../email/index.js';
import { getNotifiableOwner, writeNotification } from '../notifications/index.js';
import { assertNewFormat, contentFormatRejected, isNewFormatCapsule } from '../protocol/index.js';

type ReplyRow = typeof capsuleReplies.$inferSelect;

/**
 * A reply to a new-format capsule is in that format and carries the id it was encrypted under.
 * An older capsule's replies stay in the older format: the writer holds no other key.
 */
function checkReplyFormat(capsule: typeof capsules.$inferSelect, bodyEnc: string, messageId: string | undefined): void {
  if (!isNewFormatCapsule(capsule)) return;
  assertNewFormat(Buffer.from(bodyEnc, 'base64'), 'reply');
  if (!messageId) throw contentFormatRejected();
}

/** The id is the primary key, so the same message sent again is stored once. */
async function insertReply(db: Database, values: typeof capsuleReplies.$inferInsert): Promise<ReplyRow> {
  const [row] = await db.insert(capsuleReplies).values(values).onConflictDoNothing({ target: capsuleReplies.id }).returning();
  if (!row) throw ApiError.idempotencyConflict('This message was already received');
  return row;
}

function toReply(row: ReplyRow): Reply {
  return {
    id: row.id,
    author: row.author,
    bodyEnc: row.bodyEnc,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * A capsule must have opened before anything can be written back into it.
 *
 * Not a formality: before the unlock the recipient has not read the letter,
 * so a "reply" would be a message to someone about something they have not
 * been shown — and it would sit in the same thread the letter later arrives
 * in, out of order, having answered nothing.
 */
function assertOpened(state: string): void {
  if (state !== 'unlocked') {
    throw ApiError.forbidden('This capsule has not opened yet');
  }
}

/**
 * Tells the sender a reply is waiting, and **says nothing about what it says.**
 *
 * This is the whole discipline of the feature in one function. The body is
 * ciphertext we cannot read, and even the fact of having read it is not ours
 * to relay: the previous implementation put the reply's text directly into
 * the notification title, the notification body, and the email, so a reply
 * written in confidence was legible to anyone with a look at the sender's
 * inbox, their lock screen, or our database. A notice may say that something
 * arrived. It may not say what.
 */
async function noticeToSender(
  db: Database,
  capsule: typeof capsules.$inferSelect,
  recipient: typeof capsuleRecipients.$inferSelect,
): Promise<void> {
  // A guest-sealed capsule has no account to notify. The reply is stored and
  // waiting; the guest reads it on their own capsule page, which is the only
  // place they have. Silently dropping the reply — which is what the previous
  // `if (capsule.ownerId)` did — is not the same thing as not notifying.
  if (!capsule.ownerId) return;

  const who = recipient.displayName ?? recipient.email ?? recipient.phone ?? 'Someone';

  await writeNotification(db, {
    userId: capsule.ownerId,
    category: 'social',
    title: `${who} replied`,
    // Deliberately absent. There is nothing to put here that would not be
    // the contents of the reply.
    body: undefined,
    data: { capsuleId: capsule.id, recipientId: recipient.id },
  });

  const ownerUser = await getNotifiableOwner(db, capsule.ownerId);
  if (!ownerUser) return;

  await sendReplyReceived(db, ownerUser.email, {
    recipientName: who,
    capsuleUrl: `${process.env.APP_URL ?? 'http://localhost:3001'}/capsule/${capsule.id}`,
  });
}

async function findRecipientByToken(db: Database, rawToken: string) {
  const tokenHash = hashAccessToken(rawToken);
  const [recipient] = await db
    .select()
    .from(capsuleRecipients)
    .where(eq(capsuleRecipients.accessTokenHash, tokenHash))
    .limit(1);
  if (!recipient || recipient.status === 'blocked_suppressed') {
    throw ApiError.notFound('Capsule not found');
  }
  const [capsule] = await db.select().from(capsules).where(eq(capsules.id, recipient.capsuleId)).limit(1);
  if (!capsule) throw ApiError.notFound('Capsule not found');
  return { recipient, capsule };
}

/** The recipient writes back, holding only their link. */
export async function writeRecipientReply(db: Database, rawToken: string, bodyEnc: string, messageId?: string): Promise<Reply> {
  const { recipient, capsule } = await findRecipientByToken(db, rawToken);
  assertOpened(capsule.state);
  // The owner's account is gone, so nobody could read what is written: say so instead of accepting it.
  if (capsule.ownerDeletedAt) throw new ApiError('replies_closed', 'Replies to this capsule are closed', 409);
  checkReplyFormat(capsule, bodyEnc, messageId);

  const row = await insertReply(db, { id: messageId, capsuleId: capsule.id, recipientId: recipient.id, author: 'recipient', bodyEnc });

  try {
    await noticeToSender(db, capsule, recipient);
  } catch {
    // Best-effort. The reply is already recorded, and a failed notice must
    // never look to the writer like a failure to send.
  }

  return toReply(row);
}

/** The correspondence as the recipient sees it — their thread, and only theirs. */
export async function listRepliesForRecipient(db: Database, rawToken: string): Promise<Reply[]> {
  const { recipient, capsule } = await findRecipientByToken(db, rawToken);
  if (capsule.state !== 'unlocked') return [];

  const rows = await db
    .select()
    .from(capsuleReplies)
    .where(eq(capsuleReplies.recipientId, recipient.id))
    .orderBy(asc(capsuleReplies.createdAt));
  return rows.map(toReply);
}

/**
 * Every correspondence this capsule opened into, one per recipient.
 *
 * Threads with nothing in them are included: a capsule sent to three people
 * where one wrote back should show that the other two have not, which is a
 * fact about the capsule the sender can otherwise only infer from an absence.
 */
export async function listThreadsForCapsule(db: Database, capsuleId: string): Promise<ReplyThread[]> {
  const recipients = await db
    .select()
    .from(capsuleRecipients)
    .where(eq(capsuleRecipients.capsuleId, capsuleId))
    .orderBy(asc(capsuleRecipients.createdAt));

  const rows = await db
    .select()
    .from(capsuleReplies)
    .where(eq(capsuleReplies.capsuleId, capsuleId))
    .orderBy(asc(capsuleReplies.createdAt));

  return recipients.map((r) => ({
    recipientId: r.id,
    recipientLabel: r.displayName ?? r.email ?? r.phone ?? null,
    replies: rows.filter((row) => row.recipientId === r.id).map(toReply),
  }));
}

/** The sender answers a particular correspondence. */
export async function writeSenderReply(
  db: Database,
  capsuleId: string,
  recipientId: string,
  bodyEnc: string,
  messageId?: string,
): Promise<Reply> {
  const [capsule] = await db.select().from(capsules).where(eq(capsules.id, capsuleId)).limit(1);
  if (!capsule) throw ApiError.notFound('Capsule not found');
  assertOpened(capsule.state);

  const [recipient] = await db
    .select()
    .from(capsuleRecipients)
    .where(and(eq(capsuleRecipients.id, recipientId), eq(capsuleRecipients.capsuleId, capsuleId)))
    .limit(1);
  if (!recipient) throw ApiError.notFound('No such recipient on this capsule');
  checkReplyFormat(capsule, bodyEnc, messageId);

  const row = await insertReply(db, { id: messageId, capsuleId, recipientId, author: 'sender', bodyEnc });

  return toReply(row);
}
