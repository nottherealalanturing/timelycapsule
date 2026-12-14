import { EmailLayout, emailColors } from './Layout.js';

/** Sent to the address an account has just left. Deliberately does not name the new one. */
export function EmailChanged() {
  return (
    <EmailLayout>
      <p style={{ fontSize: 16, color: emailColors.ink, margin: '0 0 16px' }}>Your account email was changed</p>
      <p style={{ fontSize: 14, color: emailColors.muted, margin: '0 0 24px', lineHeight: 1.5 }}>
        This address is no longer the email on your TimelyCapsule account.
      </p>
      <p style={{ fontSize: 13, color: emailColors.muted, margin: 0 }}>
        If you did not make this change, write to hello@timelycapsule.com from this address.
      </p>
    </EmailLayout>
  );
}
