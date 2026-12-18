import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { space } from '../lib/tokens';

vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  Alert: { alert: vi.fn() },
  FlatList: 'FlatList',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  View: 'View',
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 52, bottom: 24, left: 0, right: 0 }) }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../components/capsule-row', () => ({ CapsuleRow: 'CapsuleRow' }));
vi.mock('../components/notification-row', () => ({ NotificationRow: 'NotificationRow' }));
vi.mock('../components/empty-state', () => ({ EmptyState: 'EmptyState' }));
vi.mock('../components/error-state', () => ({ ErrorState: 'ErrorState' }));
vi.mock('../components/loading-state', () => ({ LoadingState: 'LoadingState' }));
vi.mock('../components/form', () => ({ Button: 'Button' }));
vi.mock('../lib/use-received-capsules', () => ({ useReceivedCapsules: () => ({ state: { status: 'loading' }, retry: vi.fn() }) }));
vi.mock('../lib/use-notifications', () => ({
  useNotifications: () => ({ state: { status: 'loading' }, retry: vi.fn(), loadMore: vi.fn() }),
}));
vi.mock('../lib/keys-context', () => ({ useKeys: () => ({ keys: null }) }));
vi.mock('../lib/auth-context', () => ({ useAuth: () => ({ user: null, logout: vi.fn() }) }));
vi.mock('../lib/recipient-token-store', () => ({ hasRecipientTokens: vi.fn() }));

const { default: Received } = await import('../../app/(app)/(tabs)/received');
const { default: Notifications } = await import('../../app/(app)/(tabs)/notifications');
const { default: Profile } = await import('../../app/(app)/(tabs)/profile');

/** These tabs have no header of their own, so each must leave room for the status bar. */
describe('tab titles sit below the status bar', () => {
  it.each([
    ['Received', Received, 'Text'],
    ['Notifications', Notifications, 'Text'],
    ['Profile', Profile, 'View'],
  ])('%s', (_name, Tab, host) => {
    let instance!: TestRenderer.ReactTestRenderer;
    act(() => {
      instance = TestRenderer.create(<Tab />);
    });
    const padded = instance.root.findAllByType(host as never)[0]!;
    expect(padded.props.style).toContainEqual({ paddingTop: 52 + space[6] });
  });
});
