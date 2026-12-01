import { describe, expect, it } from 'vitest';
import { routeParam } from '../src/lib/route-param';

describe('routeParam', () => {
  it('reads recipient tokens unchanged, including - and _', () => {
    expect(routeParam('/c/Ab-9_zz', '/c/:token')).toBe('Ab-9_zz');
  });
  it('reads an id in the middle of a path', () => {
    expect(routeParam('/capsule/0b6c-11/edit', '/capsule/:id/edit')).toBe('0b6c-11');
    expect(routeParam('/try/capsule/0b6c-11', '/try/capsule/:id')).toBe('0b6c-11');
  });
  it('tolerates one trailing slash and does not decode', () => {
    expect(routeParam('/collections/a%2Fb/', '/collections/:id')).toBe('a%2Fb');
  });
  it('returns nothing for a path of another shape', () => {
    expect(routeParam('/capsule/1/edit', '/capsule/:id')).toBe('');
    expect(routeParam('/c', '/c/:token')).toBe('');
    expect(routeParam('/x/1', '/c/:token')).toBe('');
  });
});
