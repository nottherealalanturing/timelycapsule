import { EmailLayout, emailColors } from './Layout.js';

export interface SomethingWaitingProps {
  senderName: string;
}

/**
 * A notice with no link and nothing from the capsule. The private link holds the capsule key in its URL
 * fragment, which the server never holds: the sender shares it with the recipient themselves.
 */
export function SomethingWaiting({ senderName }: SomethingWaitingProps) {
  return (
    <EmailLayout>
      <p style={{ fontSize: 16, color: emailColors.ink, margin: '0 0 16px' }}>Something is waiting for you</p>
      <p style={{ fontSize: 14, color: emailColors.muted, margin: '0 0 16px', lineHeight: 1.5 }}>
        {senderName} has sealed a time capsule for you. It opens on the day they chose.
      </p>
      <p style={{ fontSize: 14, color: emailColors.muted, margin: 0, lineHeight: 1.5 }}>
        {senderName} will send you a private link themselves. Keep it: it is the only way to open the capsule, and this
        email does not contain it.
      </p>
    </EmailLayout>
  );
}
