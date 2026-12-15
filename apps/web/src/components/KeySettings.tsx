'use client';

import type { UnlockedKeys } from '@tc/crypto/v2';
import { parseRecoveryKey } from '@tc/crypto/v2';
import { Button, Input, OtpInput, useToast } from '@tc/ui-web';
import { useState, type FormEvent } from 'react';
import { ApiClientError, keysApi } from '../lib/api-client';
import { useKeys } from '../lib/keys-context';
import { commitChange, prepareChange, type StagedChange } from '../lib/v2/account-keys';
import { deviceStore } from '../lib/v2/device-store';
import { GoogleSignInButton } from './GoogleSignInButton';
import { KeyGate } from './KeyGate';
import { RecoveryKit } from './RecoveryKit';

/** Replacing the recovery key or the signing key, and forgetting this device. */
export function KeySettings() {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-secondary">Replace your recovery key or your signing key, or remove your key from this browser.</p>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Manage keys
        </Button>
      </div>
    );
  }
  return (
    <KeyGate>
      <Manage />
    </KeyGate>
  );
}

function Manage() {
  const { keys, setKeys, clearKeys } = useKeys();
  const { show } = useToast();
  const [staged, setStaged] = useState<StagedChange | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (keys?.kind !== 'v2') return null;

  async function begin(kind: 'recovery-key' | 'signing-key') {
    setBusy(true);
    setError(null);
    try {
      const next = await prepareChange(keysApi, keys as UnlockedKeys, kind);
      await keysApi.emailCode();
      setStaged(next);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not start. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  if (staged) {
    return (
      <ConfirmChange
        keys={keys}
        staged={staged}
        onCancel={() => setStaged(null)}
        onDone={(next) => {
          setKeys(next);
          setStaged(null);
          show('Your keys were changed.');
        }}
      />
    );
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-secondary">
        A new recovery key replaces the old one for new devices. A copy someone already made of your old key and data
        still works on that copy. We email you a code to confirm either change.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" loading={busy} onClick={() => void begin('recovery-key')}>
          New recovery key
        </Button>
        <Button variant="secondary" loading={busy} onClick={() => void begin('signing-key')}>
          New signing key
        </Button>
        <Button
          variant="ghost"
          onClick={async () => {
            await deviceStore.remove(keys.userId);
            clearKeys();
            show('Removed. You will need your recovery key on this browser next time.');
          }}
        >
          Forget this device
        </Button>
      </div>
      {error ? <p className="text-sm text-[var(--color-danger)]">{error}</p> : null}
    </div>
  );
}

function ConfirmChange({ keys, staged, onCancel, onDone }: { keys: UnlockedKeys; staged: StagedChange; onCancel: () => void; onDone: (keys: UnlockedKeys) => void }) {
  const [retyped, setRetyped] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [useGoogle, setUseGoogle] = useState(false);

  function retypedKey(): string | null {
    if (!staged.recoveryText) return null;
    try {
      if (parseRecoveryKey(retyped).join() !== parseRecoveryKey(staged.recoveryText).join()) throw new Error();
    } catch {
      throw new Error('mismatch');
    }
    return retyped;
  }

  async function commit(reauth: { password: string } | { googleIdToken: string }) {
    setBusy(true);
    setError(null);
    try {
      onDone(await commitChange(keysApi, keys, staged, reauth, code, retypedKey()));
    } catch (err) {
      if (err instanceof Error && err.message === 'mismatch') setError('That is not the new recovery key shown above.');
      else if (err instanceof ApiClientError) setError(`${err.message} Nothing was changed.`);
      else setError('That did not work. Nothing was changed. Cancel and start again.');
    } finally {
      setBusy(false);
    }
  }

  const ready = code.length === 6 && (!staged.recoveryText || retyped.length > 0);

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void commit({ password });
      }}
    >
      {staged.recoveryText ? (
        <>
          <p className="text-sm text-secondary">Save this new recovery key, then type it below. The old one stops working when you confirm.</p>
          <RecoveryKit code={staged.recoveryText} />
          <Input label="Type the new recovery key" autoComplete="off" spellCheck={false} value={retyped} onChange={(e) => setRetyped(e.target.value)} />
        </>
      ) : null}
      <p className="text-sm text-secondary">Enter the code we just emailed you.</p>
      <OtpInput value={code} onChange={setCode} />
      {useGoogle ? (
        ready ? (
          <GoogleSignInButton nonce={staged.nonce} onCredential={(googleIdToken) => void commit({ googleIdToken })} />
        ) : (
          <p className="text-sm text-secondary">Fill in the fields above to continue with Google.</p>
        )
      ) : (
        <Input label="Your sign-in password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      )}
      {error ? (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {useGoogle ? null : (
          <Button type="submit" loading={busy} disabled={!ready || !password}>
            Confirm change
          </Button>
        )}
        {process.env.NEXT_PUBLIC_GOOGLE_OAUTH_WEB_CLIENT_ID ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => setUseGoogle((v) => !v)}
          >
            {useGoogle ? 'Use my password instead' : 'I sign in with Google'}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
