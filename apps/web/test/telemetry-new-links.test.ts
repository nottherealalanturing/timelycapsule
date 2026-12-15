import { describe, expect, it } from 'vitest';
import { sanitizeUrl, scrubString } from '../src/lib/telemetry/scrub';

const KEY = 'Ab3'.padEnd(43, 'x');

describe('new-format recipient links never leave the browser', () => {
  it('drops the token and the fragment from a URL', () => {
    expect(sanitizeUrl(`https://timelycapsule.com/o/3XIP2NQ754BXE7R7ZGROMD7LYN#k2=${KEY}&c=abc&r=def`)).toBe('https://timelycapsule.com/o/[id]');
  });
  it('masks them when they are quoted inside a message', () => {
    for (const text of [`failed at /o/3XIP2NQ754BXE7R7ZGROMD7LYN#p2=${KEY}&t=1`, `bad fragment #k2=${KEY}`, 'p2=shortvalue']) {
      const out = scrubString(text);
      expect(out).not.toContain('3XIP2NQ754');
      expect(out).not.toContain(KEY);
      expect(out).not.toContain('shortvalue');
    }
  });
});
