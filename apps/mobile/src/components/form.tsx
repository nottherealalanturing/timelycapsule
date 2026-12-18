import { useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fontSize, fontWeight, radius, space } from '../lib/tokens';

/** The few pieces the key, sign-up and guest screens are built from. */
export function Screen({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  // The app draws under the status bar. The inset is outside the scroll view, so scrolled content is clipped
  // below the clock instead of passing behind it.
  return (
    <KeyboardAvoidingView style={[styles.screen, { paddingTop: insets.top }]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {description ? <Text style={styles.body}>{description}</Text> : null}
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Body({ children }: { children: ReactNode }) {
  return <Text style={styles.body}>{children}</Text>;
}

export function Problem({ text }: { text: string | null }) {
  return text ? (
    <Text style={styles.error} accessibilityRole="alert">
      {text}
    </Text>
  ) : null;
}

export function Field({ label, style, ...input }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.muted}
        accessibilityLabel={label}
        style={[styles.input, style]}
        {...input}
      />
    </View>
  );
}

export function Button({ label, onPress, busy = false, disabled = false, quiet = false }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; quiet?: boolean }) {
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy }}
      style={[quiet ? styles.quiet : styles.button, off && styles.off]}
    >
      {busy ? (
        <ActivityIndicator color={quiet ? colors.brass : colors.onAccent} />
      ) : (
        <Text style={quiet ? styles.quietText : styles.buttonText}>{label}</Text>
      )}
    </Pressable>
  );
}

/** A sentence that is safe to show. Anything else thrown is replaced, so nothing typed is ever echoed. */
export class Stated extends Error {}

/** Runs one submit at a time and states a failure. */
export function useSubmit(action: () => Promise<void>, fallback: string): { busy: boolean; error: string | null; submit: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    action()
      .catch((err) => setError(err instanceof Stated ? err.message : fallback))
      .finally(() => setBusy(false));
  };
  return { busy, error, submit };
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ground },
  content: { flexGrow: 1, justifyContent: 'center', padding: space[6], gap: space[3] },
  title: { fontSize: fontSize.title, fontWeight: fontWeight.semibold, color: colors.ink },
  body: { fontSize: fontSize.body, color: colors.muted },
  error: { fontSize: fontSize.body, color: colors.danger },
  field: { gap: space[1] },
  label: { fontSize: fontSize.caption, color: colors.muted },
  input: { borderWidth: 1, borderColor: colors.rule, borderRadius: radius.input, paddingHorizontal: space[3], paddingVertical: space[2], fontSize: fontSize.body, color: colors.ink, backgroundColor: colors.overlay },
  button: { backgroundColor: colors.brass, borderRadius: radius.input, paddingVertical: space[3], alignItems: 'center' },
  buttonText: { color: colors.onAccent, fontWeight: fontWeight.semibold, fontSize: fontSize.body },
  quiet: { paddingVertical: space[3], alignItems: 'center' },
  quietText: { color: colors.brass, fontWeight: fontWeight.semibold, fontSize: fontSize.body },
  off: { opacity: 0.5 },
});
