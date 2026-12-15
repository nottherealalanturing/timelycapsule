# Store compliance preparation (Google Play and Apple)

Prepared from the code and the live site on 2026-12-15. Nothing here is a legal opinion, and nothing has been submitted. Items marked OWNER need information or a decision only the business can give; none has been invented.

## Public pages (timelycapsule.com)

| Page | State |
|---|---|
| `/legal/privacy` | Placeholder, `noindex`, says the policy "is being finalised". Both stores require a real privacy policy URL. **Blocks store submission.** OWNER: supply the reviewed text. |
| `/legal/terms` | Same placeholder state. OWNER: supply the reviewed text. |
| `/support` | Added in this branch (not deployed). Uses only the contact address already on the site; promises no response time. |
| Account deletion page | Not published. Draft wording is in `ACCOUNT-DELETION-PROPOSAL.md`; it must not go live until the deletion flow exists and the lifecycle is approved. Google Play requires a public web page for this as well as the in-app option. |
| `/.well-known/assetlinks.json` | Live, 200. Lists two certificate fingerprints (`08:BA…`, `72:F3…`). When Play App Signing is on, Google signs installs with its own key, so that fingerprint must be added after the first upload (Play Console, App integrity). |
| `/.well-known/apple-app-site-association` | Live, 200. Uses team `J32F43M92R` and paths `/c/*`, `/o/*`. The team ID could not be verified here: no Apple account or signing identity is available on this Mac. OWNER: confirm. |

## What the apps collect and send (verified in code)

- Account: email, display name, password (as a hash on the server; keys are made on the device), optional handle, timezone, locale.
- Capsule content: encrypted on the device before upload; the server stores ciphertext and cannot read it. Titles and a teaser are separate fields the server can see (check before declaring "not collected").
- Recipient contact details (email or phone) that the owner types in.
- Attachments: encrypted on the device; the server sees size and type.
- Location: only for capsules with a place condition. The device position is sent to the server to be checked against the place (`/r/:token/place-check`). Not collected otherwise. OWNER/legal: confirm whether the server keeps it.
- No analytics, advertising, crash-reporting or push-notification SDK is in the mobile app (`package.json`, `app.json`).
- No data is sold or shared for advertising (as far as the code shows; OWNER to confirm business practice).

## Android permissions in the release build (`aapt2 dump permissions`)

Needed: `INTERNET`, `ACCESS_NETWORK_STATE`, `CAMERA` (photo or video to enclose), `RECORD_AUDIO` (voice notes), `ACCESS_FINE_LOCATION`/`ACCESS_COARSE_LOCATION` (place conditions), `VIBRATE`, `WAKE_LOCK`, `MODIFY_AUDIO_SETTINGS`, `USE_BIOMETRIC`/`USE_FINGERPRINT` (added by a library; the app has no biometric screen, so confirm they are wanted).

Removed in this branch (`blockedPermissions`): `SYSTEM_ALERT_WINDOW` (a development-tools leftover that Play review flags), `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE`.

Play will ask for a justification for location, microphone and camera. The strings in `app.json` already explain each use to the user.

## Data safety form (Google) and privacy labels (Apple): starting answers

- Data encrypted in transit: yes (HTTPS only).
- Users can request deletion: yes once the deletion flow ships (see proposal); today no.
- Collected: email address, name, user content (encrypted), approximate/precise location (only when a place condition is used), contacts (recipient email/phone typed by the user), device or other IDs: none found.
- Apple: Contact Info, User Content, Location (optional, not linked to tracking), Identifiers: none. No tracking, so no App Tracking Transparency prompt.
- OWNER must review and sign off every answer; these are my reading of the code.

## Export compliance (Apple) and encryption

The app uses AES-256-GCM, Argon2id and similar standard algorithms to protect users' content. Whether this counts as "exempt" for the App Store's `ITSAppUsesNonExemptEncryption` question, and whether annual self-classification is needed, is a legal determination. **I did not set the flag.** OWNER: decide with counsel; the answer is then added to `app.json` (`ios.config.usesNonExemptEncryption`) or answered at each upload.

## Content rating

The app lets people write and send private letters to chosen recipients. There is no public feed, no user-to-user discovery and no purchases in the app. Suggested starting point: Google IARC questionnaire answers "user-generated content: yes, private between known users, no public sharing"; Apple age rating 4+/12+ depending on how the UGC question is answered. OWNER to complete the questionnaires; I cannot.

## Store listing requirements still to be supplied by the owner

App name and subtitle, short and full descriptions, screenshots (phone sizes for both stores; Apple needs 6.9" or 6.5"), feature graphic (Google, 1024x500), 512x512 icon (exists as `assets/icon.png`; Apple needs 1024x1024 without transparency), category, support URL (`/support` once deployed), privacy policy URL, marketing URL, copyright holder, contact email and phone for reviewers, and a reviewer demo account (never a real user's). Business address or D-U-N-S number if Apple or Google asks for it for organisation accounts.

## Update 2026-12-15: account deletion
In-app deletion exists (mobile Profile > Delete account; web Settings > Data) and a public page at `/delete-account`
(needs deploy before store submission). Google Play data-safety "deletion URL" = `https://timelycapsule.com/delete-account`.
Apple requires in-app initiation (done). Declare accurately: some data (encrypted capsules sent to recipients) is kept
after deletion; see `ACCOUNT-DELETION-IMPLEMENTED.md`. Privacy policy and terms remain placeholders and must describe this.
