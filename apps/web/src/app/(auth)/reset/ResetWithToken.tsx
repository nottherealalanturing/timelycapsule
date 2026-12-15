'use client';

import { Button, Checkbox, Input } from '@tc/ui-web';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiClientError, authApi } from '../../../lib/api-client';
import { PasswordResetError, passwordProblem, resetWithoutRecoveryCode, resetWithRecoveryCode } from '../../../lib/password-reset';

function message(err: unknown): string {
  if (err instanceof PasswordResetError) {
    if (err.problem === 'wrong_recovery_code') return 'That recovery code does not match this account. Check it and try again. Nothing has been changed.';
    if (err.problem === 'no_recovery_kit') return 'There is no recovery code on file for this account. Use the option below.';
  }
  if (err instanceof ApiClientError) {
    if (err.code === 'invalid_or_expired_code') return 'This reset link is invalid or has expired.';
    if (err.code === 'rate_limited') return 'Too many attempts. Please wait a few minutes and try again.';
  }
  return 'We could not reset your password just now. Nothing has been changed. Please try again.';
}

export function ResetWithToken({ token }: { token: string }) {
  const router = useRouter();
  const [withoutCode, setWithoutCode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Null until known. Only an older account keeps a key under its password; for any other, a reset touches no key.
  const [keyOnPassword, setKeyOnPassword] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    authApi
      .getResetRecoveryKey(token)
      .then((res) => live && setKeyOnPassword(res.recoveryKeyWrap !== null))
      // The form below still works, and explains itself, if this could not be asked.
      .catch(() => live && setKeyOnPassword(true));
    return () => {
      live = false;
    };
  }, [token]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const weak = passwordProblem(newPassword);
    if (weak) {
      setError(weak);
      return;
    }
    setLoading(true);
    try {
      if (keyOnPassword === false) {
        await authApi.resetPassword({ token, newPassword });
      } else if (withoutCode) {
        await resetWithoutRecoveryCode(authApi, { token, newPassword, acknowledgedLoss: acknowledged });
      } else {
        await resetWithRecoveryCode(authApi, { token, recoveryCode, newPassword });
      }
      router.push('/login');
    } catch (err) {
      setError(message(err));
    } finally {
      setLoading(false);
    }
  }

  function switchMode(next: boolean) {
    setWithoutCode(next);
    setAcknowledged(false);
    setError(null);
  }

  if (keyOnPassword === false) {
    return (
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <h1 className="text-[length:var(--text-title)] leading-[var(--lh-heading)] text-foreground">Set a new password</h1>
        <p className="text-[length:var(--text-body-s)] text-secondary">
          This changes how you sign in. It does not touch your encryption keys or your capsules.
        </p>
        <Input label="New password" type="password" autoComplete="new-password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        {error ? (
          <p role="alert" className="text-[length:var(--text-body-s)] text-[var(--color-danger)]">
            {error}
          </p>
        ) : null}
        <Button type="submit" fullWidth loading={loading} disabled={!newPassword}>
          Reset password
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[length:var(--text-title)] leading-[var(--lh-heading)] text-foreground">
        {withoutCode ? 'Reset without your recovery code' : 'Set a new password'}
      </h1>

      {withoutCode ? (
        <div className="flex flex-col gap-3 text-[length:var(--text-body-s)] text-secondary">
          <p className="font-medium text-[var(--color-danger)]">
            If you have written capsules, this reset will leave them locked.
          </p>
          <p>
            Your capsules are encrypted with a key that only your old password or your recovery code can open. We do
            not have a copy, so we cannot open it for you.
          </p>
          <ul className="list-disc pl-5">
            <li>You will be able to sign in with the new password.</li>
            <li>You will not be able to open capsules you wrote before.</li>
            <li>You will not be able to write new capsules on this account.</li>
          </ul>
          <p>
            Nothing is deleted. If you find your recovery code later, choose “Forgot password?” again and enter it to
            get your capsules back. If you signed up with Google and never created a password, you have nothing locked.
          </p>
        </div>
      ) : (
        <p className="text-[length:var(--text-body-s)] text-secondary">
          Enter the recovery code you saved when you created your account. It is used only in this browser, to keep your
          capsules openable with your new password.
        </p>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        {withoutCode ? null : (
          <Input
            label="Recovery code"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            required
            value={recoveryCode}
            onChange={(e) => setRecoveryCode(e.target.value)}
          />
        )}
        <Input
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
        {withoutCode ? (
          <Checkbox
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            label="I understand that my existing capsules will stay locked and I cannot write new ones unless I recover with my code."
          />
        ) : null}
        {error ? (
          <p role="alert" className="text-[length:var(--text-body-s)] text-[var(--color-danger)]">
            {error}
          </p>
        ) : null}
        <Button type="submit" fullWidth loading={loading} disabled={withoutCode ? !acknowledged : !recoveryCode.trim()}>
          {withoutCode ? 'Reset password anyway' : 'Reset password'}
        </Button>
      </form>

      <button
        type="button"
        onClick={() => switchMode(!withoutCode)}
        className="motion-instant text-[length:var(--text-body-s)] text-secondary underline underline-offset-2 hover:text-foreground"
      >
        {withoutCode ? 'I have my recovery code' : 'I don’t have my recovery code'}
      </button>
    </div>
  );
}
