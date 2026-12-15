import type { Capsule, Recipient } from '@tc/contracts';
import { encodeCapsuleKeyForLink } from '@tc/crypto';
import { buildShareLink, openCapsuleKey, type OwnerKeys } from '@tc/crypto/v2';
import { API_URL, recipientsApi } from './api-client';
import { getRecipientToken } from './recipient-token-store';

/**
 * Recipient link delivery, matching web (`apps/web/src/lib/share-links.ts`,
 * `use-capsule-draft.ts`): the link is `/c/<token>#k=<capsule key>`, built on
 * this device. The token is returned once, when the recipient is added, and is
 * held by `recipient-token-store.ts`. Nothing here removes it: only the owner
 * confirming does.
 *
 * A token or link must never be logged, reported or put in an error message.
 * Nothing here does, and callers must keep it that way.
 */
const PRODUCTION_ORIGIN = 'https://timelycapsule.com';
const PRODUCTION_API_HOST = 'api.timelycapsule.com';
/** `apps/web`'s `next dev` port. */
const DEV_WEB_PORT = 3001;

/**
 * Where recipient links point. A set `EXPO_PUBLIC_WEB_URL` wins (blank counts
 * as unset). Otherwise a release build uses production, and a development
 * build uses the web dev server on the same host as its API, so a local
 * capsule never gets a production link. Only a development build aimed at the
 * production API links to production.
 *
 * The Android emulator reaches its host as `10.0.2.2`, but `next dev` blocks
 * its dev resources for that name and the reveal page never loads. Links use
 * `localhost` instead; opening one on the emulator needs
 * `adb reverse tcp:3001 tcp:3001` (web) and `tcp:4001 tcp:4001` (API).
 */
export function resolveWebOrigin({ webUrl, apiUrl, dev }: { webUrl: string | undefined; apiUrl: string; dev: boolean }): string {
  const configured = webUrl?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (!dev) return PRODUCTION_ORIGIN;
  // Not `new URL()`: React Native's does not implement `hostname`.
  const host = /^https?:\/\/(\[[^\]]+\]|[^/:?#]+)/i.exec(apiUrl.trim())?.[1]?.toLowerCase() ?? 'localhost';
  if (host === PRODUCTION_API_HOST) return PRODUCTION_ORIGIN;
  return `http://${host === '10.0.2.2' ? 'localhost' : host}:${DEV_WEB_PORT}`;
}

export function webOrigin(): string {
  return resolveWebOrigin({
    webUrl: process.env.EXPO_PUBLIC_WEB_URL,
    apiUrl: API_URL,
    dev: typeof __DEV__ !== 'undefined' && __DEV__,
  });
}

export function recipientLabel(recipient: Recipient): string {
  return recipient.displayName || recipient.email || recipient.phone || 'Someone';
}

export interface ShareableLink {
  recipient: Recipient;
  link: string;
  /**
   * `email_requested`: the API accepted the request. That is all it says: it
   * answers the same way when it sends nothing, so this is never "emailed".
   * `email_failed`: emailing was asked for and did not work. `no_email`: asked
   * for, but there is no address.
   */
  reason: 'not_emailed' | 'no_email' | 'email_failed' | 'email_requested';
}

export interface LinkDelivery {
  links: ShareableLink[];
  /** No token on this phone: the recipient was added elsewhere, or their link was already removed from it. */
  missing: Recipient[];
}

/**
 * `announce` must only be true for a sealed capsule whose owner opted in
 * (`announceOnSeal`); the API refuses otherwise. Throws only before anything
 * has been sent (key or storage unavailable), so calling it again is safe.
 */
export async function deliverRecipientLinks({
  accountId,
  capsule,
  recipients,
  keys,
  announce,
}: {
  accountId: string;
  capsule: Pick<Capsule, 'id' | 'ownerKeyWrap'>;
  recipients: Recipient[];
  keys: OwnerKeys;
  announce: boolean;
}): Promise<LinkDelivery> {
  if (!capsule.ownerKeyWrap) throw new Error('capsule key unavailable');
  const capsuleKey = await openCapsuleKey(keys, capsule.id, capsule.ownerKeyWrap);
  // An older account's capsule keeps its older link; nothing new is written for it.
  const build = (token: string, recipientId: string): Promise<string> =>
    keys.kind === 'legacy'
      ? Promise.resolve(`${webOrigin()}/c/${token}#${encodeCapsuleKeyForLink(capsuleKey)}`)
      : buildShareLink({ origin: webOrigin(), token, capsuleKey, capsuleId: capsule.id, recipientId, passphrase: null });

  const held = await Promise.all(
    recipients.map(async (recipient) => ({ recipient, token: await getRecipientToken(accountId, recipient.id) })),
  );

  const outcomes = await Promise.all(
    held.map(async ({ recipient, token }): Promise<ShareableLink | { recipient: Recipient; link: null }> => {
      if (!token) return { recipient, link: null };
      const link = await build(token, recipient.id);
      // The API answers success for a recipient with no email and sends nothing, so never ask it to.
      if (!announce || !recipient.email) return { recipient, link, reason: announce ? 'no_email' : 'not_emailed' };
      try {
        await recipientsApi.announce(capsule.id, recipient.id);
      } catch {
        return { recipient, link, reason: 'email_failed' };
      }
      return { recipient, link, reason: 'email_requested' };
    }),
  );

  const delivery: LinkDelivery = { links: [], missing: [] };
  for (const outcome of outcomes) {
    if (outcome.link === null) delivery.missing.push(outcome.recipient);
    else delivery.links.push(outcome);
  }
  return delivery;
}
