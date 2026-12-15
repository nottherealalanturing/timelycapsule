import { SHELL_PARAM } from '../../../../lib/static-shell';
import Screen from './RevealScreen';

// Static export: one shell is prebuilt and served for every URL of this route.
// The real value is read from the browser's address (lib/static-shell.ts).
export function generateStaticParams() {
  return [{ token: SHELL_PARAM }];
}

export default function Page() {
  return <Screen base="/c" />;
}
