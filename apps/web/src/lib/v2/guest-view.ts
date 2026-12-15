/**
 * The guest's own reading of the capsule saved on this device, through the link it would be opened with. A capsule
 * made by an older version of the app has an older key and link; it is read the same way and never written.
 */
import {
  buildShareLink,
  openRecipientLetter,
  readRecipientLink,
  restoreGuestCapsuleKey,
  type OpenedLetter,
  type ReplyThread,
  type ServedEnclosure,
} from '@tc/crypto/v2';
import type { GuestCapsuleCache } from '../guest-store';

export interface GuestView {
  /** To copy and send again. */
  link: string;
  opened: OpenedLetter;
  threadFor: (recipientId: string) => ReplyThread;
}

export async function openGuestCapsule(cache: GuestCapsuleCache, contentDocEnc: string | null, served: ServedEnclosure[], origin: string): Promise<GuestView> {
  const link = cache.keyRecord
    ? await buildShareLink({
        origin,
        token: cache.recipientToken,
        capsuleKey: restoreGuestCapsuleKey(cache.keyRecord, cache.capsuleId),
        capsuleId: cache.capsuleId,
        recipientId: cache.recipientId!,
        passphrase: null,
      })
    : `${origin}/c/${cache.recipientToken}#k=${cache.capsuleKeyB64}`;
  const parsed = readRecipientLink(link.slice(link.indexOf('#')));
  if (!parsed || parsed.format === 'v2-passphrase' || !contentDocEnc) throw new Error('Nothing to open');
  const opened = await openRecipientLetter(parsed, parsed.capsuleKey, contentDocEnc, served);
  return {
    link,
    opened,
    threadFor: (recipientId) =>
      parsed.format === 'legacy'
        ? { older: true, capsuleKey: parsed.capsuleKey }
        : { older: false, capsuleKey: parsed.capsuleKey, capsuleId: parsed.capsuleId, recipientId },
  };
}
