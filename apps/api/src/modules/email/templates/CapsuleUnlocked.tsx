import { EmailLayout, emailColors } from './Layout.js';

export interface CapsuleUnlockedProps {
  senderName: string;
}

/**
 * No link by design: the recipient's link contains the capsule key, which the server never holds. The sender
 * shared it directly, so this email can only point back to it.
 */
export function CapsuleUnlocked({ senderName }: CapsuleUnlockedProps) {
  return (
    <EmailLayout>
      <p style={{ fontSize: 16, color: emailColors.ink, margin: '0 0 16px' }}>Your capsule is open</p>
      <p style={{ fontSize: 14, color: emailColors.muted, margin: '0 0 16px', lineHeight: 1.5 }}>
        The time capsule {senderName} sealed for you has unlocked. Open the private link {senderName} sent you to view
        it.
      </p>
      <p style={{ fontSize: 13, color: emailColors.muted, margin: '24px 0 0' }}>
        Can&apos;t find the link? Ask {senderName} to send it to you again.
      </p>
    </EmailLayout>
  );
}
