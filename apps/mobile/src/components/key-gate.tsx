import { unwrapMasterKeyWithPassword } from '@tc/crypto';
import {
  DEVICE_PASSPHRASE_MIN_CODE_POINTS,
  newPassphraseProblem,
  parseRecoveryKey,
  type NewKeyset,
  type UnlockedKeys,
} from '@tc/crypto/v2';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { keysApi } from '../lib/api-client';
import { useAuth } from '../lib/auth-context';
import { useKeys } from '../lib/keys-context';
import { colors, fontSize, radius, space } from '../lib/tokens';
import { accountKind } from '../lib/v2/account-kind';
import { prepareKeys, registerKeys, unlockOnDevice, unlockWithRecoveryKey } from '../lib/v2/account-keys';
import { deviceStore, hasSeenNewFormat } from '../lib/v2/device-store';
import { claimGuestCapsule } from '../lib/v2/guest-claim';
import { useCreationBlocker } from '../lib/v2/protocol';
import { Body, Button, Field, Problem, Screen, Stated, useSubmit } from './form';
import { LoadingState } from './loading-state';

const LEGACY_NOTE =
  'This account uses older encryption. You can read what it holds. New capsules cannot be written with it.';

/**
 * Stands between a signed-in person and their content until this phone holds their keys: set them up, open them with
 * the device passphrase or the recovery key, or (an older account) read with the password.
 */
export function KeyGate({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { keys } = useKeys();
  const [seen, setSeen] = useState<{ userId: string; value: boolean } | null>(null);
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    let live = true;
    void hasSeenNewFormat(userId).then((value) => live && setSeen({ userId, value }));
    return () => {
      live = false;
    };
  }, [userId]);

  if (!user) return null;
  if (keys && keys.userId === user.id) return <>{children}</>;
  if (seen?.userId !== user.id) return <LoadingState message="Loading…" />;

  const kind = accountKind(user, seen.value);
  const signOut = <Button quiet label="Sign out" onPress={() => void logout()} />;
  if (kind === 'legacy') return <LegacyUnlock userId={user.id} wrap={user.masterKeyWrap ?? null}>{signOut}</LegacyUnlock>;
  if (kind === 'v2') return <DeviceUnlock userId={user.id}>{signOut}</DeviceUnlock>;
  if (kind === 'none') return <KeySetup userId={user.id}>{signOut}</KeySetup>;
  return (
    <Screen title="Not right now" description="The server’s description of this account does not match what this phone has seen. Nothing was changed.">
      {signOut}
    </Screen>
  );
}

/**
 * This phone's guest capsule, if it has one, moves into the account, and only then are the keys put in memory: that
 * is what lets the capsule list open, so it never loads before the capsule is there. A claim that fails is not fatal.
 */
function useAccept() {
  const { setKeys } = useKeys();
  return async (keys: UnlockedKeys) => {
    await claimGuestCapsule(keys);
    setKeys(keys);
  };
}

function PassphraseFields({ value, onChange, again, onAgain }: { value: string; onChange: (v: string) => void; again: string; onAgain: (v: string) => void }) {
  return (
    <>
      <Body>
        Choose a passphrase for this phone. You’ll type it to open your capsules here. It is not your sign-in password
        and it never leaves this phone. At least {DEVICE_PASSPHRASE_MIN_CODE_POINTS} characters.
      </Body>
      <Field label="Device passphrase" secureTextEntry autoComplete="new-password" value={value} onChangeText={onChange} />
      <Field label="Type it again" secureTextEntry autoComplete="new-password" value={again} onChangeText={onAgain} />
    </>
  );
}

export const passphraseProblem = (value: string, again: string): string | null =>
  newPassphraseProblem(value, DEVICE_PASSPHRASE_MIN_CODE_POINTS) ?? (value !== again ? 'The two passphrases are different.' : null);

export function sameRecoveryKey(a: string, b: string): boolean {
  try {
    return parseRecoveryKey(a).join() === parseRecoveryKey(b).join();
  } catch {
    return false;
  }
}

export function RecoveryKeyText({ code }: { code: string }) {
  return (
    <Text style={styles.code} selectable accessibilityLabel="Recovery key">
      {code}
    </Text>
  );
}

