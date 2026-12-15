import { vi } from 'vitest';
// react-test-renderer's `act()` warns unless the environment explicitly
// opts in — this project has no other global test setup, so it lives here
// rather than duplicated per test file.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// `expo/fetch` is native; under Node it is the ordinary `fetch`, which the tests stub per case.
vi.mock('expo/fetch', () => ({ fetch: (url: string, init?: RequestInit) => globalThis.fetch(url, init) }));
