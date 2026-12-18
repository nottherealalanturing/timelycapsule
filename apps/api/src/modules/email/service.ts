import { render } from '@react-email/render';
import type { ReactNode } from 'react';
import type { Database } from '../../db/client.js';
import { logger } from '../../logger.js';
import { getEmailAdapter } from './get-adapter.js';
import { markFailed, markSent, recordQueued } from './ledger.js';
import { BounceAlert } from './templates/BounceAlert.js';
import { CapsuleUnlocked } from './templates/CapsuleUnlocked.js';
import { ExportReady } from './templates/ExportReady.js';
import { KeysChangeCode, KeysChanged } from './templates/KeysChanged.js';
import { EmailChanged } from './templates/EmailChanged.js';
import { NewDeviceAlert } from './templates/NewDeviceAlert.js';
import { OpenedNotice } from './templates/OpenedNotice.js';
import { PasswordReset } from './templates/PasswordReset.js';
import { PreUnlockReminder, type PreUnlockReminderProps } from './templates/PreUnlockReminder.js';
import { MediaReleaseWarning, type MediaReleaseWarningProps } from './templates/MediaReleaseWarning.js';
import { ReplyReceived } from './templates/ReplyReceived.js';
import { SomethingWaiting } from './templates/SomethingWaiting.js';
import { VerifyEmail } from './templates/VerifyEmail.js';

/** Best-effort — swallows send failures so auth flows never fail just because email delivery did. */
async function sendTemplated(
  db: Database,
  input: { to: string; template: string; subject: string; node: ReactNode },
): Promise<void> {
  const [html, text] = await Promise.all([render(input.node), render(input.node, { plainText: true })]);
  const row = await recordQueued(db, { toRef: input.to, template: input.template });

  try {
    const { providerId } = await getEmailAdapter().send({ to: input.to, subject: input.subject, html, text });
    await markSent(db, row.id, providerId);
  } catch (err) {
    await markFailed(db, row.id, (row.attempts ?? 0) + 1);
    logger.error({ event: 'email_send_failed', template: input.template, messageId: row.id, err }, 'Email send failed');
  }
}

/**
 * Rethrows on failure — used by T-13 scheduler handlers, which already have
 * their own retry-with-backoff via `scheduled_actions`/pg-boss (T-14
 * decisions log: outbound_messages is the delivery ledger, scheduled_actions
 * is the retry mechanism, rather than standing up a second parallel queue).
 * On failure the ledger row is marked `failed` for this attempt, then the
 * error propagates so the caller's dispatch wrapper re-arms the action.
 */
async function sendTemplatedOrThrow(
  db: Database,
  input: { to: string; template: string; subject: string; node: ReactNode },
): Promise<void> {
  const [html, text] = await Promise.all([render(input.node), render(input.node, { plainText: true })]);
  const row = await recordQueued(db, { toRef: input.to, template: input.template });
  try {
    const { providerId } = await getEmailAdapter().send({ to: input.to, subject: input.subject, html, text });
    await markSent(db, row.id, providerId);
  } catch (err) {
    await markFailed(db, row.id, (row.attempts ?? 0) + 1);
    throw err;
  }
}

export async function sendVerifyEmailCode(db: Database, to: string, code: string): Promise<void> {
  await sendTemplated(db, {
    to,
    template: 'verify-email',
    subject: 'Confirm your email address',
    node: VerifyEmail({ code }),
  });
}

export async function sendKeyChangeCode(db: Database, to: string, code: string): Promise<void> {
  await sendTemplated(db, { to, template: 'key-change-code', subject: 'Confirm a key change', node: KeysChangeCode({ code }) });
}

export async function sendKeysChangedNotice(db: Database, to: string): Promise<void> {
  await sendTemplated(db, { to, template: 'keys-changed', subject: 'Your encryption keys changed', node: KeysChanged() });
}

