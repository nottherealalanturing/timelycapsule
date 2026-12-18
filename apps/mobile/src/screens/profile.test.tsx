import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const alertFn = vi.fn();
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  Alert: { alert: (...args: unknown[]) => alertFn(...args) },
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  View: 'View',
}));

const device = new Map<string, string>();
const getItem = vi.fn();
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: (key: string) => getItem(key),
  setItemAsync: async (key: string, value: string) => void device.set(key, value),
  deleteItemAsync: async (key: string) => void device.delete(key),
}));

const logout = vi.fn();
const user = { id: 'acct', email: 'a@example.com' };
vi.mock('../lib/auth-context', () => ({ useAuth: () => ({ user, logout }) }));

vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/keys-context', () => ({ useKeys: () => ({ keys: null }) }));
vi.mock('../components/form', () => ({ Button: () => null }));

const { default: ProfileTab } = await import('../../app/(app)/(tabs)/profile');
const { saveRecipientToken } = await import('../lib/recipient-token-store');

interface Button {
  text: string;
  style?: string;
  onPress?: () => void;
}

async function pressLogOut() {
  let instance!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    instance = TestRenderer.create(<ProfileTab />);
  });
  const button = instance.root.findAll((n) => n.props.accessibilityLabel === 'Log out')[0]!;
  await act(async () => {
    await button.props.onPress();
  });
}

beforeEach(() => {
  device.clear();
  getItem.mockReset().mockImplementation(async (key: string) => device.get(key) ?? null);
  alertFn.mockReset();
  logout.mockReset().mockResolvedValue(undefined);
});

describe('logging out with saved recipient links', () => {
  it('logs out straight away when nothing is saved for this account', async () => {
    await saveRecipientToken('someone-else', 'r1', 'their-token');
    await pressLogOut();
    expect(alertFn).not.toHaveBeenCalled();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('warns first, and Cancel keeps the session and the links', async () => {
    await saveRecipientToken('acct', 'r1', 'secret-token');
    await pressLogOut();

    expect(logout).not.toHaveBeenCalled();
    const [title, message, buttons] = alertFn.mock.calls[0] as [string, string, Button[]];
    expect(title).toBe('Log out and remove saved links?');
    expect(message).toContain('permanently removed');
    expect(JSON.stringify(alertFn.mock.calls)).not.toContain('secret-token');
    expect(buttons[0]).toEqual({ text: 'Cancel', style: 'cancel' });
    expect(logout).not.toHaveBeenCalled();
    expect(device.get('tc_recipient_token_acct_r1')).toBe('secret-token');
  });

  it('logs out only after the explicit confirmation', async () => {
    await saveRecipientToken('acct', 'r1', 'secret-token');
    await pressLogOut();
    const buttons = alertFn.mock.calls[0]![2] as Button[];

    await act(async () => buttons[1]!.onPress!());

    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('still warns when it cannot tell whether links are saved', async () => {
    getItem.mockRejectedValue(new Error('keystore locked'));
    await pressLogOut();
    expect(alertFn).toHaveBeenCalledTimes(1);
    expect(logout).not.toHaveBeenCalled();
  });
});
