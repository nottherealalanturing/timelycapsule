import { encodeCapsuleKeyForLink, unwrapCapsuleKeyForOwner, unwrapMasterKeyWithPassword } from '@tc/crypto';
import { buildRecipientLink } from './share-links';

/** The owner's password did not open their master key. Nothing was requested from the server. */
export class WrongPasswordError extends Error {
  constructor() {
    super('wrong password');
    this.name = 'WrongPasswordError';
  }
}

/**
 * Makes a replacement link for one recipient (F1 Phase 0b).
 *
 * Order matters: the password is checked first, in this browser, and only if it opens the master key
 * does the single server request go out. That request carries no body and no key. The capsule key is
 * unwrapped into local variables, used once to build the link, and zeroed before this returns. Nothing
 * here writes to storage, logs, or reports telemetry: do not add any.
 */
export async function recoverRecipientLink(input: {
  masterKeyWrap: string;
  password: string;
  ownerKeyWrap: string;
  origin: string;
  requestNewToken: () => Promise<string>;
}): Promise<string> {
  let masterKey: Uint8Array;
  try {
    masterKey = await unwrapMasterKeyWithPassword(input.masterKeyWrap, input.password);
  } catch {
    throw new WrongPasswordError();
  }
  let capsuleKey: Uint8Array | null = null;
  try {
    capsuleKey = await unwrapCapsuleKeyForOwner(input.ownerKeyWrap, masterKey);
    const token = await input.requestNewToken();
    return buildRecipientLink(input.origin, token, encodeCapsuleKeyForLink(capsuleKey));
  } finally {
    masterKey.fill(0);
    capsuleKey?.fill(0);
  }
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
