import { useEffect, useState } from 'react';
import { Body, Button, Field, Problem, Screen, useSubmit } from '../../src/components/form';
import { useAuth } from '../../src/lib/auth-context';
import { authApi } from '../../src/lib/api-client';

type Preview = Awaited<ReturnType<typeof authApi.getDeletionPreview>>;

/**
 * Delete the account: password, then a plain summary of what stays and what goes, then a 30-day countdown.
 * The account is disabled at once; signing in again before the date cancels it.
 */
export default function DeleteAccountScreen() {
  const { logout, user } = useAuth();
  const [step, setStep] = useState<'password' | 'review' | 'done'>('password');
  const [password, setPassword] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [scheduledFor, setScheduledFor] = useState<string | null>(null);

  useEffect(() => {
    if (step !== 'review') return;
    authApi.getDeletionPreview().then(setPreview, () => setPreview(null));
  }, [step]);

  const confirm = useSubmit(async () => {
    const res = await authApi.deleteAccount({ password });
    setScheduledFor(res.scheduledFor);
    setStep('done');
  }, 'Nothing was deleted. Check your password and connection, then try again.');

  if (step === 'done') {
    const date = scheduledFor ? new Date(scheduledFor).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : 'in 30 days';
    return (
      <Screen title="Deletion scheduled">
        <Body>{`Your account is now disabled and will be permanently deleted on ${date}. To cancel, sign in again before then.`}</Body>
        <Button label="Sign out" onPress={() => void logout()} />
      </Screen>
    );
  }

  if (user?.hasPassword === false) {
    return (
      <Screen title="Delete your account" description="You sign in with Google. To confirm it is you with Google, delete your account on the website: timelycapsule.com, Settings, Data. You can also cancel by signing in again.">
        <Body>Nothing is changed by opening this screen.</Body>
      </Screen>
    );
  }

  if (step === 'password') {
    return (
      <Screen title="Delete your account" description="This takes 30 days. Your account is disabled straight away, and signing in again before the 30 days are up cancels it.">
        <Field label="Password" secureTextEntry value={password} onChangeText={setPassword} />
        <Button label="Continue" disabled={!password} onPress={() => setStep('review')} />
      </Screen>
    );
  }

  return (
    <Screen title="What happens" description="Here is what happens to your capsules when the 30 days are over.">
      {preview && preview.kept.length > 0 ? (
        <Body>{`${preview.kept.length} sealed or opened capsule${preview.kept.length === 1 ? '' : 's'} stay and are still delivered. They will no longer have your name on them and you stop getting notices about them as soon as you confirm. Replies already sent stay readable; new replies are closed.`}</Body>
      ) : null}
      {preview && preview.deletedCount > 0 ? (
        <Body>{`${preview.deletedCount} other capsule${preview.deletedCount === 1 ? '' : 's'} (drafts and the trash) will be deleted with their files.`}</Body>
      ) : null}
      <Body>Your profile, password, keys, sign-ins and notifications are erased. Your recovery key will no longer work.</Body>
      <Problem text={confirm.error} />
      <Button label="Delete my account" busy={confirm.busy} onPress={confirm.submit} />
      <Button quiet label="Keep my account" onPress={() => setStep('password')} />
    </Screen>
  );
}
