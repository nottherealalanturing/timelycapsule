import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Image: 'Image' }));
vi.mock('expo-router', () => {
  const Tabs = Object.assign(({ children }: { children: unknown }) => children, { Screen: () => null });
  return { Tabs };
});

const { default: TabsLayout } = await import('../../app/(app)/(tabs)/_layout');
const { Tabs } = await import('expo-router');

describe('tab bar icons', () => {
  it('gives every tab its own icon, tinted with the tab colour', () => {
    let instance!: TestRenderer.ReactTestRenderer;
    act(() => {
      instance = TestRenderer.create(<TabsLayout />);
    });
    const screens = instance.root.findAllByType(Tabs.Screen);
    expect(screens.map((screen) => screen.props.name)).toEqual(['home', 'received', 'notifications', 'profile']);

    const sources = screens.map((screen) => {
      const element = screen.props.options.tabBarIcon({ color: '#123456', size: 24, focused: false });
      expect(element.type).toBe('Image');
      expect(element.props.style).toEqual({ width: 24, height: 24, tintColor: '#123456' });
      return element.props.source;
    });
    expect(sources.every(Boolean)).toBe(true);
    expect(new Set(sources).size).toBe(4);
  });
});
