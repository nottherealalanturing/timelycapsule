'use client';

import type { DeletionPreviewItem } from '@tc/contracts';
import { Button, Input, useToast } from '@tc/ui-web';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiClientError, settingsApi } from '../../../../lib/api-client';
import { useAuth } from '../../../../lib/auth-context';
import { GoogleSignInButton } from '../../../../components/GoogleSignInButton';
import { capsuleName } from '../../../../components/capsule/CapsuleRow';

function ExportSection() {
  const { show } = useToast();
  const [requested, setRequested] = useState(false);

  const mutation = useMutation({
    mutationFn: () => settingsApi.requestExport(),
    onSuccess: () => setRequested(true),
    onError: (err) => show(err instanceof ApiClientError ? err.message : 'Something went wrong', { variant: 'danger' }),
  });

  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-[var(--font-display)] text-lg text-foreground">Export your data</h2>
      <p className="text-sm text-secondary">
        We&apos;ll build a zip of everything you own — encrypted contents plus a metadata file — and email you a
        download link. It can take a few minutes.
      </p>
      {requested ? (
        <p className="text-sm text-foreground">Started — check your email in a few minutes.</p>
      ) : (
        <Button variant="secondary" loading={mutation.isPending} onClick={() => mutation.mutate()} className="w-fit">
          Request export
        </Button>
      )}
    </section>
  );
}

type DeleteStep = 'idle' | 'password' | 'review' | 'done';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

function DeleteAccountSection() {
  const { logout, user } = useAuth();
  const googleOnly = user?.hasPassword === false;
  const [step, setStep] = useState<DeleteStep>('idle');
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [nonce, setNonce] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [scheduledFor, setScheduledFor] = useState<string | null>(null);

  const previewQuery = useQuery({
    queryKey: ['deletion-preview'],
    queryFn: () => settingsApi.getDeletionPreview(),
    enabled: step === 'review',
  });
  const kept: DeletionPreviewItem[] = previewQuery.data?.kept ?? [];
  const deletedCount = previewQuery.data?.deletedCount ?? 0;

  const deleteMutation = useMutation({
    mutationFn: () => settingsApi.deleteAccount(googleOnly ? { googleIdToken: googleToken ?? '' } : { password }),
    onSuccess: (data) => {
      setScheduledFor(data.scheduledFor);
      setStep('done');
    },
    onError: (err) => {
      setError(err instanceof ApiClientError ? err.message : 'Something went wrong');
      if (err instanceof ApiClientError && err.status === 401) setStep('idle');
    },
  });

  if (step === 'done') {
    return (
      <section className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--color-danger)]/40 p-4">
        <h2 className="font-[var(--font-display)] text-lg text-foreground">Account deletion scheduled</h2>
        <p className="text-sm text-secondary">
          Your account is now disabled and will be permanently deleted on {scheduledFor ? formatDate(scheduledFor) : 'the date in 30 days'}.
          To cancel, sign in again before then.
        </p>
        <Button variant="secondary" onClick={() => void logout()} className="w-fit">
          Log out
        </Button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--color-danger)]/40 p-4">
      <h2 className="font-[var(--font-display)] text-lg text-[var(--color-danger)]">Danger zone</h2>

      {step === 'idle' ? (
        <>
          <p className="text-sm text-secondary">
            Deleting your account takes 30 days. Your account is disabled straight away, and signing in again before the
            30 days are up cancels it.
          </p>
          <Button
            variant="destructive"
            onClick={() => {
              setStep('password');
              if (googleOnly) void settingsApi.getDeletionNonce().then((r) => setNonce(r.nonce), () => setError('Could not start. Try again.'));
            }}
            className="w-fit"
          >
            Delete account
          </Button>
        </>
      ) : step === 'password' && googleOnly ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-secondary">You sign in with Google. Confirm it is you with Google to continue.</p>
          {nonce ? (
            <GoogleSignInButton
              nonce={nonce}
              onCredential={(token) => {
                setGoogleToken(token);
                setError(null);
                setStep('review');
              }}
            />
          ) : null}
          {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}
          <Button type="button" variant="ghost" onClick={() => setStep('idle')} className="w-fit">
            Cancel
          </Button>
        </div>
      ) : step === 'password' ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            setStep('review');
          }}
        >
          <p className="text-sm text-secondary">Confirm your password to continue.</p>
          <Input label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}
          <div className="flex gap-2">
            <Button type="submit" variant="destructive" disabled={!password}>
              Continue
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStep('idle')}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-secondary">Here is what happens to your capsules when the 30 days are over.</p>
          {previewQuery.isLoading ? <p className="text-sm text-secondary">Checking…</p> : null}
          {kept.length > 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-foreground">
                These stay sealed and are still delivered ({kept.length}). They will no longer have your name on them, and
                you will not get notices about them (and none from the moment you ask to delete). People can still read replies already sent, but can no longer send
                new ones.
              </p>
              {kept.map((capsule) => (
                <div key={capsule.id} className="rounded-[var(--radius-input)] border border-[var(--color-rule)] p-3">
                  <p className="text-sm font-medium text-foreground">{capsuleName(capsule).label}</p>
                  <p className="text-sm text-secondary">{capsule.recipientCount} recipient(s)</p>
                </div>
              ))}
            </div>
          ) : null}
          {deletedCount > 0 ? (
            <p className="text-sm text-foreground">
              {deletedCount} other {deletedCount === 1 ? 'capsule' : 'capsules'} (drafts and the trash) will be deleted with their files.
            </p>
          ) : null}
          <p className="text-sm text-secondary">
            Your profile, password, keys, sign-ins and notifications are erased. Your recovery key will no longer work.
          </p>
          {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}
          <div className="flex gap-2">
            <Button variant="destructive" loading={deleteMutation.isPending} onClick={() => deleteMutation.mutate()}>
              Delete my account
            </Button>
            <Button variant="ghost" onClick={() => setStep('idle')}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

export default function DataSettingsPage() {
  return (
    <div className="flex max-w-lg flex-col gap-10">
      <ExportSection />
      <DeleteAccountSection />
    </div>
  );
}
