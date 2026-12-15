# Account deletion: lifecycle proposal (for owner approval)

Status: policy APPROVED IN PRINCIPLE by the owner on 2026-12-15; NOT implemented. Nothing here is active.

## Approved policy (owner, 2026-12-15) — supersedes the open choices below

1. Sealed and already-unlocked capsules survive deletion.
2. They are detached from the deleted owner, not deleted.
3. Recipient links, encrypted content and scheduled unlock/delivery jobs are preserved.
4. Unsealed drafts and their media are deleted.
5. Profile information, credentials, key material, sessions and notification information are removed.
6. Existing recipient replies are preserved where appropriate.
7. After deletion, new replies to retained capsules are disabled (none that nobody can read are accepted). This replaces item 4 of the proposal below.
8. 30-day grace period: the account is disabled, and successful reauthentication cancels the pending deletion.
9. Recipients are not told that the owner deleted their account.
10. Only the minimum audit information and encrypted delivery data needed to honour existing capsule commitments is kept.

Qualifications: no legal retention periods are invented; retention categories must be documented and anything needing legal confirmation identified; destructive deletion is not implemented until the lifecycle is reviewed against the real database relationships and job processing; tests must prove sealed capsules, recipients, media needed for delivery and scheduled jobs survive; deleted accounts must not reach their former capsules or account data.

The original proposal follows for reference.

---

Original status line: PROPOSAL. Nothing here is implemented or active. No deletion route exists in the API and none is reachable from the app.

## What the code does today (verified in `apps/api/src/db/schema`)

- `capsules.owner_id` is `ON DELETE CASCADE` from `users`. A plain `DELETE FROM users` would therefore delete the person's capsules, and through further cascades their versions, recipients, replies and media rows. It would also remove any scheduled unlock for them. This is exactly the outcome you said you do not want, so deletion must NOT be implemented as a row delete.
- `media_items.uploader_id` references `users` with no `ON DELETE` rule, so a row delete would be refused while uploads exist.
- `capsules.owner_id` is already nullable (unclaimed guest capsules have no owner), so an ownerless sealed capsule is a state the schema and the delivery code already handle.
- `capsules.content_doc_enc` and `owner_key_wrap` are ciphertext. Recipients open capsules with the key in their link, not through the owner's account, so delivery does not need the owner to exist.
- Other tables hang off `users` with cascade (sessions, keysets and key history, notifications, billing, organisation rows, API-facing profile data). `guest_sessions.claimed_by_user_id` and `contacts.linked_user_id` use `SET NULL`.

## Proposed policy (matches your stated preference)

1. **Sealed capsules are kept and still delivered.** On deletion, each sealed capsule is detached from the user (`owner_id` set to NULL, owner-only wrap removed) rather than deleted. Its unlock job, recipient links and email delivery continue unchanged. A capsule that is already unlocked is kept for its recipients in the same way.
2. **Drafts and unsealed capsules are deleted**, with their media, because nobody else can open them.
3. **Recipients and shared links keep working.** Recipient tokens and the keys in links are untouched. Replies already sent stay with the capsule.
4. **Replies and notices to the former owner stop.** With no owner, "opened" and "reply received" emails are not sent, and nothing is queued for a deleted address. Replies from recipients are still accepted and stored encrypted, but nobody can read them, because the thread key is derived from the owner's keys. The reply form should say so. This is a trade-off that needs your decision (see below).
5. **Personal data removed immediately:** email, display name, handle, avatar, birthday, timezone and locale, password hash, TOTP secret, key material and recovery wraps, sessions and refresh tokens, notification preferences and history, contacts, draft capsules and their media.
6. **Retained, and why (needs your and counsel's confirmation):** the sealed capsule ciphertext and its recipient delivery data (needed to honour delivery); a minimal tombstone (user id, deletion time) so audit rows stay consistent; billing/tax records only if billing ever exists and the law requires them; abuse and security logs for a stated period. I have not invented retention periods. You must supply them.
7. **Confirmation and reversal:** the person confirms in the app by re-entering their password (or the provider sign-in for OAuth-only accounts) and typing a confirmation word, and an email is sent to the address on file. Proposed grace period: the account is disabled and hidden immediately, and everything in item 5 is erased after a waiting period you choose (for example 14 or 30 days); sign-in during the period cancels the deletion. After the period it cannot be reversed. This is a policy choice for you.
8. **Recovery key and unlock reminders:** the owner is told before deleting that they will no longer be able to read replies to sealed capsules and that sealed capsules cannot be edited or recalled.

## Needed work (not started)

- API: `POST /account/deletion` (re-auth, start grace period), `DELETE /account/deletion` (cancel), a worker job that performs steps 1, 2 and 5, and schema changes (deletion status on `users`, nullable uploader handling, no cascade on sealed capsules). Tests that prove a sealed capsule and its unlock job survive.
- Mobile and web: Settings entry, confirmation screen, status banner during the grace period.
- Public deletion page (a draft is below) that can only go live when the flow works.

## Decisions I need from you

1. Approve item 1 (keep and deliver sealed capsules) and item 4 (replies to a deleted owner are stored but unreadable) or choose another behaviour.
2. Grace period length, or immediate deletion.
3. Retention periods and any legal basis for retaining data.
4. Whether recipients should be told when an owner has deleted their account.

## Draft public page text (not published)

> To delete your TimelyCapsule account, open Settings in the app or on timelycapsule.com and choose Delete account. [Owner: confirm wording after approval of the policy above.] Your personal details and unsent drafts are removed. Capsules you have already sealed stay sealed and are still delivered to the people they are for. [Owner: retention periods.]
