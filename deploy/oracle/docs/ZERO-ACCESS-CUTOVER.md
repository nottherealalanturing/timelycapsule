# Cutover to zero-access (format v2)

**Nothing here has been run against production. Each step needs the owner's approval.** Rollback limits:
[ZERO-ACCESS-ROLLBACK.md](ZERO-ACCESS-ROLLBACK.md).

## Before the day: all must be true
1. An independent cryptographic review is done and no critical finding is open.
2. Real R2 has passed: [R2-VERIFICATION.md](R2-VERIFICATION.md). A local stand-in does not count.
3. The rehearsal on a real backup has passed (step 1).
4. In GitHub settings, `AUTO_DEPLOY_API` and `AUTO_DEPLOY_WEB` are unset or not `true`, so merging deploys nothing.
5. In the R2 dashboard, the production bucket's CORS rule still exposes `ETag` for `https://timelycapsule.com`.
6. Accepted: **once `TC_V2` is on, the Android app released before this change cannot register accounts or create
   capsules**, and older accounts in it become read-only. Reading and `/c/` links keep working. It cannot open
   `/o/` links; they open in the phone's browser.
7. Accepted: older web accounts become read-only (read, archive, trash, withdraw). No edit, no new capsule, no
   replacement link, no reply as sender.
8. The new Android build is signed with the release key, built with the native module, and installed on a
   physical phone. **Do not give it to anyone before step 6**: it needs the new API with `TC_V2` on.
9. The branches are committed, reviewed, merged and tagged (`vYYYY.M.N`). Note the current `IMAGE_TAG` on tc-app
   and the current website Version ID: both are needed to go back.

## Order that matters
- **API before website, and both before Android.** The new website sends a `TC-Protocol` header that the previous
  API's cross-origin rules refuse, so against the old API it cannot do anything at all. The new Android app needs
  endpoints the old API does not have.
- **If the API is rolled back, roll the website back first.**

## Steps

### 1. Backups and a rehearsal on real data
On tc-db: `sudo systemctl start tc-pg-backup.service`, then confirm a new `.dump` in `/var/backups/tc-db` and
that the off-site upload succeeds (`sudo systemctl start tc-pg-offsite.service`).
On the Mac, from a clean checkout of the tag (no `apps/api/.env`), with that backup's files in
`~/tc-recovery/drill` (RESTORE.md §4a):

```bash
deploy/oracle/tc-db/tc-pg-restore-drill ~/tc-recovery/drill NAME
```
```bash
REHEARSE_APP=1 deploy/oracle/tc-db/tc-cutover-rehearse ~/tc-recovery/drill NAME
```
Both must end `RESULT: PASS`. The second migrates a throwaway copy, shows that no existing row changed, that
accounts are classified, that the 16 January 2027 guest capsule keeps its unlock job, and runs new-format
registration, guest, claim, recipient and file checks against the copy with a local object store. It cancels the
copy's pending jobs and push tokens first, so nothing reaches a real person. **Stop if not.** It does not open
existing recipient links (only their hashes are stored): step 5 does.

