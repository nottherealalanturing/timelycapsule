/**
 * Everything here edits a file in place without changing its length, so every offset inside it stays valid.
 * Edits are collected first and applied only once the whole file has been understood: a file that turns out to be
 * unreadable is handed back exactly as it arrived.
 */
export class Unreadable extends Error {}

export function fail(why: string): never {
  throw new Unreadable(why);
}

export interface Patch {
  at: number;
  bytes: Uint8Array;
}

export class Edits {
  private readonly patches: Patch[] = [];

  constructor(readonly source: Uint8Array) {}

  write(at: number, bytes: Uint8Array): void {
    if (at < 0 || at + bytes.length > this.source.length) fail('edit outside the file');
    for (let i = 0; i < bytes.length; i++) {
      if (this.source[at + i] !== bytes[i]) {
        this.patches.push({ at, bytes });
        return;
      }
    }
  }

  zero(at: number, length: number): void {
    this.write(at, new Uint8Array(length));
  }

  get changed(): boolean {
    return this.patches.length > 0;
  }

  private originals: Patch[] = [];

  apply(): void {
    for (const { at, bytes } of this.patches) {
      this.originals.push({ at, bytes: this.source.slice(at, at + bytes.length) });
      this.source.set(bytes, at);
    }
  }

  /** Puts the file back exactly as it was. */
  revert(): void {
    for (const { at, bytes } of this.originals.reverse()) this.source.set(bytes, at);
    this.originals = [];
  }

  /** Where a video starts inside the file, noted by whichever reader meets one. */
  videoAt: number | null = null;
}

export const ascii = (b: Uint8Array, at: number, length: number): string =>
  String.fromCharCode(...b.subarray(at, at + length));

export const startsWith = (b: Uint8Array, at: number, text: string): boolean => {
  if (at + text.length > b.length) return false;
  for (let i = 0; i < text.length; i++) if (b[at + i] !== text.charCodeAt(i)) return false;
  return true;
};

export const u16be = (b: Uint8Array, at: number): number => {
  if (at + 2 > b.length) fail('truncated');
  return (b[at]! << 8) | b[at + 1]!;
};

export const u32be = (b: Uint8Array, at: number): number => {
  if (at + 4 > b.length) fail('truncated');
  return ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
};

export const u32le = (b: Uint8Array, at: number): number => {
  if (at + 4 > b.length) fail('truncated');
  return (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0;
};

export const fromText = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
