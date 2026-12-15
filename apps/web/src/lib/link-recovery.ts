/**
 * A replacement recipient link, built in the owner's browser. The device passphrase is asked for every time: this
 * hands out the key to a capsule, so it is not left to a cached unlock. Only the request for a new token reaches the
 * server, and only after the key has opened and the passphrase for the link has been accepted.
 */
import { buildShareLink, newPassphraseProblem, openCapsuleKey, CUSTOM_LINK_PASSPHRASE_MIN_CODE_POINTS, type PassphraseChoice } from '@tc/crypto/v2';
import { unlockOnDevice, type KeysApi } from './v2/account-keys';
import type { DeviceStore } from './v2/device-store';

export class WrongPassphraseError extends Error {
  constructor() {
    super('wrong_passphrase');
    this.name = 'WrongPassphraseError';
  }
}

export interface RecoverLinkInput {
  userId: string;
  devicePassphrase: string;
  store: DeviceStore;
  keys: KeysApi;
  capsuleId: string;
  recipientId: string;
  ownerKeyWrap: string;
  linkPassphrase: PassphraseChoice | null;
  origin: string;
  requestNewToken: () => Promise<string>;
}

export async function recoverRecipientLink(input: RecoverLinkInput): Promise<string> {
  const { capsuleId, recipientId, linkPassphrase } = input;
  let unlocked;
  try {
    unlocked = await unlockOnDevice(input.keys, input.store, input.userId, input.devicePassphrase);
  } catch {
    throw new WrongPassphraseError();
  }
  const capsuleKey = await openCapsuleKey(unlocked, capsuleId, input.ownerKeyWrap);
  // Checked first: the old link stops working the moment a new token is made.
  if (linkPassphrase) {
    const problem = newPassphraseProblem(linkPassphrase.passphrase, CUSTOM_LINK_PASSPHRASE_MIN_CODE_POINTS);
    if (problem) throw new Error(problem);
  }
  const token = await input.requestNewToken();
  return buildShareLink({ origin: input.origin, token, capsuleKey, capsuleId, recipientId, passphrase: linkPassphrase });
}

/** Whether the owner may ask for a replacement link: sealed, recipient not opened or blocked. Mirrors the API. */
export function canReplaceLink(
  capsule: { state: string; ownerKeyWrap: string | null },
  recipient: { status: string; firstOpenedAt: string | null },
): boolean {
  return (
    capsule.state === 'sealed' &&
    !!capsule.ownerKeyWrap &&
    recipient.status !== 'opened' &&
    recipient.status !== 'blocked_suppressed' &&
    !recipient.firstOpenedAt
  );
}