On tc-db save the inventory: `... < tc-cutover-inventory.sql > before.txt` (command in the file's header).
Delete the restored files afterwards.

### 2. Deploy the server, new format off, creation paused
On tc-app, in `/opt/timelycapsule/.env.production` add `TC_PAUSE_CREATION=on` (no `TC_V2`, no
`TC_PAUSE_EXEMPT_IPS`). Setting the pause in the same restart covers step 3 and leaves no window.
Copy `deploy/oracle/tc-app/Caddyfile` to `/opt/timelycapsule/Caddyfile` (keep the old one). Check and load:
`sudo docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile`, then
`sudo docker compose up -d --force-recreate caddy`.
From the Mac: `deploy/oracle/release.sh vYYYY.M.N`. On tc-app: `sudo /opt/timelycapsule/tc-switch vYYYY.M.N`
(migrates first; replaces nothing if the migration fails).
Expect: `docker compose ps` healthy; `https://api.timelycapsule.com/v1/system/protocol` answers
`{"protocol":"2","v2":false,"creationPaused":true}`.
On tc-db, check the guards: `select tgname, tgenabled from pg_trigger where tgname like 'tc_guard%';` two rows, `O`.

### 3. Pause confirmed
Signing up on the website is refused with "paused". Reading still works.

### 4. Recount
Inventory again: `diff before.txt after.txt` shows only what reading changes (nothing in the capsule, media,
reply, version or guest-capsule lines). **Stop if not.**

### 5. Existing data
Open an existing opened capsule's `/c/` link. Sign in to the existing account and read it. The guest capsule's
row in the inventory is identical; do not open or alter its link before its date.

### 6. New format on, still paused
Add `TC_V2=on` to `.env.production`; `sudo docker compose up -d`. Protocol shows `"v2":true,"creationPaused":true`.

### 7. Release the website
`Deploy Web` on `main` with `upload_only` unticked. Open `/signup`, `/o/x` (the app's own "not available" page,
not a bare hosting 404), and an existing `/c/` link.

### 8. Smoke test, without opening creation to anyone else
**The pause stays on.** Allow only your own address:

1. From the phone or computer you will test with: `curl -s https://api.timelycapsule.com/cdn-cgi/trace | grep ^ip=`.
2. Add `TC_PAUSE_EXEMPT_IPS=<that address>` to `.env.production` (comma separated if you have two, e.g. IPv4 and
   IPv6); `sudo docker compose up -d`.
3. From that address the protocol answer shows `"creationPaused":false`; **from another network (mobile data) it
   must still show `true`. If it does not, remove the line and stop.**

The first new-format account or capsule ends the option of rolling back.

With your own test address:
- [ ] sign up, save the recovery key, set a device passphrase
- [ ] write, attach a file (this is the first real R2 upload), seal with a date a few minutes ahead
- [ ] the notice email arrives and contains no link; copy the `/o/` link yourself
- [ ] after the date: the link opens signed out, the file downloads, a reply arrives
- [ ] as a guest in a private window: create, attach, seal, open the link after its date, then sign up and
      confirm the capsule moved into the account
- [ ] on a second browser: sign in and unlock with the recovery key
- [ ] Settings: replace the recovery key (emailed code); Google sign-in and a Google-confirmed change
- [ ] older account still reads; its `/c/` link still opens
- [ ] on the phone (same network): sign in, open a capsule, open an `/o/` link from closed and from background
- [ ] inventory: the guest capsule row is unchanged

On any failure remove `TC_PAUSE_EXEMPT_IPS`, keep the pause, and fix forward.

### 9. Logs hold no secrets
On tc-app, each must print `0`:
```bash
sudo docker compose logs --no-color api worker scheduler caddy | grep -cE '(k2|p2)=|#k=|/(o|c|r)/[A-Z2-7]{20,}'
```

### 10. Open creation
Only after step 8 and 9 pass: remove `TC_PAUSE_EXEMPT_IPS` and `TC_PAUSE_CREATION`; `sudo docker compose up -d`.
Protocol from any network shows `"v2":true,"creationPaused":false`. Then give out the Android build.

### 11. Watch for a day
| Check | How | Act if |
|---|---|---|
| Containers | `docker compose ps` on tc-app | anything restarting or unhealthy |
| Errors | `docker compose logs --since 1h api worker scheduler \| grep -c '"level":50'` | rising |
| Refusals | same logs, `content_format_rejected`, `keys_required`, `client_upgrade_required` | repeated from one client |
| Scheduled work | `select state, count(*) from scheduled_actions group by state;` on tc-db | anything `failed` |
| Existing data | inventory diff | a guest capsule row changes before its date |
| Database health | `tc-health-watch` (MONITORING.md) | alert |

End with one more inventory and backup.

## If something fails
| Failure | Do |
|---|---|
| Migration fails in step 2 | `tc-switch` has already kept the old version running. Fix, new tag. |
| API unhealthy after switching, `TC_V2` never on | Restore the previous `IMAGE_TAG`, `docker compose up -d`, restore the old Caddyfile. |
| Website broken | `Deploy Web` with `promote_version` = previous Version ID. The old website works with the new API only while `TC_V2` is off or no new-format content exists. |
| Anything after new-format content exists | `TC_PAUSE_CREATION=on`, remove any exemption, fix forward. Never disable a database guard, never start the old server. |
