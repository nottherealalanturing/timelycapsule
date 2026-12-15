import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, fontSize, fontWeight, radius, space } from '../lib/tokens';

/** One reply being written. The caller encrypts and sends; the words stay here if that fails. */
export function ReplyBox({ label, onSend }: { label: string; onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const disabled = busy || text.trim().length === 0;

  const submit = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onSend(text.trim());
      setText('');
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.box}>
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        maxLength={2000}
        editable={!busy}
        placeholder={label}
        placeholderTextColor={colors.muted}
        accessibilityLabel={label}
        style={styles.input}
      />
      {failed ? (
        <Text style={styles.error} accessibilityRole="alert">
          That could not be sent. Your words are still here; try again.
        </Text>
      ) : null}
      <Pressable
        onPress={() => void submit()}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Send reply"
        accessibilityState={{ disabled, busy }}
        style={[styles.button, disabled && styles.disabled]}
      >
        <Text style={styles.buttonText}>{busy ? 'Sending…' : 'Send reply'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space[2] },
  input: { minHeight: 72, borderWidth: 1, borderColor: colors.rule, borderRadius: radius.input, padding: space[3], fontSize: fontSize.body, color: colors.ink, textAlignVertical: 'top' },
  error: { color: colors.danger, fontSize: fontSize.body },
  button: { backgroundColor: colors.brass, borderRadius: radius.input, paddingVertical: space[3], alignItems: 'center' },
  disabled: { opacity: 0.5 },
  buttonText: { color: colors.onAccent, fontWeight: fontWeight.semibold },
});
