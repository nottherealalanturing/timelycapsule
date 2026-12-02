/**
 * Hand-over of recipient links by the owner (F1 Phase 0).
 *
 * The recipient link is `/c/<token>#k=<capsule key>`. The key lives only in the owner's browser, so
 * the owner passes the link on themselves. Everything here runs in the browser and talks to no
 * server: nothing in this file does a network request, logs, or reports telemetry, and callers must
 * keep it that way.
 */

export function buildRecipientLink(origin: string, accessToken: string, fragment: string): string {
  return `${origin}/c/${accessToken}#${fragment}`;
}

type ShareNavigator = {
  share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  canShare?: (data: { url?: string }) => boolean;
  clipboard?: { writeText?: (text: string) => Promise<void> };
};

/** `native` when the browser can open a share sheet for a link, otherwise the owner shares by hand. */
export function shareCapability(nav: ShareNavigator | undefined): 'native' | 'manual' {
  if (!nav || typeof nav.share !== 'function') return 'manual';
  if (typeof nav.canShare === 'function') {
    try {
      if (!nav.canShare({ url: 'https://example.invalid/' })) return 'manual';
    } catch {
      return 'manual';
    }
  }
  return 'native';
}

export type ShareOutcome = 'shared' | 'cancelled' | 'unsupported' | 'failed';

export async function shareLink(nav: ShareNavigator | undefined, link: string, title: string): Promise<ShareOutcome> {
  if (shareCapability(nav) !== 'native') return 'unsupported';
  try {
    await nav!.share!({ title, url: link });
    return 'shared';
  } catch (error) {
    // The owner closing the share sheet is not an error.
    return error instanceof Error && error.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

/** True when the clipboard took the text. False means the caller must fall back to selecting it for the owner. */
export async function copyLink(nav: ShareNavigator | undefined, link: string): Promise<boolean> {
  try {
    if (typeof nav?.clipboard?.writeText !== 'function') return false;
    await nav.clipboard.writeText(link);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens the owner's own mail app with the link in the body. The link goes from this browser to that
 * app on the same device; it is not sent to us or to our email provider.
 */
export function mailtoHref(link: string, senderHint: string): string {
  const subject = encodeURIComponent(`${senderHint} sealed something for you`);
  const body = encodeURIComponent(`Open it when it is time:\n\n${link}`);
  return `mailto:?subject=${subject}&body=${body}`;
}
