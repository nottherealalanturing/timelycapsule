import DateTimePicker from '@react-native-community/datetimepicker';
import { ATTACHMENT_METADATA_NOTICE } from '@tc/media-sanitize';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Field, Problem, Screen } from '../src/components/form';
import { ErrorState } from '../src/components/error-state';
import { LoadingState } from '../src/components/loading-state';
import { MediaSourceSheet } from '../src/components/media-source-sheet';
import { PermissionNotice, type DeniedPermission } from '../src/components/permission-notice';
import { VoiceRecorder } from '../src/components/voice-recorder';
import { useAuth } from '../src/lib/auth-context';
import { confirmAttachUnchanged } from '../src/lib/confirm-unchanged';
import { formatMediaSize, pickForSource, type MediaSourceKind } from '../src/lib/media-source';
import { describeScheduleProblem } from '../src/lib/schedule-validity';
import { colors, fontSize, fontWeight, radius, space } from '../src/lib/tokens';
import { useNow } from '../src/lib/use-now';
import { useGuestCapsule } from '../src/lib/v2/use-guest-capsule';
import { useCreationBlocker } from '../src/lib/v2/protocol';

const DAY = 24 * 60 * 60 * 1000;
const WHEN = [
  ['In a week', 7],
  ['In a month', 30],
  ['In six months', 182],
  ['In a year', 365],
] as const;
/** A guest capsule can wait a year at most; an account can send one further. */
const LATEST = 365 * DAY;

