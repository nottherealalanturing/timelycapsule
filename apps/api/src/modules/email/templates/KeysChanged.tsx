import { EmailLayout, emailColors } from './Layout.js';

/** Sent for a key change: the code that authorizes it, and the notice once it is made. */
export function KeysChangeCode({ code }: { code: string }) {
  return (
    <EmailLayout>
      <p style={{ fontSize: 16, color: emailColors.ink, margin: '0 0 16px' }}>Confirm a change to your encryption keys</p>
      <p style={{ fontSize: 24, color: emailColors.ink, letterSpacing: 4, margin: '0 0 24px' }}>{code}</p>
      <p style={{ fontSize: 13, color: emailColors.muted, margin: 0 }}>
        It expires in 15 minutes. If you did not ask for this, someone else may know your password: change it now.
      </p>
    </EmailLayout>
  );
}

export function KeysChanged() {
  return (
    <EmailLayout>
      <p style={{ fontSize: 16, color: emailColors.ink, margin: '0 0 16px' }}>Your encryption keys changed</p>
      <p style={{ fontSize: 14, color: emailColors.muted, margin: 0, lineHeight: 1.5 }}>
        If this was not you, change your password now and contact us.
      </p>
    </EmailLayout>
  );
}
