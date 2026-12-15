import { SHELL_PARAM } from '../../../../lib/static-shell';
import Screen from '../../c/[token]/RevealScreen';

// New-format links. A separate path so that installed older apps, which claim `/c/`, never open them.
export function generateStaticParams() {
  return [{ token: SHELL_PARAM }];
}

export default function Page() {
  return <Screen base="/o" />;
}
