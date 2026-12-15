'use client';

import { unwrapMasterKeyWithPassword } from '@tc/crypto';
import { newPassphraseProblem, parseRecoveryKey, DEVICE_PASSPHRASE_MIN_CODE_POINTS, type NewKeyset, type UnlockedKeys } from '@tc/crypto/v2';
import { Button, Dialog, Input } from '@tc/ui-web';
import Link from 'next/link';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { keysApi } from '../lib/api-client';
import { useAuth } from '../lib/auth-context';
import { useKeys } from '../lib/keys-context';
import { prepareKeys, registerKeys, unlockOnDevice, unlockWithRecoveryKey } from '../lib/v2/account-keys';
import { accountKind } from '../lib/v2/account-kind';
import { deviceStore, isMarkedNewFormat } from '../lib/v2/device-store';
import { claimGuestCapsule } from '../lib/v2/guest-claim';
import { creationBlocker, useProtocol } from '../lib/v2/protocol';
import { RecoveryKit } from './RecoveryKit';

export const LEGACY_READ_ONLY =
  'This account uses TimelyCapsule’s older encryption. What you have stays readable and is delivered as planned, but it can’t be changed, and new capsules need a new account.';

/**
 * Gives its children the account's keys, setting them up or unlocking them first. `forWriting` also stops accounts
 * and server states that may not create or change anything.
 */
export function KeyGate({ children, forWriting = false }: { children: ReactNode; forWriting?: boolean }) {
  const { user } = useAuth();
  const { keys } = useKeys();
  const protocol = useProtocol();
  if (!user) return null;

  const kind = accountKind(user, isMarkedNewFormat(user.id));
  if (kind === 'refused') {
    return (
      <Notice title="This doesn’t add up">
        This device knows your account uses the new encryption, but the server says otherwise. Nothing has been
        changed or sent. Please don’t enter your password or recovery key, and contact us.
      </Notice>
    );
  }
  const ready = keys && keys.userId === user.id && (keys.kind === 'v2') === (kind === 'v2' || kind === 'none');

  if (forWriting) {
    if (kind === 'legacy') return <Notice title="Read only">{LEGACY_READ_ONLY}</Notice>;
    if (protocol.isLoading) return <p className="px-6 py-10 text-secondary">Checking with the server.</p>;
    const blocker = creationBlocker(protocol.data);
    if (blocker) return <Notice title="Not right now">{blocker}</Notice>;
  }
  if (ready) return <>{children}</>;
  if (kind === 'legacy') return <LegacyUnlock userId={user.id} wrap={user.masterKeyWrap} />;
  if (kind === 'v2') return <DeviceUnlock userId={user.id} />;
  if (protocol.isLoading) return <p className="px-6 py-10 text-secondary">Checking with the server.</p>;
  const blocker = creationBlocker(protocol.data);
  return blocker ? <Notice title="Not right now">{blocker}</Notice> : <KeySetup userId={user.id} />;
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-start gap-4 px-6 py-16">
      <h2 className="text-lg text-foreground">{title}</h2>
      <p className="text-[length:var(--text-body-s)] text-secondary">{children}</p>
      <Link href="/home" className="text-[length:var(--text-body-s)] underline">
        Back to your capsules
      </Link>
    </div>
  );
}

function Shell({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={() => {}} title={title} description={description}>
      {children}
      <Link href="/home" className="mt-4 block text-center text-[length:var(--text-caption)] text-secondary underline">
        Not now
      </Link>
    </Dialog>
  );
}

const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="text-sm text-[var(--color-danger)]">
      {text}
    </p>
  ) : null;

/** Runs one submit at a time and states a failure without ever echoing what was typed. */
function useSubmit(action: () => Promise<void>, explain: (err: unknown) => string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, onSubmit };
}

/** Keys in memory, then this device's guest capsule, if it has one, moves into the account. */
function useAccept() {
  const { setKeys } = useKeys();
  return (keys: UnlockedKeys) => {
    setKeys(keys);
    void claimGuestCapsule(keys);
  };
}

function PassphraseFields({ value, onChange, again, onAgain }: { value: string; onChange: (v: string) => void; again: string; onAgain: (v: string) => void }) {
  return (
    <>
      <p className="text-[length:var(--text-body-s)] text-secondary">
        Choose a passphrase for this device. You’ll type it to open your capsules here. It is not your sign-in
        password and it never leaves this browser. At least {DEVICE_PASSPHRASE_MIN_CODE_POINTS} characters.
      </p>
      <Input label="Device passphrase" type="password" autoComplete="new-password" required value={value} onChange={(e) => onChange(e.target.value)} />
      <Input label="Type it again" type="password" autoComplete="new-password" required value={again} onChange={(e) => onAgain(e.target.value)} />
    </>
  );
}

const passphraseProblem = (value: string, again: string): string | null =>
  newPassphraseProblem(value, DEVICE_PASSPHRASE_MIN_CODE_POINTS) ?? (value !== again ? 'The two passphrases are different.' : null);

class Stated extends Error {}
const stated = (fallback: string) => (err: unknown) => (err instanceof Stated ? err.message : fallback);

function sameRecoveryKey(a: string, b: string): boolean {
  try {
    return parseRecoveryKey(a).join() === parseRecoveryKey(b).join();
  } catch {
    return false;
  }
}

