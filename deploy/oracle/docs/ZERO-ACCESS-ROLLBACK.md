# Rolling back after migration 0016 (new-format keys)

"Previous release" is `main` at `1b4cee8`, the server this migration was tested against. Verified
2026-12-14 on disposable local databases only.

## Before you roll back: check which case you are in

```sql
select count(*) from users where crypto_version = 'v2';
-- New-format content, including guest capsules, which have no account:
select count(*) from capsules
 where substring(content_doc_enc from 1 for 3) = '\x544302'::bytea
    or substring(owner_key_wrap from 1 for 3) = '\x544302'::bytea;
select tgname, tgenabled from pg_trigger where tgname like 'tc_guard%' order by 1;  -- both 'O'
```

| Case | Roll back? |
|---|---|
| `TC_V2` has never been on | Yes. The only differences are the two password flows below. |
| `TC_V2` has been on, no `v2` account yet | Possible, but accounts created keyless meanwhile can be given older keys, permanently. |
| Any `v2` account or any new-format capsule exists | **No. The old server is not a safe target**: it can overwrite new-format drafts and hand guest capsules to accounts that cannot open them. Set `TC_PAUSE_CREATION=on` on the new release and fix forward. |

## The routine rollback

Unchanged: restore the previous `IMAGE_TAG` and `docker compose up -d` (see `RELEASE.md`). It re-runs
the previous image's migrate step, which does nothing on the migrated schema. Nothing in the release
scripts drops or disables the database guards, and they survive dump and restore. **Disabling a guard is
never part of a rollback.** Restoring a database dump taken before 0016 would remove them, and would
also lose data: that is disaster recovery, not rollback.

## What rolling back removes

Everything enforced by the application: account permissions, new-format content checks, the refusal of
capsule links in requests, the new log masking in the API, and **both switches** (the previous server
ignores `TC_V2`, `TC_PAUSE_CREATION` and `TC_PAUSE_EXEMPT_IPS`, so there is no pause on it). Only the two database guards remain:
older key columns cannot be changed outside the new re-wrap flow, and a capsule's key wrap cannot be
replaced or removed. The proxy's log rules are deployed separately and stay.

## What the previous server can and cannot do

| Action | Result |
|---|---|
| Older account: sign in, create, write, seal | Works. |
| Older account: change password | **Fails (500).** Password and wrap stay as they were. |
| Older account: reset with recovery code | **Fails (500), and the reset link is used up.** Request a new one. |
| Older account: reset without recovery code | Works; wraps kept. |
| Keyless account: change or add a password | Works, and **turns it into an older-key account, permanently.** |
| `v2` account: sign in, list, reset password without a wrap | Works; no older wrap is served. |
| `v2` account: change password | Fails (500), guard. |
| `v2` account: keys | No key endpoints (404). The old web app cannot decrypt anything of theirs. |
| `v2` draft: overwrite with older content, then seal | **Allowed. Nothing stops it.** |
| `v2` capsule key wrap: replace or remove | Refused by the guard. |
| `v2` sealed capsule: scheduled unlock, reveal API | Works and serves the stored ciphertext, but the old web app has no `/o/` page, so the recipient cannot open it. |
| Guest capsule in the new format: claim at sign-up | **Allowed**, into an older account with no usable key wrap. |

## Emergency only: letting the previous server re-wrap an older password

Needs explicit approval at the time. It opens the older key columns to any writer until re-enabled.

```sql
alter table users disable trigger tc_guard_account_keys;
-- the one password change
alter table users enable trigger tc_guard_account_keys;
select tgname, tgenabled from pg_trigger where tgname like 'tc_guard%' order by 1;  -- both 'O'
```

Prefer asking the person to reset without the recovery code, or returning to the new release.

## Fix forward

1. `TC_PAUSE_CREATION=on`, `TC_PAUSE_EXEMPT_IPS` empty, `docker compose up -d`. Reading, unlocking and delivery continue.
2. Keep `TC_V2=on`. Turning it off lets older-key writes resume beside new-format accounts.
3. Fix, tag, release as usual; verify through the exemption (cutover step 8) before lifting the pause.
4. Data loss or corruption only: restore a backup (RESTORE.md). It loses everything written since.

## Website and Android

Website: `Deploy Web` with `promote_version`. Roll it back **before** an API rollback, never after. Android cannot
be recalled from a phone; while the API is paused it shows the pause and keeps reading.
