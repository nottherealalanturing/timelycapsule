import { act, createElement as h, useState } from 'react';
import TestRenderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const logout = vi.fn();
vi.mock('../lib/auth-context', () => ({ useAuth: () => ({ logout }) }));

const getDeletionPreview = vi.fn();
const deleteAccount = vi.fn();
vi.mock('../lib/api-client', () => ({ authApi: { getDeletionPreview: () => getDeletionPreview(), deleteAccount: (p: { password: string }) => deleteAccount(p) } }));

// Plain stand-ins so the screen's own flow is what is tested.
vi.mock('../components/form', () => ({
  Screen: ({ title, description, children }: { title: string; description?: string; children: unknown }) => h('screen', { title, description }, children as never),
  Body: ({ children }: { children: unknown }) => h('body-text', null, children as never),
  Problem: ({ text }: { text: string | null }) => (text ? h('problem', { text }) : null),
  Field: (p: object) => h('field', p),
  Button: (p: object) => h('button-x', p),
  useSubmit: (action: () => Promise<void>, fallback: string) => {
    const [error, setError] = useState<string | null>(null);
    return { busy: false, error, submit: () => void action().catch(() => setError(fallback)) };
  },
}));

const { default: DeleteAccountScreen } = await import('../../app/(app)/delete-account');

const texts = (r: TestRenderer.ReactTestRenderer) => JSON.stringify(r.toJSON());
const press = async (r: TestRenderer.ReactTestRenderer, label: string) => {
  const b = r.root.findAll((n) => n.props.label === label && typeof n.props.onPress === 'function')[0]!;
  await act(async () => void b.props.onPress());
};

beforeEach(() => {
  logout.mockReset();
  getDeletionPreview.mockReset().mockResolvedValue({ kept: [{ id: 'a' }, { id: 'b' }], deletedCount: 3 });
  deleteAccount.mockReset();
});

describe('delete account screen', () => {
  it('asks for the password first, shows kept/deleted, then schedules deletion and signs out on request', async () => {
    deleteAccount.mockResolvedValue({ scheduledFor: '2027-01-14T10:00:00.000Z' });
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => void (r = TestRenderer.create(<DeleteAccountScreen />)));
    const field = r.root.findAll((n) => n.props.label === 'Password')[0]!;
    await act(async () => field.props.onChangeText('hunter2'));
    await press(r, 'Continue');
    expect(texts(r)).toContain('2 sealed or opened capsules');
    expect(texts(r)).toContain('3 other capsules');
    expect(deleteAccount).not.toHaveBeenCalled();
    await press(r, 'Delete my account');
    expect(deleteAccount).toHaveBeenCalledWith({ password: 'hunter2' });
    expect(texts(r)).toContain('Deletion scheduled');
    expect(texts(r)).toContain('sign in again before then');
    await press(r, 'Sign out');
    expect(logout).toHaveBeenCalled();
  });

  it('says nothing was deleted when the request fails, and stays on the review step', async () => {
    deleteAccount.mockRejectedValue(new Error('network'));
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => void (r = TestRenderer.create(<DeleteAccountScreen />)));
    await act(async () => r.root.findAll((n) => n.props.label === 'Password')[0]!.props.onChangeText('pw'));
    await press(r, 'Continue');
    await press(r, 'Delete my account');
    expect(texts(r)).toContain('Nothing was deleted');
    expect(texts(r)).not.toContain('Deletion scheduled');
  });
});
