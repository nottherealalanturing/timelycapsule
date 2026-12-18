import TestRenderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const openURL = vi.fn();
const alert = vi.fn();
vi.mock('react-native', () => ({
  Alert: { alert: (...args: unknown[]) => alert(...args) },
  Linking: { openURL: (url: string) => openURL(url) },
}));
vi.mock('./form', () => ({ Button: () => null }));

const { PrivacyLink } = await import('./privacy-link');

async function press() {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(<PrivacyLink />);
  });
  await act(async () => tree.root.findByProps({ label: 'Privacy policy' }).props.onPress());
}

describe('the privacy policy link', () => {
  it('opens the published policy', async () => {
    openURL.mockResolvedValueOnce(true);
    await press();
    expect(openURL).toHaveBeenCalledWith('https://timelycapsule.com/legal/privacy');
    expect(alert).not.toHaveBeenCalled();
  });

  it('gives the address when nothing on the phone can open it', async () => {
    openURL.mockRejectedValueOnce(new Error('no browser'));
    await press();
    expect(alert.mock.calls[0]![1]).toContain('https://timelycapsule.com/legal/privacy');
  });
});