function KeySetup({ userId }: { userId: string }) {
  const accept = useAccept();
  const { user, setUser } = useAuth();
  const [made, setMade] = useState<NewKeyset | null>(null);
  const [step, setStep] = useState<'save' | 'passphrase'>('save');
  const [typed, setTyped] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');

  const confirm = useSubmit(async () => {
    if (!sameRecoveryKey(typed, made!.recoveryText)) throw new Stated('That is not the key shown above. Check it and try again.');
    setStep('passphrase');
  }, stated('Something went wrong.'));

  const register = useSubmit(async () => {
    const problem = passphraseProblem(passphrase, again);
    if (problem) throw new Stated(problem);
    try {
      const keys = await registerKeys(keysApi, deviceStore, userId, made!, passphrase);
      // The account is on the new format from this moment; said here so that no render sees the old record.
      if (user) setUser({ ...user, cryptoVersion: 'v2', masterKeyWrap: null });
      accept(keys);
    } catch (err) {
      // The challenge behind these keys is single use. Start again with fresh keys: none were stored.
      setMade(null);
      setStep('save');
      setTyped('');
      throw err;
    }
  }, stated('Your keys were not set up. Nothing was stored; please try again.'));

  const start = useSubmit(async () => setMade(await prepareKeys(keysApi)), stated('Could not start. Check your connection and try again.'));

  if (!made) {
    return (
      <Shell
        title="Set up your encryption"
        description="Your capsules are encrypted on your device. First we make your keys here, and you save a recovery key."
      >
        <form onSubmit={start.onSubmit} className="flex flex-col gap-4">
          <Problem text={register.error ?? start.error} />
          <Button type="submit" fullWidth loading={start.busy}>
            Make my keys
          </Button>
        </form>
      </Shell>
    );
  }

  if (step === 'save') {
    return (
      <Shell title="Save your recovery key">
        <form onSubmit={confirm.onSubmit} className="flex flex-col gap-4">
          <p className="text-[length:var(--text-body-s)] text-secondary">
            This is the only way back to your capsules on a new device. We never see it and cannot reset it. Save it
            in a password manager or print it, then type or paste it below.
          </p>
          <RecoveryKit code={made.recoveryText} />
          <Input label="Your recovery key" autoComplete="off" spellCheck={false} required value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Problem text={confirm.error} />
          <Button type="submit" fullWidth>
            I’ve saved it
          </Button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell title="Protect this device">
      <form onSubmit={register.onSubmit} className="flex flex-col gap-4">
        <PassphraseFields value={passphrase} onChange={setPassphrase} again={again} onAgain={setAgain} />
        <Problem text={register.error} />
        <Button type="submit" fullWidth loading={register.busy}>
          Finish
        </Button>
      </form>
    </Shell>
  );
}

function DeviceUnlock({ userId }: { userId: string }) {
  const accept = useAccept();
  const [hasRecord, setHasRecord] = useState<boolean | null>(null);
  const [useRecovery, setUseRecovery] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [recovery, setRecovery] = useState('');

  useEffect(() => {
    let live = true;
    deviceStore
      .load(userId)
      .then((r) => live && setHasRecord(Boolean(r)))
      .catch(() => live && setHasRecord(false));
    return () => {
      live = false;
    };
  }, [userId]);

  const unlock = useSubmit(
    async () => accept(await unlockOnDevice(keysApi, deviceStore, userId, passphrase)),
    stated('That passphrase did not open your keys on this device. If you have forgotten it, use your recovery key.'),
  );

  const recover = useSubmit(async () => {
    const problem = passphraseProblem(passphrase, again);
    if (problem) throw new Stated(problem);
    accept(await unlockWithRecoveryKey(keysApi, deviceStore, userId, recovery, passphrase));
  }, stated('That recovery key does not open this account. Nothing was changed.'));

  if (hasRecord === null) return null;

  if (hasRecord && !useRecovery) {
    return (
      <Shell title="Unlock your capsules" description="Enter this device’s passphrase. It is never sent to us.">
        <form onSubmit={unlock.onSubmit} className="flex flex-col gap-4">
          <Input label="Device passphrase" type="password" autoComplete="current-password" autoFocus required value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
          <Problem text={unlock.error} />
          <Button type="submit" fullWidth loading={unlock.busy}>
            Unlock
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setUseRecovery(true);
              setPassphrase('');
            }}
          >
            Use my recovery key
          </Button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell title="Open your account on this device" description="Enter the recovery key you saved. It stays in this browser.">
      <form onSubmit={recover.onSubmit} className="flex flex-col gap-4">
        <Input label="Recovery key" autoComplete="off" spellCheck={false} required value={recovery} onChange={(e) => setRecovery(e.target.value)} />
        <PassphraseFields value={passphrase} onChange={setPassphrase} again={again} onAgain={setAgain} />
        <Problem text={recover.error} />
        <Button type="submit" fullWidth loading={recover.busy}>
          Open
        </Button>
      </form>
    </Shell>
  );
}

function LegacyUnlock({ userId, wrap }: { userId: string; wrap: string | null }) {
  const { setKeys } = useKeys();
  const [password, setPassword] = useState('');
  const unlock = useSubmit(async () => {
    const masterKey = await unwrapMasterKeyWithPassword(wrap!, password);
    setKeys({ kind: 'legacy', userId, masterKey });
  }, stated('That password does not open your capsules.'));

  return (
    <Shell title="Unlock your capsules" description="Enter your password to read your capsules. It is used only in this browser.">
      <form onSubmit={unlock.onSubmit} className="flex flex-col gap-4">
        <Input label="Password" type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
        <Problem text={unlock.error} />
        <Button type="submit" fullWidth loading={unlock.busy} disabled={!wrap}>
          Unlock
        </Button>
      </form>
    </Shell>
  );
}
