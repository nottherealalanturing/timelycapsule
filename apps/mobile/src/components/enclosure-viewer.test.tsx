import { act } from 'react';
import { Image, Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VideoView } from 'expo-video';

const platformMock = vi.hoisted(() => ({ OS: 'android' as string }));

vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  Image: 'Image',
  Platform: platformMock,
  StyleSheet: { create: (styles: unknown) => styles },
}));

const tempNames = vi.hoisted(() => [] as string[]);

vi.mock('expo-file-system', () => {
  class FakeFile {
    uri = 'file:///cache/fake-temp-file';
    constructor(_dir: unknown, name: string) {
      tempNames.push(name);
    }
    create() {}
    write() {}
    get exists() {
      return true;
    }
    delete() {}
  }
  return { File: FakeFile, Paths: { cache: 'fake-cache-dir' } };
});

const videoPlayerCalls: unknown[] = [];
vi.mock('expo-video', () => ({
  useVideoPlayer: (source: unknown) => {
    videoPlayerCalls.push(source);
    return { source };
  },
  VideoView: 'VideoView',
}));

// Mirrors what the real `useAudioPlayerStatus` actually does (subscribes to
// the player's own state and re-renders on change) — a plain mutable flag
// without a subscription mechanism looked reactive but silently never
// triggered a re-render when `play()`/`pause()` flipped it, which this
// test caught on its first real run.
let mockAudioSnapshot: { playing: boolean; error?: string } = { playing: false };
const audioListeners = new Set<() => void>();
const audioPlay = vi.fn(() => {
  mockAudioSnapshot = { playing: true };
  audioListeners.forEach((listener) => listener());
});
const audioPause = vi.fn(() => {
  mockAudioSnapshot = { playing: false };
  audioListeners.forEach((listener) => listener());
});
vi.mock('expo-audio', async () => {
  const react = await import('react');
  return {
    useAudioPlayer: (source: unknown) => ({ source, play: audioPlay, pause: audioPause }),
    // `useSyncExternalStore` requires `getSnapshot` to return a stable
    // reference between calls unless the value actually changed — a fresh
    // object literal every call (this mock's first version) makes React
    // treat every render as a change, which hits its "Maximum update
    // depth exceeded" guard. `mockAudioSnapshot` is only reassigned inside
    // `audioPlay`/`audioPause`, so reads in between return the same object.
    useAudioPlayerStatus: () =>
      react.useSyncExternalStore(
        (listener: () => void) => {
          audioListeners.add(listener);
          return () => audioListeners.delete(listener);
        },
        () => mockAudioSnapshot,
      ),
  };
});

const { EnclosureViewer } = await import('./enclosure-viewer');

function texts(instance: TestRenderer.ReactTestRenderer): string[] {
  return instance.root
    .findAllByType(Text)
    .map((node) => node.props.children)
    .flat()
    .filter((t): t is string => typeof t === 'string');
}

