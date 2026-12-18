import { newGuestCapsuleKey, type NewKeyset, type UnlockedKeys } from '@tc/crypto/v2';
import { act, useEffect, useState, type ReactNode } from 'react';
import TestRenderer from 'react-test-renderer';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Sign-up and log-in with a guest letter waiting on the phone, through the real key screens, the real claim, the real
 * draft stores and encryption, to what the writing screen loads. Only the server, the OS stores and the drawing are
 * stand-ins.
 */
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  StyleSheet: { create: <T,>(styles: T) => styles },
  Text: 'Text',
}));

const secureStore = new Map<string, string>();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (key: string) => secureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void secureStore.set(key, value),
  deleteItemAsync: async (key: string) => void secureStore.delete(key),
}));

const tables = { drafts_v2: new Map<string, Record<string, unknown>>(), guest_draft: new Map<string, Record<string, unknown>>() };
const tableIn = (sql: string) => (sql.includes('guest_draft') ? tables.guest_draft : tables.drafts_v2);
vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => ({
    execAsync: async () => {},
    runAsync: async (sql: string, p: unknown[]) => {
      if (sql.includes('DELETE')) return void tableIn(sql).delete(p[0] as string);
      const row = sql.includes('guest_draft') ? { iv: p[1], ciphertext: p[2] } : { account_id: p[1], blob: p[2] };
      tableIn(sql).set(p[0] as string, row);
    },
    getFirstAsync: async (sql: string, p: unknown[]) => tableIn(sql).get(p[0] as string) ?? null,
  }),
}));

const CAPSULE = '11111111-1111-4111-8111-111111111111';
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OPENS_AT = '2030-01-01T09:00:00.000Z';

let capsule: Record<string, unknown>;
vi.mock('../lib/api-client', async () => {
  const actual = await vi.importActual<typeof import('../lib/api-client')>('../lib/api-client');
  const patch = async (_id: string, changes: object) => ({ capsule: Object.assign(capsule, changes) });
  return {
    ...actual,
    keysApi: {},
    guestApi: { claim: async ({ wraps }: { wraps: { ownerKeyWrap: string }[] }) => void (capsule.ownerKeyWrap = wraps[0]!.ownerKeyWrap) },
    capsulesApi: {
      get: async () => ({ capsule: { ...capsule } }),
      patch,
      recipients: async () => ({ data: [] }),
      media: async () => ({ data: [] }),
    },
    mediaApi: {},
  };
});

let keyset: NewKeyset;
let keys: UnlockedKeys;
let kind: 'none' | 'v2';
vi.mock('../lib/auth-context', () => ({ useAuth: () => ({ user: { id: USER }, logout: vi.fn(), setUser: async () => {} }) }));
/** What the test's stand-in key holder and writing screen share with the test. */
const app = vi.hoisted(() => ({ keys: null as unknown, setKeys: (_next: unknown) => {}, compose: null as unknown }));
vi.mock('../lib/keys-context', () => ({ useKeys: () => ({ keys: app.keys, setKeys: (next: unknown) => app.setKeys(next) }) }));
vi.mock('../lib/v2/account-kind', () => ({ accountKind: () => kind }));
vi.mock('../lib/v2/account-keys', () => ({
  prepareKeys: async () => keyset,
  registerKeys: async () => keys,
  unlockOnDevice: async () => keys,
  unlockWithRecoveryKey: async () => keys,
}));
vi.mock('../lib/v2/device-store', () => ({ deviceStore: { load: async () => ({}) }, hasSeenNewFormat: async () => false }));
vi.mock('../lib/v2/protocol', () => ({ useCreationBlocker: () => ({ blocker: null, refresh: () => {} }) }));
vi.mock('../components/loading-state', () => ({ LoadingState: 'LoadingState' }));
vi.mock('../components/form', () => ({
  Body: 'Body',
  Button: 'Button',
  Field: 'Field',
  Problem: 'Problem',
  Screen: ({ children }: { children: ReactNode }) => children,
  Stated: class extends Error {},
  useSubmit: (run: () => Promise<void>) => ({ submit: run, busy: false, error: null }),
}));

const { createKeyset } = await import('@tc/crypto/v2');
const { makeOwnerKeys } = await import('../test-support/v2');
const { KeyGate } = await import('../components/key-gate');
const { useCapsuleCompose } = await import('../lib/use-capsule-compose');
const { saveGuest, loadGuest } = await import('../lib/v2/guest-store');
const { saveGuestDraft } = await import('../lib/v2/guest-draft-store');
const { envelopeToText } = await import('../lib/letter-envelope');

const composed = () => app.compose as ReturnType<typeof useCapsuleCompose>;
/** What the writing screen is built on. */
function WritingScreen() {
  const result = useCapsuleCompose(CAPSULE);
  useEffect(() => void (app.compose = result));
  return null;
}

function App() {
  const [, setOpened] = useState(0);
  useEffect(() => {
    app.setKeys = (next) => {
      app.keys = next;
      setOpened((n) => n + 1);
    };
  }, []);
  return (
    <KeyGate>
      <WritingScreen />
    </KeyGate>
  );
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

describe('a guest letter, after an account is opened on this phone', () => {
  let ui: TestRenderer.ReactTestRenderer;
  const press = async (label: string) => {
    await act(async () => void (await ui.root.find((n) => n.props.label === label && n.props.onPress).props.onPress()));
    await settle();
  };
  const type = (label: string, value: string) =>
    act(() => ui.root.find((n) => n.props.label === label && n.props.onChangeText).props.onChangeText(value));

  beforeAll(async () => {
    keyset = await createKeyset({ userId: USER, nonce: new Uint8Array(32).fill(1) });
    keys = await makeOwnerKeys(USER);
  });

  beforeEach(async () => {
    secureStore.clear();
    tables.drafts_v2.clear();
    tables.guest_draft.clear();
    app.keys = null;
    capsule = { id: CAPSULE, type: 'personal', state: 'draft', ownerKeyWrap: null, contentDocEnc: null, unlockAt: null };
    await saveGuest({
      token: 'guest-token',
      capsule: { capsuleId: CAPSULE, recipientId: 'r', recipientToken: 't', keyRecord: newGuestCapsuleKey(CAPSULE).record, pin: null, sealed: false },
    });
    await saveGuestDraft({ text: 'Dear me,\nsee you.', unlockAt: OPENS_AT, files: { m1: { name: 'beach.jpg', mime: 'image/jpeg' } } });
  });

  const open = async (as: 'none' | 'v2') => {
    kind = as;
    await act(async () => void (ui = TestRenderer.create(<App />)));
    await settle();
  };

  const expectLetterOnWritingScreen = async () => {
    await settle();
    const { state } = composed();
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;
    expect(envelopeToText(state.envelope)).toBe('Dear me,\nsee you.');
    expect(state.files).toEqual({ m1: { name: 'beach.jpg', mime: 'image/jpeg' } });
    expect(state.capsule.unlockAt).toBe(OPENS_AT);
    expect(await loadGuest()).toBeNull();
    expect(tables.guest_draft.size).toBe(0);
    act(() => ui.unmount());
  };

  it('is there after sign-up', async () => {
    await open('none');
    await press('Make my keys');
    type('Your recovery key', keyset.recoveryText);
    await press('I’ve saved it');
    type('Device passphrase', 'correct horse battery');
    type('Type it again', 'correct horse battery');
    await press('Finish');
    await expectLetterOnWritingScreen();
  });

  it('is there after logging in', async () => {
    await open('v2');
    type('Device passphrase', 'correct horse battery');
    await press('Unlock');
    await expectLetterOnWritingScreen();
  });
});
