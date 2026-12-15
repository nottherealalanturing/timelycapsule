# Account deletion: as implemented (reconciled 2026-12-15)

Code: `apps/api/src/modules/settings/account-deletion.ts`, migration `0017_account_deletion.sql`, handler
`scheduler/handlers/account-purge.ts`. Tests: `settings/account-deletion.test.ts` (21 tests, real Postgres). Migrations `0017` and `0018` (not applied to production).

## Lifecycle
1. `DELETE /v1/me` with `{password}` or `{googleIdToken}` (5/hour). Re-authentication is required. A Google-only account first calls
   `POST /v1/me/deletion-nonce`, gets a Google ID token minted with that nonce (same pattern as key changes), and sends it:
   the token must be valid, verified-email, linked to this account, issued within 5 minutes, and carry the live nonce, which
   is spent in the same transaction (no replay). Status becomes `pending_deletion`; all `sessions` and
   `push_tokens` rows are deleted, so every token stops working at once. An `account_purge` job is scheduled for
   request time + 30 days. Repeat requests return the same date and queue one job.
2. Signing in with the password or Google during the 30 days cancels the job and restores `active`. The sign-in response
   carries `deletionCancelled: true` and the web and mobile apps tell the person. From the request until then, no owner
   notification row or owner email is created (`getNotifiableOwner`); after cancelling, they resume.
3. At the due time the job runs `purgeAccount`: files of removed capsules are deleted first (outside the transaction, safe
   to retry); then one transaction detaches kept capsules, removes the rest, cancels their jobs, deletes the user row.
   A failure rolls everything back and the job retries. Early or cancelled runs are no-ops.

## What is kept / removed
| Data | After purge |
|---|---|
| Sealed, sealing and unlocked capsules that are not in the trash, whether or not any recipient is reachable | Kept. `owner_id` null, `owner_deleted_at` set, owner key wrap removed. Ciphertext, unlock time, jobs untouched |
| Drafts and trashed capsules, and their media/jobs/recipients/notifications | Deleted |
| Profile, password hash, keysets, sessions, push tokens, notifications, avatar | Deleted |
| Audit rows (`account.deletion_requested`, `.cancelled`, `.purged`) | Kept: user id, timestamps, counts. No retention period set |
| `capsules.owner_key_wrap` of kept capsules | **Removed** at purge (migration 0018, see below) |

## Policy deviations reviewed and how each was resolved
1. **Owner key wrap: resolved, removed.** Guard `tc_guard_capsule_key` (0016) exists so that no buggy or older server path can
   replace or drop a capsule's wrap, which would lock the owner out of their own capsule. It protects the owner's access, not
   sealed-content immutability (that is `content_doc_enc` plus the seal checks). The wrap is only ever unwrapped with the
   owner's master key; recipients open with the key in their link and never use it (checked: no reveal/reply/unlock path reads
   it; `isNewFormatCapsule` falls back to the content header). When the owner's keyset is erased the wrap is unreadable.
   Migration 0018 narrows the guard instead of removing it: the wrap may become NULL only when, in one statement, `owner_id`
   goes from set to NULL, `owner_deleted_at` is set, and the transaction has named that same owner in `tc.owner_purge`
   (set only by the purge). Replacing a wrap, removing it any other way, or naming a different owner are still refused (tested).
2. **Sealed capsules with no reachable recipient: resolved, now kept.** Retention depends only on state (sealed, sealing,
   unlocked) and not being in the trash.
3. **Notifications during the grace period: resolved.** Suppressed from the request; restored on cancel (tested).
   Recipients are never told about the deletion.
4. **Google-only accounts: implemented, needs real-credential verification.** Web only (mobile has no Google sign-in, so
   such an account cannot use the phone app; the mobile screen points to the website). Tested with locally signed tokens;
   not exercised against real Google (needs `GOOGLE_OAUTH_WEB_CLIENT_ID` configured and a Google account).
5. **Trashed capsules are still removed.** The owner had already thrown them away. Say if trashed sealed capsules should be kept.
6. **Withdraw after deletion is impossible** for kept capsules (no owner). Stated on the public page and in the app.
7. Latent bug fixed: `media_items.uploader_id` had no delete rule and would have blocked any purge.

## Known limits
- Capsules claimed from a guest session keep `guest_session_id`; the session is already marked claimed so it cannot re-claim them.
- Backups: database and off-site backups hold deleted data until they expire. No retention period is defined.

## Needs legal confirmation (nothing invented)
Retention of recipient contact data and capsule ciphertext after the owner leaves; retention period and content of audit
rows; whether recipient replies may be kept; lawful basis and notice for recipients; backup retention (database backups
and off-site copies still hold deleted data until they expire; periods not defined).
