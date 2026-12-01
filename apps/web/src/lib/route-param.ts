/**
 * The value of the one `:name` segment in `pattern`, taken from a browser path.
 * Returned exactly as it appears in the path (not decoded), which is what the
 * router's params gave the pages before. Empty when the path does not match.
 */
export function routeParam(pathname: string, pattern: string): string {
  const want = pattern.split('/');
  const have = pathname.replace(/(.)\/$/, '$1').split('/');
  if (want.length !== have.length) return '';
  let value = '';
  for (let i = 0; i < want.length; i += 1) {
    if (want[i]!.startsWith(':')) value = have[i]!;
    else if (want[i] !== have[i]) return '';
  }
  return value;
}