function KeySetup({ userId, children }: { userId: string; children: ReactNode }) {
  const accept = useAccept();
  const { user, setUser } = useAuth();
  const { blocker, refresh } = useCreationBlocker();
  const [made, setMade] = useState<NewKeyset | null>(null);
  const [step, setStep] = useState<'save' | 'passphrase'>('save');
  const [typed, setTyped] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');

  const start = useSubmit(async () => setMade(await prepareKeys(keysApi)), 'Could not start. Check your connection and try again.');
  const confirm = useSubmit(async () => {
    if (!sameRecoveryKey(typed, made!.recoveryText)) throw new Stated('That is not the key shown above. Check it and try again.');
    setStep('passphrase');
  }, 'Something went wrong.');
  const register = useSubmit(async () => {
    const problem = passphraseProblem(passphrase, again);
    if (problem) throw new Stated(problem);
    try {
      const keys = await registerKeys(keysApi, deviceStore, userId, made!, passphrase);
      if (user) await setUser({ ...user, cryptoVersion: 'v2', masterKeyWrap: null });
      await accept(keys);
    } catch (err) {
      // The challenge behind these keys is single use. Start again with fresh keys: none were stored.
      setMade(null);
      setStep('save');
      setTyped('');
      throw err;
    }
  }, 'Your keys were not set up. Nothing was stored; please try again.');

  if (blocker === undefined) return <LoadingState message="Checking with the server." />;
  if (blocker !== null && !made) {
    return (
      <Screen title="Not right now" description={blocker}>
        <Button label="Try again" onPress={refresh} />
        {children}
      </Screen>
    );
  }

  if (!made) {
    return (
      <Screen
        title="Set up your encryption"
        description="Your capsules are encrypted on your phone. First we make your keys here, and you save a recovery key."
      >
        <Problem text={register.error ?? start.error} />
        <Button label="Make my keys" onPress={start.submit} busy={start.busy} />
        {children}
      </Screen>
    );
  }

  if (step === 'save') {
    return (
      <Screen
        title="Save your recovery key"
        description="This is the only way back to your capsules on a new device. We never see it and cannot reset it. Save it in a password manager or write it down, then type or paste it below."
      >
        <RecoveryKeyText code={made.recoveryText} />
        <Field label="Your recovery key" autoComplete="off" autoCapitalize="characters" value={typed} onChangeText={setTyped} />
        <Problem text={confirm.error} />
        <Button label="I’ve saved it" onPress={confirm.submit} />
        {children}
      </Screen>
    );
  }

  return (
    <Screen title="Protect this phone">
      <PassphraseFields value={passphrase} onChange={setPassphrase} again={again} onAgain={setAgain} />
      <Problem text={register.error} />
      <Button label="Finish" onPress={register.submit} busy={register.busy} />
    </Screen>
  );
}

function DeviceUnlock({ userId, children }: { userId: string; children: ReactNode }) {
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
    'That passphrase did not open your keys on this phone. If you have forgotten it, use your recovery key.',
  );
  const recover = useSubmit(async () => {
    const problem = passphraseProblem(passphrase, again);
    if (problem) throw new Stated(problem);
    await accept(await unlockWithRecoveryKey(keysApi, deviceStore, userId, recovery, passphrase));
  }, 'That recovery key does not open this account. Nothing was changed.');

  if (hasRecord === null) return <LoadingState message="Loading…" />;

  if (hasRecord && !useRecovery) {
    return (
      <Screen title="Unlock your capsules" description="Enter this phone’s passphrase. It is never sent to us.">
        <Field label="Device passphrase" secureTextEntry value={passphrase} onChangeText={setPassphrase} onSubmitEditing={unlock.submit} />
        <Problem text={unlock.error} />
        <Button label="Unlock" onPress={unlock.submit} busy={unlock.busy} />
        <Button
          quiet
          label="Use my recovery key"
          onPress={() => {
            setUseRecovery(true);
            setPassphrase('');
          }}
        />
        {children}
      </Screen>
    );
  }

  return (
    <Screen title="Open your account on this phone" description="Enter the recovery key you saved. It stays on this phone.">
      <Field label="Recovery key" autoComplete="off" autoCapitalize="characters" value={recovery} onChangeText={setRecovery} />
      <PassphraseFields value={passphrase} onChange={setPassphrase} again={again} onAgain={setAgain} />
      <Problem text={recover.error} />
      <Button label="Open" onPress={recover.submit} busy={recover.busy} />
      {children}
    </Screen>
  );
}

function LegacyUnlock({ userId, wrap, children }: { userId: string; wrap: string | null; children: ReactNode }) {
  const { setKeys } = useKeys();
  const [password, setPassword] = useState('');
  const unlock = useSubmit(async () => {
    setKeys({ kind: 'legacy', userId, masterKey: await unwrapMasterKeyWithPassword(wrap!, password) });
  }, 'That password does not open your capsules.');

  return (
    <Screen title="Unlock your capsules" description="Enter your password to read your capsules. It is used only on this phone.">
      <Body>{LEGACY_NOTE}</Body>
      <Field label="Password" secureTextEntry autoComplete="password" value={password} onChangeText={setPassword} onSubmitEditing={unlock.submit} />
      <Problem text={unlock.error} />
      <Button label="Unlock" onPress={unlock.submit} busy={unlock.busy} disabled={!wrap} />
      {children}
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: { fontSize: fontSize.bodyLarge, color: colors.ink, borderWidth: 1, borderColor: colors.rule, borderRadius: radius.input, padding: space[3], textAlign: 'center' },
});
