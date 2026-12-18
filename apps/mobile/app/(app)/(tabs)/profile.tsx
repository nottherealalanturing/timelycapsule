import { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../../src/components/form';
import { PrivacyLink } from '../../../src/components/privacy-link';
import { useKeys } from '../../../src/lib/keys-context';
import { useAuth } from '../../../src/lib/auth-context';
import { hasRecipientTokens } from '../../../src/lib/recipient-token-store';
import { colors, radius, space } from '../../../src/lib/tokens';

/**
 * Placeholder profile screen — the full settings surface (06's Panels) is
 * a later ticket. This ticket's actual requirement lives here: a real
 * logout path. Note has no router.replace() call after logout — the
 * (app)/_layout.tsx guard already redirects to /login the moment
 * authState flips to 'unauthenticated', so navigating here too would race
 * it.
 */
export default function ProfileTab() {
  const insets = useSafeAreaInsets();
  const { user, logout } = useAuth();
  const { keys } = useKeys();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const performLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  const onLogout = async () => {
    setLoggingOut(true);
    // If storage cannot be read, warn anyway: the loss would be permanent.
    const hasLinks = user ? await hasRecipientTokens(user.id).catch(() => true) : false;
    if (!hasLinks) return performLogout();
    setLoggingOut(false);
    Alert.alert(
      'Log out and remove saved links?',
      'Recipient links saved on this phone will be permanently removed. Make sure you have sent any you still need.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log out', style: 'destructive', onPress: () => void performLogout() },
      ],
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top + space[6] }]}>
      <Text style={styles.title} accessibilityRole="header">
        Profile
      </Text>
      {user ? <Text style={styles.email}>{user.email}</Text> : null}
      {keys?.kind === 'v2' ? <Button quiet label="Recovery key and passphrase" onPress={() => router.push('/(app)/security')} /> : null}
      <PrivacyLink />
      <Button quiet label="Delete account" onPress={() => router.push('/(app)/delete-account')} />
      <TouchableOpacity
        style={[styles.button, loggingOut && styles.buttonDisabled]}
        onPress={onLogout}
        disabled={loggingOut}
        accessibilityRole="button"
        accessibilityLabel="Log out"
        accessibilityState={{ disabled: loggingOut, busy: loggingOut }}
      >
        {loggingOut ? <ActivityIndicator color={colors.onAccent} /> : <Text style={styles.buttonText}>Log out</Text>}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.ground, padding: space[6] },
  title: { fontSize: 20, fontWeight: '600', color: colors.ink, marginBottom: space[2] },
  email: { fontSize: 14, color: colors.muted, marginBottom: space[8] },
  button: {
    backgroundColor: colors.danger,
    borderRadius: radius.input,
    paddingVertical: space[3],
    alignItems: 'center',
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: colors.onAccent, fontSize: 16, fontWeight: '600' },
});