export async function sendPasswordReset(db: Database, to: string, resetUrl: string): Promise<void> {
  await sendTemplated(db, {
    to,
    template: 'password-reset',
    subject: 'Reset your password',
    node: PasswordReset({ resetUrl }),
  });
}

export async function sendNewDeviceAlert(db: Database, to: string, ip: string | null): Promise<void> {
  await sendTemplated(db, {
    to,
    template: 'new-device',
    subject: 'New login to your account',
    node: NewDeviceAlert({ ip, when: new Date().toUTCString() }),
  });
}

export async function sendEmailChanged(db: Database, to: string): Promise<void> {
  await sendTemplated(db, {
    to,
    template: 'email-changed',
    subject: 'Your account email was changed',
    node: EmailChanged(),
  });
}

/** A notice only. The recipient's link holds the capsule key, so the owner sends it: it never reaches the server. */
export async function sendSomethingWaiting(db: Database, to: string, input: { senderName: string }): Promise<void> {
  await sendTemplatedOrThrow(db, {
    to,
    template: 'something-waiting',
    subject: `${input.senderName} sealed something for you`,
    node: SomethingWaiting(input),
  });
}

export async function sendExportReady(db: Database, to: string, downloadUrl: string): Promise<void> {
  await sendTemplatedOrThrow(db, {
    to,
    template: 'export-ready',
    subject: 'Your data export is ready',
    node: ExportReady({ downloadUrl }),
  });
}

export async function sendCapsuleUnlocked(db: Database, to: string, input: { senderName: string }): Promise<void> {
  await sendTemplatedOrThrow(db, {
    to,
    template: 'capsule-unlocked',
    subject: 'Your capsule is open',
    node: CapsuleUnlocked(input),
  });
}

export async function sendPreUnlockReminder(db: Database, to: string, input: PreUnlockReminderProps): Promise<void> {
  await sendTemplatedOrThrow(db, {
    to,
    template: 'pre-unlock-reminder',
    subject: input.audience === 'owner' ? 'Your words arrive soon' : 'Almost time',
    node: PreUnlockReminder(input),
  });
}

/** The 30d/7d notice before a capsule's enclosures are released (M4). */
export async function sendMediaReleaseWarning(
  db: Database,
  to: string,
  input: MediaReleaseWarningProps,
): Promise<void> {
  await sendTemplatedOrThrow(db, {
    to,
    template: 'media-release-warning',
    subject: input.daysUntilRelease <= 7 ? 'Enclosures released next week' : 'Enclosures released next month',
    node: MediaReleaseWarning(input),
  });
}

export async function sendOpenedNotice(
  db: Database,
  to: string,
  input: { recipientName: string; capsuleTitle: string | null; dashboardUrl: string },
): Promise<void> {
  await sendTemplatedOrThrow(db, {
    to,
    template: 'opened-notice',
    subject: `${input.recipientName} opened your capsule`,
    node: OpenedNotice(input),
  });
}

/**
 * The subject line is as bare as the body deliberately: a subject is the part
 * of an email most likely to be read over someone's shoulder on a lock screen,
 * so it says who wrote and stops there.
 */
export async function sendReplyReceived(
  db: Database,
  to: string,
  input: { recipientName: string; capsuleUrl: string },
): Promise<void> {
  await sendTemplatedOrThrow(db, {
    to,
    template: 'reply-received',
    subject: `${input.recipientName} replied to your capsule`,
    node: ReplyReceived(input),
  });
}

/** Best-effort — fired from the Resend webhook handler, which must still ack the webhook even if this fails. */
export async function sendBounceAlert(
  db: Database,
  to: string,
  input: { recipientEmail: string; capsuleTitle: string | null; daysUntilUnlock: number | null; manageUrl: string },
): Promise<void> {
  await sendTemplated(db, {
    to,
    template: 'bounce-alert',
    subject: 'A recipient couldn’t be reached',
    node: BounceAlert(input),
  });
}
