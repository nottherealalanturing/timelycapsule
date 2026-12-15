/**
 * The vectors again, with the AES implementation React Native uses. Argon2id on
 * mobile is native code and cannot run here (see kdf.native.test.ts).
 */
import { vi } from 'vitest';

vi.mock('../aes', () => import('../aes.native'));

await import('./vectors.test');
await import('./client.test');