function baseEnclosure(overrides: Partial<Parameters<typeof EnclosureViewer>[0]['enclosure']> = {}) {
  return {
    id: 'media-1',
    kind: 'image',
    mime: 'image/jpeg',
    caption: null,
    originalName: 'sunset.jpg',
    released: false,
    releasedAt: null,
    ...overrides,
  };
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

function renderViewer(props: Parameters<typeof EnclosureViewer>[0]): TestRenderer.ReactTestRenderer {
  let instance!: TestRenderer.ReactTestRenderer;
  act(() => {
    instance = TestRenderer.create(<EnclosureViewer {...props} />);
  });
  return instance;
}

beforeEach(() => {
  platformMock.OS = 'android';
  tempNames.length = 0;
  mockAudioSnapshot = { playing: false };
  audioPlay.mockClear();
  audioPause.mockClear();
  videoPlayerCalls.length = 0;
});

describe('EnclosureViewer — closed state', () => {
  it('states the kind in words and offers to open it', () => {
    const load = vi.fn();
    const instance = renderViewer({ enclosure: baseEnclosure(), load });
    expect(texts(instance).join(' ')).toContain('Photograph');
    expect(instance.root.findByProps({ accessibilityLabel: 'Open, Photograph, sunset.jpg' })).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
  });

  it('never decrypts anything before the recipient asks — nothing opens itself', () => {
    const load = vi.fn();
    renderViewer({ enclosure: baseEnclosure({ kind: 'video' }), load });
    expect(load).not.toHaveBeenCalled();
  });
});

describe('EnclosureViewer — released', () => {
  it('states it was released, with no Open control at all', () => {
    const instance = renderViewer({ enclosure: baseEnclosure({ released: true, releasedAt: '2026-01-15T00:00:00.000Z' }), load: vi.fn() });
    expect(texts(instance).join(' ')).toContain('Released from storage on 15 January 2026');
    expect(instance.root.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
  });
});

describe('EnclosureViewer — per-kind rendering once opened', () => {
  it('renders an image via a real file:// uri', async () => {
    const load = vi.fn(async () => new Uint8Array([1, 2, 3]));
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'image' }), load });
    await act(async () => {
      instance.root.findByProps({ accessibilityLabel: 'Open, Photograph, sunset.jpg' }).props.onPress();
    });
    await flush();
    const image = instance.root.findByType(Image);
    expect(image.props.source.uri).toBe('file:///cache/fake-temp-file');
  });

  it('renders a video player', async () => {
    const load = vi.fn(async () => new Uint8Array([1]));
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'video', mime: 'video/mp4', originalName: 'clip.mp4' }), load });
    await act(async () => {
      instance.root.findByProps({ accessibilityLabel: 'Open, Video, clip.mp4' }).props.onPress();
    });
    await flush();
    expect(instance.root.findByType(VideoView)).toBeTruthy();
    expect(videoPlayerCalls).toContain('file:///cache/fake-temp-file');
  });

  it('renders an audio Play/Pause control, stated as text (never icon-only)', async () => {
    const load = vi.fn(async () => new Uint8Array([1]));
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'voice', mime: 'audio/m4a', originalName: 'note.m4a' }), load });
    await act(async () => {
      instance.root.findByProps({ accessibilityLabel: 'Open, Voice recording, note.m4a' }).props.onPress();
    });
    await flush();

    expect(texts(instance)).toContain('Play');
    const playButton = instance.root.findByProps({ accessibilityLabel: 'Play, note.m4a' });
    await act(async () => {
      playButton.props.onPress();
    });
    expect(audioPlay).toHaveBeenCalled();
    expect(texts(instance)).toContain('Pause');
  });

  it('falls back to plain stated text for a document/PDF — no native renderer required', async () => {
    const load = vi.fn(async () => new Uint8Array([1]));
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'document', mime: 'application/pdf', originalName: 'contract.pdf' }), load });
    await act(async () => {
      instance.root.findByProps({ accessibilityLabel: 'Open, Document, contract.pdf' }).props.onPress();
    });
    await flush();
    expect(texts(instance).join(' ')).toContain('kept as it was enclosed');
  });

  it('falls back the same way for an unrecognized kind', async () => {
    const load = vi.fn(async () => new Uint8Array([1]));
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'archive', originalName: 'backup.zip' }), load });
    await act(async () => {
      instance.root.findByProps({ accessibilityLabel: 'Open, Archive, backup.zip' }).props.onPress();
    });
    await flush();
    expect(texts(instance).join(' ')).toContain('kept as it was enclosed');
  });
});

describe('EnclosureViewer — failure', () => {
  it('shows a plain, non-technical error and offers Try again — never the raw thrown error', async () => {
    const load = vi.fn(async () => {
      throw new Error('AES-GCM auth tag verification failed: some technical detail');
    });
    const instance = renderViewer({ enclosure: baseEnclosure(), load });
    await act(async () => {
      instance.root.findByProps({ accessibilityLabel: 'Open, Photograph, sunset.jpg' }).props.onPress();
    });
    await flush();

    const joined = texts(instance).join(' ');
    expect(joined).toContain('This could not be opened');
    expect(joined).not.toContain('AES-GCM');
    expect(instance.root.findByProps({ accessibilityLabel: 'Try again, Photograph, sunset.jpg' })).toBeTruthy();
  });
});

