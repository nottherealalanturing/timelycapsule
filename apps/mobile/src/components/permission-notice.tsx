import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fontSize, fontWeight, space } from '../lib/tokens';

export interface DeniedPermission {
  source: 'camera' | 'library';
  /** False once the system will no longer show its prompt: only Settings can change the answer then. */
  canAskAgain: boolean;
}

const COPY = {
  camera: { name: 'Camera', row: 'Camera', purpose: 'take a photo or video' },
  library: { name: 'Photo library', row: 'Photo & Video Library', purpose: 'choose a photo or video' },
} as const;

function message({ source, canAskAgain }: DeniedPermission): string {
  const { name, row, purpose } = COPY[source];
  return canAskAgain
    ? `TimelyCapsule needs ${name.toLowerCase()} access to ${purpose}. Tap ${row} again to allow it.`
    : `${name} access is turned off. Allow it in this app’s permissions in Settings, then come back and tap ${row} again.`;
}

export function PermissionNotice({ denied }: { denied: DeniedPermission | null }) {
  if (!denied) return null;
  return (
    <View style={styles.box}>
      <Text style={styles.message} accessibilityRole="alert">
        {message(denied)}
      </Text>
      {denied.canAskAgain ? null : (
        <Pressable onPress={() => void Linking.openSettings().catch(() => {})} accessibilityRole="button" accessibilityLabel="Open Settings">
          <Text style={styles.action}>Open Settings</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space[2] },
  message: { fontSize: fontSize.body, color: colors.danger },
  action: { fontSize: fontSize.body, color: colors.brass, fontWeight: fontWeight.semibold },
});
