import { decryptReply, encryptReply, replyThreadFromLink, type ParsedLink } from '@tc/crypto/v2';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { revealApi } from '../lib/api-client';
import { colors, fontSize, fontWeight, space } from '../lib/tokens';
import { ReplyBox } from './reply-box';

interface Shown {
  id: string;
  mine: boolean;
  text: string | null;
}

/** The recipient's thread with the sender. Encrypted on this phone with the capsule's key. */
export function RecipientReplies({ token, link, capsuleKey, senderName, closed = false }: { closed?: boolean; token: string; link: ParsedLink; capsuleKey: Uint8Array; senderName: string }) {
  const [replies, setReplies] = useState<Shown[] | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const thread = replyThreadFromLink(link, capsuleKey);
    revealApi
      .listReplies(token)
      .then(async ({ data }) =>
        Promise.all(
          data.map(async (reply) => ({
            id: reply.id,
            mine: reply.author === 'recipient',
            text: await decryptReply(thread, reply).catch(() => null),
          })),
        ),
      )
      .then(
        (shown) => !cancelled && setReplies(shown),
        () => !cancelled && setReplies(null),
      );
    return () => {
      cancelled = true;
    };
  }, [token, link, capsuleKey, attempt]);

  const send = async (text: string) => {
    await revealApi.reply(token, await encryptReply(replyThreadFromLink(link, capsuleKey), 'recipient', text));
    setAttempt((n) => n + 1);
  };

  return (
    <View style={styles.section}>
      {replies?.map((reply) => (
        <View key={reply.id} style={styles.entry} accessible accessibilityRole="text">
          <Text style={styles.who}>{reply.mine ? 'You' : senderName}</Text>
          <Text style={styles.text}>{reply.text ?? 'This could not be opened with the key for this capsule.'}</Text>
        </View>
      ))}
      {closed ? (
        <Text style={styles.text} accessibilityRole="text">
          Replies to this capsule are closed.
        </Text>
      ) : (
        <ReplyBox label={`Write back to ${senderName}`} onSend={send} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[3] },
  entry: { gap: space[1] },
  who: { fontSize: fontSize.caption, fontWeight: fontWeight.semibold, color: colors.ink },
  text: { fontSize: fontSize.body, color: colors.ink },
});
