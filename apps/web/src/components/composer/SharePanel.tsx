'use client';

import { Button, Dialog } from '@tc/ui-web';
import { useRef, useState } from 'react';
import { copyLink, mailtoHref, shareCapability, shareLink } from '../../lib/share-links';

export interface ShareItem {
  recipientId: string;
  label: string;
  link: string;
}

/**
 * Shown once, right after sealing: no email ever carries a link, so the owner hands them over. The links are built in
 * this browser from the capsule key (see `buildShareLinks`) and never leave it except by the owner's own
 * action here (clipboard, the device share sheet, or their own mail app). No request, no logging, no
 * telemetry: do not add any.
 */
export function SharePanel({
  open,
  items,
  senderName,
  onDone,
  title = 'Give them their link',
  description = 'Sealed. Nobody can open it until they have their own link.',
  intro = 'The link holds the key to what you wrote. It stays in this browser: we never see it, so we cannot send it for you and we cannot show it again after you leave this step. Send each link yourself, to the right person.',
  doneLabel = 'I have the links',
}: {
  open: boolean;
  items: ShareItem[];
  senderName: string;
  onDone: () => void;
  title?: string;
  description?: string;
  intro?: string;
  doneLabel?: string;
}) {
  const native = typeof navigator !== 'undefined' && shareCapability(navigator) === 'native';
  const [notes, setNotes] = useState<Record<string, string>>({});
  const fields = useRef<Record<string, HTMLInputElement | null>>({});

  function note(id: string, text: string) {
    setNotes((n) => ({ ...n, [id]: text }));
  }

  async function onCopy(item: ShareItem) {
    if (await copyLink(navigator, item.link)) {
      note(item.recipientId, 'Copied.');
      return;
    }
    // Clipboard unavailable or refused: select the text so the owner can copy it by hand.
    const field = fields.current[item.recipientId];
    field?.focus();
    field?.select();
    note(item.recipientId, 'Your browser would not copy it. The link is selected: copy it yourself.');
  }

  async function onShare(item: ShareItem) {
    const outcome = await shareLink(navigator, item.link, `${senderName} sealed something for you`);
    if (outcome === 'shared') note(item.recipientId, 'Shared.');
    else if (outcome === 'failed') note(item.recipientId, 'Sharing did not work. Copy the link instead.');
  }

  return (
    <Dialog
      open={open}
      // Escape or a click outside must not end this step: the links cannot be shown again. Only the button does.
      onOpenChange={() => {}}
      title={title}
      description={description}
      width="md"
    >
      <div className="flex flex-col gap-4" data-testid="share-panel">
        <p className="text-[length:var(--text-body-s)] text-secondary">{intro}</p>
        {!native ? (
          <p className="text-[length:var(--text-body-s)] text-secondary" data-testid="share-fallback-note">
            This browser cannot open a share sheet, so copy the link or use your own email app.
          </p>
        ) : null}
        <ul className="flex flex-col gap-4">
          {items.map((item) => (
            <li key={item.recipientId} className="flex flex-col gap-2" data-testid="share-item">
              <span className="text-[length:var(--text-body-s)] font-medium text-foreground">{item.label}</span>
              <input
                ref={(el) => {
                  fields.current[item.recipientId] = el;
                }}
                readOnly
                value={item.link}
                aria-label={`Link for ${item.label}`}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full rounded border border-[var(--color-rule)] bg-transparent px-3 py-2 font-mono text-[11px] text-foreground"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" onClick={() => void onCopy(item)}>
                  Copy link
                </Button>
                {native ? (
                  <Button variant="secondary" onClick={() => void onShare(item)}>
                    Share…
                  </Button>
                ) : (
                  <a
                    className="text-[length:var(--text-body-s)] underline"
                    href={mailtoHref(item.link, senderName)}
                    data-testid="share-mailto"
                  >
                    Email it from your own app
                  </a>
                )}
                <span role="status" className="text-[length:var(--text-body-s)] text-secondary">
                  {notes[item.recipientId] ?? ''}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button onClick={onDone}>{doneLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
}
