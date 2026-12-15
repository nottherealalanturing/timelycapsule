import type { ReplyAuthor } from '@tc/contracts';
import { decryptReply, encryptReply, type ReplyThread } from '@tc/crypto/v2';
import { useCallback, useEffect, useState } from 'react';
import { capsulesApi } from './api-client';

export interface DecryptedReply {
  id: string;
  author: ReplyAuthor;
  createdAt: string;
  /** Null when it does not open with this capsule's key. */
  text: string | null;
}

export interface DecryptedReplyThread {
  recipientId: string;
  recipientLabel: string | null;
  replies: DecryptedReply[];
}

export type RepliesState = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; threads: DecryptedReplyThread[] };

const threadFor = (capsuleId: string, capsuleKey: Uint8Array, recipientId: string, older: boolean): ReplyThread =>
  older ? { older: true, capsuleKey } : { older: false, capsuleKey, capsuleId, recipientId };

/**
 * The owner's view of replies, one thread per recipient. Each reply is bound to its capsule, recipient, author and
 * id, so it only opens where it was written. An older account reads and cannot write back.
 */
export function useCapsuleReplies(
  capsuleId: string,
  capsuleKey: Uint8Array | null,
  older = false,
): { state: RepliesState; retry: () => void; send: (recipientId: string, text: string) => Promise<void> } {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: Uint8Array; data: DecryptedReplyThread[] } | { key: Uint8Array; error: true } | null>(null);

  useEffect(() => {
    if (!capsuleKey) return;
    let cancelled = false;
    const key = capsuleKey;
    capsulesApi
      .replies(capsuleId)
      .then(async (res) => {
        const threads: DecryptedReplyThread[] = await Promise.all(
          res.data.map(async (thread) => ({
            recipientId: thread.recipientId,
            recipientLabel: thread.recipientLabel,
            replies: await Promise.all(
              thread.replies.map(async (reply) => ({
                id: reply.id,
                author: reply.author,
                createdAt: reply.createdAt,
                text: await decryptReply(threadFor(capsuleId, key, thread.recipientId, older), reply).catch(() => null),
              })),
            ),
          })),
        );
        if (!cancelled) setResult({ key, data: threads });
      })
      .catch(() => {
        if (!cancelled) setResult({ key, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, [capsuleId, capsuleKey, older, attempt]);

  const state: RepliesState = !capsuleKey
    ? { status: 'idle' }
    : result === null || result.key !== capsuleKey
      ? { status: 'loading' }
      : 'error' in result
        ? { status: 'error' }
        : { status: 'ready', threads: result.data };

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const send = useCallback(
    async (recipientId: string, text: string) => {
      if (!capsuleKey) throw new Error('Capsule key not ready');
      const message = await encryptReply(threadFor(capsuleId, capsuleKey, recipientId, older), 'owner', text);
      await capsulesApi.reply(capsuleId, recipientId, message);
      setAttempt((n) => n + 1);
    },
    [capsuleId, capsuleKey, older],
  );

  return { state, retry, send };
}
