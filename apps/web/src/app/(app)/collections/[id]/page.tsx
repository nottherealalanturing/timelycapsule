import { SHELL_PARAM } from '../../../../lib/static-shell';
import Screen from './CollectionDetailScreen';

// Static export: one shell is prebuilt and served for every URL of this route.
// The real value is read from the browser's address (lib/static-shell.ts).
export function generateStaticParams() {
  return [{ id: SHELL_PARAM }];
}

export default function Page() {
  return <Screen />;
}
