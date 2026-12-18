import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  Platform: { OS: 'android' },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: unknown) => styles },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 52, bottom: 24, left: 0, right: 0 }) }));

const { Screen } = await import('./form');

describe('Screen', () => {
  it('keeps scrolled content below the status bar', () => {
    let instance!: TestRenderer.ReactTestRenderer;
    act(() => {
      instance = TestRenderer.create(<Screen title="Write">body</Screen>);
    });
    const frame = instance.root.findByType('KeyboardAvoidingView' as never);
    const scroll = instance.root.findByType('ScrollView' as never);

    // On the frame around the scroll view, not on its content, which would scroll away with it.
    expect(frame.props.style).toContainEqual({ paddingTop: 52 });
    expect(frame.props.behavior).toBe('height');
    expect(frame.findByType('ScrollView' as never)).toBe(scroll);
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
  });
});
