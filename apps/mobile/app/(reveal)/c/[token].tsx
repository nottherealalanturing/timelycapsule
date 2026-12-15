import { RevealRoute } from '../../../src/components/reveal-screen';

/** Older links, `/c/<token>#k=…`: read only. */
export default function OlderRevealScreen() {
  return <RevealRoute base="c" />;
}