describe('EnclosureViewer — formats this device cannot play', () => {
  const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
  const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0]);
  const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

  async function openIt(instance: TestRenderer.ReactTestRenderer, label: string) {
    await act(async () => {
      instance.root.findByProps({ accessibilityLabel: label }).props.onPress();
    });
    await flush();
  }

  const cases = [
    { kind: 'voice', mime: 'audio/webm', originalName: 'note.webm', bytes: webm, format: 'WebM', open: 'Open, Voice recording, note.webm' },
    { kind: 'video', mime: 'video/webm', originalName: 'clip.webm', bytes: webm, format: 'WebM', open: 'Open, Video, clip.webm' },
    { kind: 'audio', mime: 'audio/ogg', originalName: 'song.ogg', bytes: ogg, format: 'Ogg', open: 'Open, Voice recording, song.ogg' },
    { kind: 'voice', mime: 'application/octet-stream', originalName: 'note.webm', bytes: ogg, format: 'Ogg', open: 'Open, Voice recording, note.webm' },
  ];

  for (const c of cases) {
    it(`on iOS, ${c.mime} that really is ${c.format} explains it cannot be played and writes no file`, async () => {
      platformMock.OS = 'ios';
      const load = vi.fn(async () => c.bytes);
      const instance = renderViewer({ enclosure: baseEnclosure(c), load });
      await openIt(instance, c.open);
      const text = texts(instance).join(' ');
      expect(text).toContain(`${c.format} format`);
      expect(text).toContain("can't play");
      expect(tempNames).toHaveLength(0);
      expect(instance.root.findAll((n) => typeof n.props.accessibilityLabel === 'string' && n.props.accessibilityLabel.startsWith('Open,'))).toHaveLength(0);
      expect(instance.root.findAllByType(VideoView)).toHaveLength(0);
    });
  }

  it('on iOS, a voice note labelled audio/webm that is really MP4 (recorded in Safari) is played as .m4a', async () => {
    platformMock.OS = 'ios';
    const instance = renderViewer({
      enclosure: baseEnclosure({ kind: 'voice', mime: 'audio/webm', originalName: 'voice-recording-1.webm' }),
      load: vi.fn(async () => mp4),
    });
    await openIt(instance, 'Open, Voice recording, voice-recording-1.webm');
    expect(tempNames).toHaveLength(1);
    expect(tempNames[0]).toMatch(/\.m4a$/);
    expect(texts(instance)).toContain('Play');
  });

  it('on iOS, unrecognised bytes under a WebM label are reported as WebM rather than attempted', async () => {
    platformMock.OS = 'ios';
    const instance = renderViewer({
      enclosure: baseEnclosure({ kind: 'voice', mime: 'audio/webm', originalName: 'n.webm' }),
      load: vi.fn(async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    });
    await openIt(instance, 'Open, Voice recording, n.webm');
    expect(texts(instance).join(' ')).toContain('WebM format');
    expect(tempNames).toHaveLength(0);
  });

  it('on Android, WebM is never inspected or blocked and plays as before', async () => {
    const load = vi.fn(async () => webm);
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'voice', mime: 'audio/webm', originalName: 'note.webm' }), load });
    await openIt(instance, 'Open, Voice recording, note.webm');
    expect(tempNames[0]).toMatch(/\.webm$/);
    expect(texts(instance)).toContain('Play');
  });

  it('on iOS, supported formats (m4a) are untouched', async () => {
    platformMock.OS = 'ios';
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'voice', mime: 'audio/mp4', originalName: 'note.m4a' }), load: vi.fn(async () => mp4) });
    await openIt(instance, 'Open, Voice recording, note.m4a');
    expect(tempNames[0]).toMatch(/\.m4a$/);
    expect(texts(instance)).toContain('Play');
  });

  it('on iOS, an image is never treated as unplayable media', () => {
    platformMock.OS = 'ios';
    const instance = renderViewer({ enclosure: baseEnclosure({ kind: 'image', mime: 'image/webp', originalName: 'pic.webp' }), load: vi.fn() });
    expect(instance.root.findByProps({ accessibilityLabel: 'Open, Photograph, pic.webp' })).toBeTruthy();
  });
});

describe('audio the player cannot load', () => {
  const unknownAudio = {
    id: 'm1',
    kind: 'audio',
    mime: 'audio/x-unknown',
    caption: null,
    originalName: 'memo.xyz',
    released: false,
    releasedAt: null,
  };

  beforeEach(() => {
    mockAudioSnapshot = { playing: false };
    audioListeners.clear();
  });

  async function openThenFail(os: string) {
    platformMock.OS = os;
    let instance!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      instance = TestRenderer.create(<EnclosureViewer enclosure={unknownAudio} load={async () => new Uint8Array([1, 2, 3])} />);
    });
    await act(async () => instance.root.findByProps({ accessibilityRole: 'button' }).props.onPress());
    await act(async () => {
      mockAudioSnapshot = { playing: false, error: 'Cannot Open' };
      audioListeners.forEach((listener) => listener());
    });
    return instance;
  }

  it('iOS: shows the unsupported message and removes the Play button', async () => {
    const instance = await openThenFail('ios');
    expect(texts(instance).join(' ')).toContain("This recording is in an unsupported format, which this device can't play.");
    expect(instance.root.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
  });

  it('Android: unchanged', async () => {
    const instance = await openThenFail('android');
    expect(texts(instance)).toContain('Play');
    expect(texts(instance).join(' ')).not.toContain('unsupported format');
  });
});
