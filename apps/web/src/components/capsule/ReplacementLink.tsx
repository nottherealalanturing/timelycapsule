'use client';

import type { Capsule, Recipient } from '@tc/contracts';
import { CUSTOM_LINK_PASSPHRASE_MIN_CODE_POINTS } from '@tc/crypto/v2';
import { Button, Dialog, Input } from '@tc/ui-web';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiClientError, keysApi, recipientsApi } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { recoverRecipientLink, WrongPassphraseError } from '../../lib/link-recovery';
import { deviceStore } from '../../lib/v2/device-store';
import { SharePanel } from '../composer/SharePanel';

/**
 * Replacement link for a recipient who has not opened yet (F1 Phase 0b).
 *
 * The password is asked for every time, even when the key is already unlocked in this session: this
 * step hands out the key to the capsule, so it is not left to a cached unlock. The finished link lives
 * only in this component's state, shown once; it is dropped when the owner is done, cancels, or leaves
 * the page. No storage, logging or telemetry, and no key ever goes to the server: do not add any.
 */
export function ReplacementLink({
  capsule,
  recipient,
  senderName,
}: {
  capsule: Pick<Capsule, 'id' | 'ownerKeyWrap' | 'seals'>;
  recipient: Recipient;
  senderName: string;
}) {
  const { user } = useAuth();
  const [step, setStep] = useState<'closed' | 'password' | 'link'>('closed');
  const [password, setPassword] = useState('');
  // A capsule that needs a passphrase needs it in the new link too: it is never saved anywhere.
  const needsPhrase = capsule.seals.some((s) => s.type === 'passphrase');
  const [phrase, setPhrase] = useState('');
  const [hint, setHint] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);

  const label = recipient.displayName || recipient.email || recipient.phone || 'this recipient';

  function reset() {
    setPassword('');
    setPhrase('');
    setError(null);
    setLink(null);
    setStep('closed');
  }

  // Leaving the page drops everything with the component; this also covers a re-render that unmounts it.
  useEffect(() => () => {
    setLink(null);
    setPassword('');
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user || !capsule.ownerKeyWrap) return;
    setError(null);
    setBusy(true);
    try {
      const made = await recoverRecipientLink({
        userId: user.id,
        devicePassphrase: password,
        store: deviceStore,
        keys: keysApi,
        capsuleId: capsule.id,
        recipientId: recipient.id,
        ownerKeyWrap: capsule.ownerKeyWrap,
        linkPassphrase: needsPhrase ? { passphrase: phrase, kind: 2, hint } : null,
        origin: window.location.origin,
        requestNewToken: async () => (await recipientsApi.newLink(capsule.id, recipient.id)).accessToken,
      });
      setPassword('');
      setLink(made);
      setStep('link');
    } catch (err) {
      if (err instanceof WrongPassphraseError) setError('That device passphrase does not open your capsules. Nothing was changed.');
      else if (err instanceof ApiClientError) setError(err.message);
      else setError('Could not make a replacement link. Nothing was changed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setStep('password')} data-testid="replace-link">
        Get a replacement link
      </Button>
      <Dialog
        open={step === 'password'}
        onOpenChange={(o) => {
          if (!o) reset();
        }}
        title={`New link for ${label}`}
        description="Their current link will stop working the moment this is made."
      >
        <form onSubmit={onSubmit} className="flex flex-col gap-4" data-testid="replace-link-form">
          <p className="text-[length:var(--text-body-s)] text-secondary">
            Use this if {label} lost their link. We make a new link for them here, in your browser, with your key.
            Anyone holding the old link, including {label}, can no longer open the capsule with it, so send the new
            one to them yourself. If they have already opened the capsule, a new link is not possible.
          </p>
          <Input
            label="Your device passphrase"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {needsPhrase ? (
            <>
              <Input
                label={`Their passphrase, new or the same (at least ${CUSTOM_LINK_PASSPHRASE_MIN_CODE_POINTS} characters)`}
                type="password"
                autoComplete="off"
                required
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
              />
              <Input label="A hint, shown to them" maxLength={60} required value={hint} onChange={(e) => setHint(e.target.value)} />
            </>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-[var(--color-danger)]">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={reset}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Replace their link
            </Button>
          </div>
        </form>
      </Dialog>
      <SharePanel
        open={step === 'link' && link !== null}
        items={link ? [{ recipientId: recipient.id, label, link }] : []}
        senderName={senderName}
        onDone={reset}
        title={`Their new link`}
        description="The old link no longer works."
        intro="This link holds the key to the capsule. It stays in this browser: we never see it and cannot show it again once you leave this step. Send it to them yourself. You can come back and make another any time before they open it."
        doneLabel="I have the link"
      />
    </>
  );
}
