/**
 * Which capsule keys may write. A key is registered when this library makes it, unwraps it from a new-format owner
 * wrap, or reads it from a new-format link. Older keys never are, so no writer accepts one.
 *
 * This stops mistakes and server-steered paths. It cannot stop application code that deliberately re-labels an
 * older key, for example by writing it into a new-format link string and parsing that.
 *
 * Not exported from the package.
 */
const registered = new WeakSet<Uint8Array>();

export class OlderKeyWriteError extends Error {
  constructor() {
    super('This key cannot be used to write in the current format.');
    this.name = 'OlderKeyWriteError';
  }
}

export function registerCapsuleKey(key: Uint8Array): Uint8Array {
  registered.add(key);
  return key;
}

export const isRegisteredCapsuleKey = (key: Uint8Array): boolean => registered.has(key);

export function requireCapsuleKey(key: Uint8Array): void {
  if (!registered.has(key)) throw new OlderKeyWriteError();
}