/** Writing without an account. Reachable signed out; nothing here asks for one. */
export default function WriteScreen() {
  const router = useRouter();
  const { authState } = useAuth();
  const guest = useGuestCapsule(confirmAttachUnchanged);
  const { blocker } = useCreationBlocker();
  const now = useNow(true);
  const [picking, setPicking] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [recording, setRecording] = useState(false);
  const [denied, setDenied] = useState<DeniedPermission | null>(null);
  const signedIn = authState === 'authenticated';

  const back = <Button quiet label={signedIn ? 'Back to my capsules' : 'Back to log in'} onPress={() => router.replace('/')} />;

  if (guest.phase.status === 'loading') return <LoadingState message="Loading…" />;
  if (guest.phase.status === 'error') {
    return (
      <Screen title="Write without an account">
        <ErrorState message="We couldn't reach your capsule. It is still kept on this phone." onRetry={guest.retry} />
        {back}
      </Screen>
    );
  }

  if (guest.phase.status === 'sealed') {
    const { link } = guest.phase;
    return (
      <Screen
        title="Sealed."
        description="Send this link to the person it is for. It holds the key, so send it only to them. It is also kept on this phone."
      >
        <Text style={styles.link} selectable accessibilityLabel="Link for your capsule">
          {link}
        </Text>
        <Button label="Share link" onPress={() => void Share.share({ message: link }).catch(() => {})} />
        {signedIn ? null : (
          <>
            <Body>Create an account to keep it with you and write more. It moves into your account the first time you unlock it.</Body>
            <Button quiet label="Create an account" onPress={() => router.push('/(auth)/signup')} />
          </>
        )}
        {back}
      </Screen>
    );
  }

  const { draft, media } = guest.phase;
  const unlockAt = draft.unlockAt ? new Date(draft.unlockAt) : null;
  const schedule = describeScheduleProblem(unlockAt, now);
  const tooFar = unlockAt !== null && now !== null && unlockAt.getTime() - now > LATEST + DAY;
  const ready = draft.text.trim().length > 0 && unlockAt !== null && !schedule && !tooFar && guest.busy === null && blocker === null;

  const pick = async (source: MediaSourceKind) => {
    setSheet(false);
    setDenied(null);
    if (source === 'voice') {
      setRecording(true);
      return;
    }
    const result = await pickForSource(source);
    if (result.status === 'picked') for (const item of result.media) await guest.attach(item);
    else if (result.status === 'permission_denied' && source !== 'file') setDenied({ source, canAskAgain: result.canAskAgain });
  };

  return (
    <View style={styles.fill}>
      <Screen title="Write without an account" description="One capsule, encrypted on this phone before anything is sent.">
        <Field
          label="Letter"
          multiline
          autoCapitalize="sentences"
          autoCorrect
          textAlignVertical="top"
          value={draft.text}
          onChangeText={guest.setText}
          placeholder="Write your letter…"
          style={styles.editor}
        />

        {media.map((item) => (
          <View key={item.id} style={styles.row}>
            <Text style={styles.rowName} numberOfLines={1}>
              {item.originalName ?? 'A file'} · {formatMediaSize(item.sizeBytes)}
            </Text>
            <Pressable onPress={() => void guest.remove(item.id)} accessibilityRole="button" accessibilityLabel={`Remove ${item.originalName ?? 'file'}`}>
              <Text style={styles.remove}>Remove</Text>
            </Pressable>
          </View>
        ))}
        {guest.failed.map((item) => (
          <View key={item.id} style={styles.failed}>
            <Text style={styles.rowName} numberOfLines={1}>
              {item.media.name}
            </Text>
            <Text style={styles.failedText} accessibilityRole="alert">
              Not added, so it will not be sealed. {item.message}
            </Text>
            <View style={styles.actions}>
              {item.retryable ? (
                <Pressable
                  onPress={() => void guest.retryAttachment(item.id)}
                  disabled={guest.busy !== null}
                  accessibilityRole="button"
                  accessibilityLabel={`Retry ${item.media.name}`}
                >
                  <Text style={styles.remove}>Try again</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => void guest.removeFailed(item.id)}
                disabled={guest.busy !== null}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${item.media.name}`}
              >
                <Text style={styles.remove}>Remove</Text>
              </Pressable>
            </View>
          </View>
        ))}
        <PermissionNotice denied={denied} />
        <Button quiet label="Add a file (5 MB in all)" onPress={() => setSheet(true)} busy={guest.busy === 'attaching'} />
        <Body>{ATTACHMENT_METADATA_NOTICE}</Body>

        <Text style={styles.label}>Opens</Text>
        <View style={styles.choices}>
          {WHEN.map(([label, days]) => (
            <Pressable
              key={label}
              onPress={() => guest.setUnlockAt(new Date(Date.now() + days * DAY))}
              accessibilityRole="button"
              accessibilityLabel={label}
              style={styles.choice}
            >
              <Text style={styles.choiceText}>{label}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel="Choose a date" style={styles.choice}>
            <Text style={styles.choiceText}>Choose a date</Text>
          </Pressable>
        </View>
        {unlockAt ? <Body>{unlockAt.toDateString()}</Body> : null}
        {picking ? (
          <DateTimePicker
            mode="date"
            value={unlockAt ?? new Date(now + 7 * DAY)}
            minimumDate={new Date(now + DAY)}
            maximumDate={new Date(now + LATEST)}
            onChange={(event, date) => {
              setPicking(false);
              if (event.type === 'set' && date) guest.setUnlockAt(date);
            }}
          />
        ) : null}

        <Problem text={schedule?.message ?? (tooFar ? 'Without an account a capsule can wait up to a year.' : null)} />
        <Problem text={guest.problem} />
        <Problem text={blocker ?? null} />
        <Body>Once sealed it cannot be changed.</Body>
        <Button label="Seal capsule" onPress={() => void guest.seal()} disabled={!ready} busy={guest.busy === 'sealing'} />
        {back}
      </Screen>
      <MediaSourceSheet visible={sheet} onSelect={(source) => void pick(source)} onDismiss={() => setSheet(false)} />
      {recording ? <VoiceRecorder onAccept={(item) => void guest.attach(item)} onCancel={() => setRecording(false)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  editor: { minHeight: 140 },
  label: { fontSize: fontSize.caption, color: colors.muted },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: space[3] },
  rowName: { flex: 1, fontSize: fontSize.body, color: colors.ink },
  remove: { fontSize: fontSize.body, color: colors.brass },
  failed: { gap: space[1] },
  failedText: { fontSize: fontSize.body, color: colors.danger },
  actions: { flexDirection: 'row', gap: space[4] },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  choice: { borderWidth: 1, borderColor: colors.rule, borderRadius: radius.input, paddingVertical: space[2], paddingHorizontal: space[3] },
  choiceText: { fontSize: fontSize.body, color: colors.ink, fontWeight: fontWeight.medium },
  link: { fontSize: fontSize.body, color: colors.ink, borderWidth: 1, borderColor: colors.rule, borderRadius: radius.input, padding: space[2] },
});
