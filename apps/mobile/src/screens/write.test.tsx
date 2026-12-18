import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const openSettings = vi.fn(async () => {});
vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  Linking: { openSettings: () => openSettings() },
  Share: { share: vi.fn() },
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('@react-native-community/datetimepicker', () => ({ default: 'DateTimePicker' }));
vi.mock('expo-router', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('../components/form', () => ({
  Body: 'Body',
  Button: 'Button',
  Field: 'Field',
  Screen: 'Screen',
  Problem: ({ text }: { text: string | null }) => text,
}));
vi.mock('../components/error-state', () => ({ ErrorState: 'ErrorState' }));
vi.mock('../components/loading-state', () => ({ LoadingState: 'LoadingState' }));
vi.mock('../components/media-source-sheet', () => ({ MediaSourceSheet: 'MediaSourceSheet' }));
vi.mock('../components/voice-recorder', () => ({ VoiceRecorder: 'VoiceRecorder' }));
vi.mock('../lib/auth-context', () => ({ useAuth: () => ({ authState: 'anonymous' }) }));
vi.mock('../lib/confirm-unchanged', () => ({ confirmAttachUnchanged: vi.fn() }));
vi.mock('../lib/use-now', () => ({ useNow: () => Date.UTC(2026, 0, 1) }));

const pickForSource = vi.fn();
vi.mock('../lib/media-source', () => ({
  formatMediaSize: () => '',
  pickForSource: (...args: unknown[]) => pickForSource(...args),
}));

let blocker: string | null = null;
vi.mock('../lib/v2/protocol', () => ({ useCreationBlocker: () => ({ blocker }) }));

const retryAttachment = vi.fn(async () => {});
const removeFailed = vi.fn(async () => {});
const attach = vi.fn(async () => {});
let failed: unknown[] = [];
vi.mock('../lib/v2/use-guest-capsule', () => ({
  useGuestCapsule: () => ({
    phase: { status: 'writing', draft: { text: '', unlockAt: null, files: {} }, media: [] },
    busy: null,
    problem: null,
    failed,
    attach,
    retryAttachment,
    removeFailed,
  }),
}));

const WriteScreen = (await import('../../app/write')).default;

function render(): TestRenderer.ReactTestRenderer {
  let instance!: TestRenderer.ReactTestRenderer;
  act(() => {
    instance = TestRenderer.create(<WriteScreen />);
  });
  return instance;
}
const shown = (instance: TestRenderer.ReactTestRenderer) => JSON.stringify(instance.toJSON());
const select = (instance: TestRenderer.ReactTestRenderer, source: string) =>
  act(async () => {
    instance.root.findByType('MediaSourceSheet' as never).props.onSelect(source);
  });
const settings = (instance: TestRenderer.ReactTestRenderer) => instance.root.findAllByProps({ accessibilityLabel: 'Open Settings' });

beforeEach(() => {
  vi.clearAllMocks();
  blocker = null;
  failed = [];
});

describe('WriteScreen: a refused camera', () => {
  it('explains and lets the person try again while the system can still ask', async () => {
    pickForSource.mockResolvedValue({ status: 'permission_denied', canAskAgain: true });
    const instance = render();
    await select(instance, 'camera');

    expect(shown(instance)).toContain('TimelyCapsule needs camera access');
    expect(settings(instance)).toHaveLength(0);
    expect(attach).not.toHaveBeenCalled();
  });

  it('offers Settings once the system will not ask again, and clears the notice on the next pick', async () => {
    pickForSource.mockResolvedValue({ status: 'permission_denied', canAskAgain: false });
    const instance = render();
    await select(instance, 'camera');

    expect(shown(instance)).toContain('Camera access is turned off.');
    act(() => settings(instance)[0]!.props.onPress());
    expect(openSettings).toHaveBeenCalledTimes(1);

    pickForSource.mockResolvedValue({ status: 'cancelled' });
    await select(instance, 'camera');
    expect(shown(instance)).not.toContain('turned off');
  });
});

describe('WriteScreen: a file that was not added', () => {
  const item = { id: 1, media: { name: 'Voice recording.m4a' }, message: 'Could not reach the server.', retryable: true };

  it('shows the failure and the server message together', () => {
    blocker = 'We can’t confirm that the server is ready.';
    failed = [item];
    const out = shown(render());

    expect(out).toContain('Voice recording.m4a');
    expect(out).toContain('Could not reach the server.');
    expect(out).toContain(blocker);
  });

  it('can be retried or removed', () => {
    failed = [item];
    const instance = render();
    act(() => instance.root.findByProps({ accessibilityLabel: 'Retry Voice recording.m4a' }).props.onPress());
    act(() => instance.root.findByProps({ accessibilityLabel: 'Remove Voice recording.m4a' }).props.onPress());

    expect(retryAttachment).toHaveBeenCalledWith(1);
    expect(removeFailed).toHaveBeenCalledWith(1);
  });

  it('offers only removal when trying again cannot help', () => {
    failed = [{ ...item, retryable: false }];
    const instance = render();

    expect(instance.root.findAllByProps({ accessibilityLabel: 'Retry Voice recording.m4a' })).toHaveLength(0);
    expect(instance.root.findByProps({ accessibilityLabel: 'Remove Voice recording.m4a' })).toBeTruthy();
  });
});
