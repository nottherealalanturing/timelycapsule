import * as SecureStore from 'expo-secure-store';

/**
 * One-time recipient access tokens, kept in SecureStore until the owner says
 * they have the link. Scoped to the owner's account, so one account on this
 * phone never reads another's, and wiped when that account logs out.
 *
 * SecureStore cannot list its keys, so each account also has an index of the
 * recipient ids it has saved (ids only, no secrets). The index is split into
 * pages to stay well under SecureStore's per-value size limit.
 *
 * A token must never be logged, reported or put in an error message.
 */
const PAGE_SIZE = 40;

const tokenKey = (accountId: string, recipientId: string) => `tc_recipient_token_${accountId}_${recipientId}`;
const indexKey = (accountId: string, page: number) => `tc_recipient_index_${accountId}_${page}`;

// Index updates are read-then-write, so they run one at a time.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}

async function readIndex(accountId: string): Promise<string[][]> {
  const pages: string[][] = [];
  for (;;) {
    const raw = await SecureStore.getItemAsync(indexKey(accountId, pages.length));
    if (raw === null) return pages;
    pages.push(JSON.parse(raw) as string[]);
  }
}

export function saveRecipientToken(accountId: string, recipientId: string, accessToken: string): Promise<void> {
  return inOrder(async () => {
    const pages = await readIndex(accountId);
    if (!pages.some((page) => page.includes(recipientId))) {
      const last = pages[pages.length - 1];
      const append = last && last.length < PAGE_SIZE;
      const page = append ? pages.length - 1 : pages.length;
      // Indexed before the token is written, so no token can exist that logout would miss.
      await SecureStore.setItemAsync(indexKey(accountId, page), JSON.stringify(append ? [...last, recipientId] : [recipientId]));
    }
    await SecureStore.setItemAsync(tokenKey(accountId, recipientId), accessToken);
  });
}

export function getRecipientToken(accountId: string, recipientId: string): Promise<string | null> {
  return SecureStore.getItemAsync(tokenKey(accountId, recipientId));
}

/**
 * Removes this phone's copy only; the link itself keeps working. Best effort:
 * failing here must not undo what already succeeded.
 */
export async function forgetRecipientToken(accountId: string, recipientId: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(tokenKey(accountId, recipientId));
  } catch {
    // Still indexed, so logout tries again.
  }
}

/** Whether this account has any link saved here, i.e. whether logging out would lose one. */
export function hasRecipientTokens(accountId: string): Promise<boolean> {
  return inOrder(async () => {
    for (const id of (await readIndex(accountId)).flat()) {
      if (await SecureStore.getItemAsync(tokenKey(accountId, id))) return true;
    }
    return false;
  });
}

/** Logout. If a delete fails, that index page is kept so a later logout retries it. */
export function clearRecipientTokens(accountId: string): Promise<void> {
  return inOrder(async () => {
    const pages = await readIndex(accountId);
    // Last page first, so a failure never leaves a gap that would hide later pages.
    for (let page = pages.length - 1; page >= 0; page -= 1) {
      await Promise.all(pages[page]!.map((id) => SecureStore.deleteItemAsync(tokenKey(accountId, id))));
      await SecureStore.deleteItemAsync(indexKey(accountId, page));
    }
  });
}
