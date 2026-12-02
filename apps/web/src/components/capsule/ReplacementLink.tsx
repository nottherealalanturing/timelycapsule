'use client';

import type { Capsule, Recipient } from '@tc/contracts';
import { Button, Dialog, Input } from '@tc/ui-web';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiClientError, recipientsApi } from '../../lib/api-client';
import { useAuth } from '../../lib/auth-context';
import { recoverRecipientLink, WrongPasswordError } from '../../lib/link-recovery';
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
  capsule: Pick<Capsule, 'id' | 'ownerKeyWrap'>;
  recipient: Recipient;
  senderName: string;
}) {
  const { user } = useAuth();
  const [step, setStep] = useState<'closed' | 'password' | 'link'>('closed');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);

  const label = recipient.displayName || recipient.email || recipient.phone || 'this recipient';

  function reset() {
    setPassword('');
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
    if (!user?.masterKeyWrap || !capsule.ownerKeyWrap) return;
    setError(null);
    setBusy(true);
    try {
      const made = await recoverRecipientLink({
        masterKeyWrap: user.masterKeyWrap,
        password,
        ownerKeyWrap: capsule.ownerKeyWrap,
        origin: window.location.origin,
        requestNewToken: async () => (await recipientsApi.newLink(capsule.id, recipient.id)).accessToken,
      });
      setPassword('');
      setLink(made);
      setStep('link');
    } catch (err) {
      if (err instanceof WrongPasswordError) setError('That password does not open your capsules. Nothing was changed.');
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
            label="Your password"
            type="password"
            autoComplete="current-password"
            autoFocus
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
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
