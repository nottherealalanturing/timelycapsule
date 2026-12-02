/** Entirely made-up values shaped like the real ones. */
export const FAKE = {
  capsuleKey: 'FaKeCaPsUlEkEy0123456789abcdefghijklmnopQRS',
  recipientToken: 'FAKETOKEN7ABCDEFGHJKMNPQ23',
  resetToken: 'fakeResetToken_AbC123dEf456GhI789jKl012MnO345pQr',
  guestToken: 'fakeGuestToken-Zz99Yy88Xx77Ww66Vv55Uu44Tt33',
  identityGate:
    'ZmFrZS1yZWNpcGllbnQtaWQ6aWRlbnRpdHk6MTc5NjAwMDAwMDAwMA.fakeGateSignature-AbC123dEf456GhI789jKl012MnO345',
  signature: 'deadbeefcafe0123456789deadbeefcafe0123456789deadbeefcafe01234567',
};
export const ORIGIN = 'https://timelycapsule.com';
export const REVEAL_URL = `${ORIGIN}/c/${FAKE.recipientToken}#k=${FAKE.capsuleKey}`;

/** Every secret that survives anywhere in the text. Also checks the percent-encoded form. */
export function survivors(payload: string): string[] {
  const decoded = (() => {
    try {
      return decodeURIComponent(payload);
    } catch {
      return payload;
    }
  })();
  return Object.entries(FAKE)
    .filter(([, value]) => payload.includes(value) || decoded.includes(value))
    .map(([name]) => name);
}
