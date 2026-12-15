import { createDeviceRecord, openDeviceRecord } from '@tc/crypto/v2';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { passphraseProblem, RecoveryKeyText, sameRecoveryKey } from '../../src/components/key-gate';
import { Body, Button, Field, Problem, Screen, Stated, useSubmit } from '../../src/components/form';
import { keysApi } from '../../src/lib/api-client';
import { useKeys } from '../../src/lib/keys-context';
import { commitChange, prepareChange, type StagedChange } from '../../src/lib/v2/account-keys';
import { deviceStore } from '../../src/lib/v2/device-store';

/**
 * The account's keys, from this phone: a new recovery key, a new device passphrase, or forgetting the key here.
 * Signing-key replacement is on the website only.
 */
export default function SecurityScreen() {
  const router = useRouter();
  const { keys, setKeys, clearKeys } = useKeys();
  const [staged, setStaged] = useState<StagedChange | null>(null);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const owner = keys?.kind === 'v2' ? keys : null;

  const start = useSubmit(async () => {
    setDone(null);
    const made = await prepareChange(keysApi, owner!, 'recovery-key');
    await keysApi.emailCode();
    setStaged(made);
  }, 'Could not start. Check your connection and try again.');

  const commit = useSubmit(async () => {
    if (!sameRecoveryKey(typed, staged!.recoveryText!)) throw new Stated('That is not the new key shown above.');
    if (!password || !code.trim()) throw new Stated('Enter your password and the code we emailed you.');
    setKeys(await commitChange(keysApi, owner!, staged!, { password }, code.trim(), typed));
    setStaged(null);
    setTyped('');
    setPassword('');
    setCode('');
    setDone('Your new recovery key is in place. The old one no longer works.');
  }, 'Nothing was changed. Check your password and the code, then try again.');

  const repass = useSubmit(async () => {
    setDone(null);
    const problem = passphraseProblem(next, again);
    if (problem) throw new Stated(problem);
    const record = await deviceStore.load(owner!.userId);
    if (!record) throw new Stated('This phone has no saved key. Sign out and use your recovery key.');
    const { masterKey, pin } = await openDeviceRecord(current, record);
    await deviceStore.save(owner!.userId, await createDeviceRecord(next, masterKey, pin));
    setCurrent('');
    setNext('');
    setAgain('');
    setDone('This phone’s passphrase is changed.');
  }, 'That current passphrase is not right. Nothing was changed.');

  if (!owner) return null;

  const forget = () =>
    Alert.alert('Forget this phone’s key?', 'You will need your recovery key to open your capsules here again.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Forget',
        style: 'destructive',
        onPress: () =>
          void deviceStore.remove(owner.userId).then(() => {
            clearKeys();
            router.replace('/(app)/(tabs)/home');
          }),
      },
    ]);

  return (
    <Screen title="Recovery key and passphrase">
      {done ? <Body>{done}</Body> : null}
      {staged ? (
        <>
          <Body>Save this new recovery key, then type it below. The old one keeps working until this is finished.</Body>
          <RecoveryKeyText code={staged.recoveryText!} />
          <Field label="New recovery key" autoComplete="off" autoCapitalize="characters" value={typed} onChangeText={setTyped} />
          <Field label="Your password" secureTextEntry value={password} onChangeText={setPassword} />
          <Field label="Code from your email" keyboardType="number-pad" value={code} onChangeText={setCode} />
          <Problem text={commit.error} />
          <Button label="Replace recovery key" onPress={commit.submit} busy={commit.busy} />
          <Button quiet label="Cancel" onPress={() => setStaged(null)} />
        </>
      ) : (
        <>
          <Problem text={start.error} />
          <Button label="Make a new recovery key" onPress={start.submit} busy={start.busy} />
          <Field label="Current device passphrase" secureTextEntry value={current} onChangeText={setCurrent} />
          <Field label="New device passphrase" secureTextEntry value={next} onChangeText={setNext} />
          <Field label="Type it again" secureTextEntry value={again} onChangeText={setAgain} />
          <Problem text={repass.error} />
          <Button label="Change passphrase" onPress={repass.submit} busy={repass.busy} />
          <Button quiet label="Forget this phone’s key" onPress={forget} />
        </>
      )}
      <Button quiet label="Back" onPress={() => router.back()} />
    </Screen>
  );
}
