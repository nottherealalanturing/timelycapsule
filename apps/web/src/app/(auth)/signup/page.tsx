'use client';

import { Button, Checkbox, Input, PasswordStrengthMeter } from '@tc/ui-web';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { GoogleSignInButton } from '../../../components/GoogleSignInButton';
import { ApiClientError } from '../../../lib/api-client';
import { useAuth } from '../../../lib/auth-context';
import { KeyGate } from '../../../components/KeyGate';
import { creationBlocker, useProtocol } from '../../../lib/v2/protocol';

export default function SignupPage() {
  const { signup, googleOAuth } = useAuth();
  const protocol = useProtocol();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Set once the account exists: keys are made next, then on to `next`.
  const [next, setNext] = useState<'/verify' | '/home' | null>(null);
  const blocker = protocol.isLoading ? null : creationBlocker(protocol.data);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await signup({ email, password, displayName });
      setNext('/verify');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogle(idToken: string) {
    setError(null);
    try {
      await googleOAuth(idToken);
      setNext('/home');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Something went wrong. Please try again.');
    }
  }

  if (next) {
    return (
      <KeyGate>
        <Onward to={next} />
      </KeyGate>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[length:var(--text-title)] leading-[var(--lh-heading)] text-foreground">Create your account</h1>

      <GoogleSignInButton onCredential={handleGoogle} />

      <div className="flex items-center gap-3 text-[length:var(--text-caption)] text-secondary" role="separator">
        <div className="h-px flex-1 bg-[var(--color-rule)]" />
        or
        <div className="h-px flex-1 bg-[var(--color-rule)]" />
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <Input
          label="Name"
          type="text"
          autoComplete="name"
          required
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <div className="flex flex-col gap-2">
          <Input
            label="Password"
            type="password"
            autoComplete="new-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <PasswordStrengthMeter password={password} />
        </div>

        <Checkbox
          required
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
          label="I agree to the Terms of Service and Privacy Policy."
        />

        {error ? (
          <p role="alert" className="text-[length:var(--text-body-s)] text-[var(--color-danger)]">
            {error}
          </p>
        ) : null}

        {blocker ? <p className="text-[length:var(--text-body-s)] text-secondary">{blocker}</p> : null}

        <Button type="submit" fullWidth loading={loading} disabled={!agreed || Boolean(blocker) || protocol.isLoading}>
          Create account
        </Button>
      </form>

      <p className="text-center text-[length:var(--text-body-s)] text-secondary">
        Already have an account?{' '}
        <Link href="/login" className="font-medium text-foreground underline underline-offset-2">
          Log in
        </Link>
      </p>
    </div>
  );
}

/** Rendered by `KeyGate` once the new account's keys exist. */
function Onward({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => {
    router.push(to);
  }, [router, to]);
  return null;
}
