/**
 * Moving this phone's guest capsule into the account that just unlocked its keys.
 *
 * An unsealed letter exists only on this phone, so before anything of the guest's is dropped it is written to the
 * account's local draft (which Compose shows and saves) and read back. A letter the account already holds is never
 * written over; the guest's text then stays on the phone, where "Write without an account" shows it.
 */
import type { Capsule } from '@tc/contracts';
import { openCapsuleKey, ownerWrapFor, restoreGuestCapsuleKey, type UnlockedKeys } from '@tc/crypto/v2';
import { ApiClientError, capsulesApi, guestApi } from '../api-client';
import { envelopeToText, textToEnvelope } from '../letter-envelope';
import { loadLocalDraft, saveLocalDraft } from '../local-draft-store';
import { readGuestDraft, saveGuestDraft, type GuestDraft } from './guest-draft-store';
import { clearGuest, forgetGuestSession, loadGuest, saveGuest, type GuestSession } from './guest-store';
import { storedDigest } from './letter';

export type ClaimOutcome = 'nothing' | 'claimed' | 'failed';

/**
 * True when the account has the letter, or there is none to give it; false when it holds a different, newer one.
 * `current` is the capsule as the account reads it, absent straight after a claim, when nobody else can have written.
 * Throws if the draft could not be written.
 */
async function moveLetter(keys: UnlockedKeys, session: GuestSession, draft: GuestDraft | null, current?: Capsule): Promise<boolean> {
  const guest = session.capsule!;
  if (guest.sealed || guest.letterMoved || !draft) return true;
  const held = async () => {
    const local = await loadLocalDraft(keys, guest.capsuleId);
    return local.status === 'found' ? envelopeToText(local.draft.envelope) : null;
  };
  const existing = await held();
  if (existing !== null) return existing === draft.text;
  if (current) {
    // A stored letter this phone did not write last was written from the account since.
    if (current.contentDocEnc && storedDigest(current.contentDocEnc) !== guest.pin?.hash) return false;
    if (current.state !== 'draft') return true;
  }
  await saveLocalDraft(keys, guest.capsuleId, { envelope: textToEnvelope(draft.text), files: draft.files });
  if ((await held()) !== draft.text) throw new Error('the letter was not saved to the account');
  await saveGuest({ ...session, capsule: { ...guest, letterMoved: true } });
  session.capsule = { ...guest, letterMoved: true };
  return true;
}

/** The opening date the guest chose. One the server refuses (already past, say) is left for the writer to pick again. */
async function keepDate(capsule: Capsule, draft: GuestDraft | null): Promise<void> {
  if (capsule.state !== 'draft' || capsule.unlockAt || !draft?.unlockAt) return;
  try {
    await capsulesApi.patch(capsule.id, { unlockAt: draft.unlockAt });
  } catch (err) {
    if (!(err instanceof ApiClientError && err.status >= 400 && err.status < 500)) throw err;
  }
}

export async function claimGuestCapsule(keys: UnlockedKeys): Promise<ClaimOutcome> {
  const session = await loadGuest();
  if (!session?.capsule) return 'nothing';
  const { capsuleId, keyRecord } = session.capsule;
  try {
    const capsuleKey = restoreGuestCapsuleKey(keyRecord, capsuleId);
    const ownerKeyWrap = await ownerWrapFor(keys, capsuleId, capsuleKey);
    const draft = session.capsule.sealed ? null : await readGuestDraft();
    // A refusal can mean an earlier attempt landed and its reply was lost. The read-back below decides.
    const accepted = await guestApi.claim({ guestToken: session.token, wraps: [{ capsuleId, ownerKeyWrap }] }).then(
      () => true,
      () => false,
    );
    const movedAtOnce = accepted ? await moveLetter(keys, session, draft) : null;
    const { capsule } = await capsulesApi.get(capsuleId);
    await openCapsuleKey(keys, capsule.id, capsule.ownerKeyWrap!);
    const moved = movedAtOnce ?? (await moveLetter(keys, session, draft, capsule));
    await keepDate(capsule, draft);
    if (moved) await clearGuest();
    else {
      // The file list belongs to the claimed capsule; only the writing is worth keeping for a new one.
      await saveGuestDraft({ ...draft!, files: {} });
      await forgetGuestSession();
    }
    return 'claimed';
  } catch {
    return 'failed';
  }
}
