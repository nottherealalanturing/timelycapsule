import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Button, Field, Problem, Screen, Stated, useSubmit } from '../../src/components/form';
import { ApiClientError } from '../../src/lib/api-client';
import { useAuth } from '../../src/lib/auth-context';
import { useCreationBlocker } from '../../src/lib/v2/protocol';

/** Creating an account. Its keys are made afterwards, on the key screen. Registration is never required to write. */
export default function SignupScreen() {
  const router = useRouter();
  const { signup } = useAuth();
  const { blocker } = useCreationBlocker();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const create = useSubmit(async () => {
    if (!name.trim() || !email.trim()) throw new Stated('Enter your name and email address.');
    if (password.length < 10) throw new Stated('Use a password of at least 10 characters.');
    try {
      await signup({ email: email.trim(), password, displayName: name.trim() });
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'network_error') {
        throw new Stated('Could not reach the server. Check your connection and try again.');
      }
      throw err;
    }
    router.replace('/(app)/(tabs)/home');
  }, 'That account could not be created. If you already have one, log in instead.');

  return (
    <Screen title="Create an account">
      <Field label="Your name" autoCapitalize="words" autoComplete="name" value={name} onChangeText={setName} />
      <Field label="Email" autoComplete="email" keyboardType="email-address" textContentType="username" value={email} onChangeText={setEmail} />
      <Field label="Password" secureTextEntry autoComplete="new-password" textContentType="newPassword" value={password} onChangeText={setPassword} />
      <Problem text={blocker ?? create.error} />
      <Button label="Create account" onPress={create.submit} busy={create.busy} disabled={blocker !== null} />
      <Button quiet label="I already have an account" onPress={() => router.replace('/(auth)/login')} />
    </Screen>
  );
}
