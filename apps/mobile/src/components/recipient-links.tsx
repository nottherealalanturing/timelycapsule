import type { Capsule, Recipient } from '@tc/contracts';
import type { OwnerKeys } from '@tc/crypto/v2';
import { useEffect, useState } from 'react';
import { Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { deliverRecipientLinks, recipientLabel, type LinkDelivery } from '../lib/recipient-links';
import { forgetRecipientToken } from '../lib/recipient-token-store';
import { colors, fontSize, fontWeight, radius, space } from '../lib/tokens';
import { ErrorState } from './error-state';
import { LoadingState } from './loading-state';

/**
 * What happens to recipient links once a capsule is sealed: an email is
 * requested if the owner asked for that, and every link can also be handed
 * over through the device share sheet. The mobile counterpart of web's
 * `SharePanel`. Saved links are removed only after the owner confirms.
 *
 * `heldOnly` is for returning to a capsule later: it shows only links this
 * phone still holds, and nothing at all when there are none. It never emails.
 */
export function RecipientLinks({
  accountId,
  capsule,
  recipients,
  keys,
  announce,
  senderName,
  heldOnly = false,
  onDone,
}: {
  accountId: string;
  capsule: Pick<Capsule, 'id' | 'ownerKeyWrap'>;
  recipients: Recipient[];
  keys: OwnerKeys;
  announce: boolean;
  senderName: string;
  heldOnly?: boolean;
  onDone?: () => void;
}) {
  // Fixed at mount: a re-render with new props must never send a second email.
  const [input] = useState({ accountId, capsule, recipients, keys, announce });
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; delivery: LinkDelivery | null } | null>(null);
  const [shareFailed, setShareFailed] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    deliverRecipientLinks(input).then(
      (delivery) => setResult({ attempt, delivery }),
      () => setResult({ attempt, delivery: null }),
    );
  }, [input, attempt]);

  if (dismissed) return null;

  if (result?.attempt !== attempt) {
    if (heldOnly) return null;
    return <LoadingState message={announce ? 'Sealed. Telling them something is waiting…' : 'Sealed. Preparing their links…'} />;
  }

  const { delivery } = result;
  if (!delivery) {
    if (heldOnly) return null;
    return (
      <View style={styles.container}>
        <ErrorState
          message="Sealed, but their links could not be prepared. Nothing was sent."
          onRetry={() => setAttempt((n) => n + 1)}
        />
        {onDone ? (
          <Pressable onPress={onDone} accessibilityRole="button" accessibilityLabel="Leave for now">
            <Text style={styles.leave}>Leave for now</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const { links, missing } = delivery;
  if (heldOnly && links.length === 0) return null;
  const requested = links.filter((item) => item.reason === 'email_requested').map((item) => item.recipient);
  // No email ever carries the link.
  const ownerMustSend = links.length > 0;

  const share = async (recipientId: string, link: string) => {
    setShareFailed(null);
    try {
      await Share.share({ message: link, title: `${senderName} sealed something for you` });
    } catch {
      // The thrown value is dropped on purpose: it could carry the link.
      setShareFailed(recipientId);
    }
  };

  const leave = () => {
    if (onDone) onDone();
    else setDismissed(true);
  };

  // This phone's copies only: no request is made, so the links themselves keep working.
  const remove = async () => {
    await Promise.all(links.map((item) => forgetRecipientToken(input.accountId, item.recipient.id)));
    leave();
  };

  const confirmRemove = () =>
    Alert.alert(
      'Remove these links from this phone?',
      'The links keep working. This phone will not be able to show them again, so send them first.',
      [
        { text: 'Keep them', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => void remove() },
      ],
    );

  const heading = heldOnly ? 'Links saved on this phone' : ownerMustSend ? 'Give them their link' : 'Sealed.';

  return (
    <View style={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">
        {heading}
      </Text>

      {requested.length > 0 ? (
        <Text style={styles.body} accessibilityLiveRegion="polite">
          We asked for a notice to be emailed to {requested.map(recipientLabel).join(', ')}. It does not contain the
          link, so send that yourself.
        </Text>
      ) : null}

      {links.length > 0 ? (
        <Text style={styles.body}>
          Nobody can open it without their own link. The link holds the key to what you wrote, so send each one only to
          the right person.
        </Text>
      ) : null}

      {links.map(({ recipient, link, reason }) => {
        const label = recipientLabel(recipient);
        return (
          <View key={recipient.id} style={styles.item}>
            <Text style={styles.label}>{label}</Text>
            {reason === 'email_failed' ? (
              <Text style={styles.warning} accessibilityRole="alert">
                We could not send {label} a notice. Send the link yourself.
              </Text>
            ) : null}
            {reason === 'no_email' ? <Text style={styles.body}>No email address, so they get no notice.</Text> : null}
            <Text style={styles.link} selectable accessibilityLabel={`Link for ${label}`}>
              {link}
            </Text>
            <Pressable
              onPress={() => void share(recipient.id, link)}
              accessibilityRole="button"
              accessibilityLabel={`Share the link for ${label}`}
              style={styles.shareButton}
            >
              <Text style={styles.shareLabel}>Share link</Text>
            </Pressable>
            {shareFailed === recipient.id ? (
              <Text style={styles.warning} accessibilityRole="alert">
                Sharing did not work. Press and hold the link to copy it.
              </Text>
            ) : null}
          </View>
        );
      })}

      {missing.length > 0 && !heldOnly ? (
        <Text style={styles.warning} accessibilityRole="alert">
          This phone does not have a link for {missing.map(recipientLabel).join(', ')}. Before it opens, make a
          replacement link from this capsule on timelycapsule.com.
        </Text>
      ) : null}

      {links.length > 0 ? (
        <Pressable onPress={confirmRemove} accessibilityRole="button" accessibilityLabel="I have the links" style={styles.doneButton}>
          <Text style={styles.doneLabel}>I have the links</Text>
        </Pressable>
      ) : null}
      {onDone ? (
        <Pressable onPress={onDone} accessibilityRole="button" accessibilityLabel={links.length > 0 ? 'Leave for now' : 'Done'}>
          <Text style={styles.leave}>{links.length > 0 ? 'Leave for now' : 'Done'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: space[3] },
  heading: { fontSize: fontSize.title, fontWeight: fontWeight.semibold, color: colors.ink },
  body: { fontSize: fontSize.body, color: colors.muted },
  item: { gap: space[2] },
  label: { fontSize: fontSize.body, fontWeight: fontWeight.semibold, color: colors.ink },
  link: { fontSize: fontSize.body, color: colors.ink, borderWidth: 1, borderColor: colors.rule, borderRadius: radius.input, padding: space[2] },
  warning: { fontSize: fontSize.body, color: colors.danger },
  shareButton: { borderWidth: 1, borderColor: colors.brass, borderRadius: radius.input, paddingVertical: space[3], alignItems: 'center' },
  shareLabel: { color: colors.brass, fontWeight: fontWeight.semibold },
  doneButton: { backgroundColor: colors.brass, borderRadius: radius.input, paddingVertical: space[3], alignItems: 'center' },
  doneLabel: { color: colors.onAccent, fontWeight: fontWeight.semibold },
  leave: { fontSize: fontSize.body, color: colors.muted, textAlign: 'center' },
});
