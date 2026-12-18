import { act } from 'react';
import TestRenderer from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-router', () => ({ Slot: 'Slot' }));
vi.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
vi.mock('../lib/auth-context', () => ({ AuthProvider: ({ children }: { children: unknown }) => children }));
vi.mock('../lib/keys-context', () => ({ KeysProvider: ({ children }: { children: unknown }) => children }));
vi.mock('../lib/native-crypto', () => ({ installNativeCrypto: () => {} }));

const RootLayout = (await import('../../app/_layout')).default;

describe('root layout', () => {
  it('asks for dark status-bar icons, because every screen is light', () => {
    let instance!: TestRenderer.ReactTestRenderer;
    act(() => {
      instance = TestRenderer.create(<RootLayout />);
    });
    expect(instance.root.findByType('StatusBar' as never).props.style).toBe('dark');
  });
});
