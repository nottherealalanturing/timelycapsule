/** Canonical binary encoding helpers. All integers are big-endian. */
export { concatBytes, fromBase64Url, toBase64Url } from '../encoding';

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function u16(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new RangeError('u16 out of range');
  return new Uint8Array([n >> 8, n & 0xff]);
}

export function u32(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError('u32 out of range');
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

export function u64(n: number): Uint8Array {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('u64 out of range');
  const out = new Uint8Array(8);
  out.set(u32(Math.floor(n / 0x100000000)), 0);
  out.set(u32(n % 0x100000000), 4);
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuidToBytes(uuid: string): Uint8Array {
  if (!UUID.test(uuid)) throw new Error('Not a UUID');
  const hex = uuid.replace(/-/g, '');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToUuid(bytes: Uint8Array): string {
  if (bytes.length !== 16) throw new Error('A UUID is 16 bytes');
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Constant-time for equal lengths. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/** Sequential strict reader: running out of bytes or leaving any over is an error. */
export class Reader {
  private offset = 0;
  constructor(private readonly data: Uint8Array) {}
  take(n: number): Uint8Array {
    if (this.offset + n > this.data.length) throw new Error('Truncated data');
    const out = this.data.slice(this.offset, this.offset + n);
    this.offset += n;
    return out;
  }
  u8(): number {
    return this.take(1)[0]!;
  }
  u32(): number {
    const b = this.take(4);
    return b[0]! * 0x1000000 + (b[1]! << 16) + (b[2]! << 8) + b[3]!;
  }
  u64(): number {
    const value = this.u32() * 0x100000000 + this.u32();
    if (!Number.isSafeInteger(value)) throw new Error('Integer too large');
    return value;
  }
  end(): void {
    if (this.offset !== this.data.length) throw new Error('Trailing data');
  }
}
