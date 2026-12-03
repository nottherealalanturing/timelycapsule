# Backups, retention and restore (Oracle deployment)

Every procedure here was rehearsed against a seeded local PostgreSQL 16.15 (same image digest as production) on 2026-11-07; the drill also has negative tests (corrupted, truncated, tampered backups are rejected).

## 1. What exists

| Where | What | Made by | Kept |
|---|---|---|---|
| tc-db `/var/backups/tc-db` | per night (03:15 UTC): `NAME.dump` (pg_dump custom format, all schemas incl. `pgboss`, `drizzle`), `NAME.dump.sha256`, `NAME.globals.sql` (roles, SCRAM password hashes, connection limits), `NAME.manifest.json` (schema hash, exact row counts before/after the dump) | `tc-pg-backup.timer` | **forever**: nothing deletes local backups |
| Backblaze B2 `tc-db-backups/oracle/` | one age-encrypted bundle per night: `NAME.bundle.tar.age` containing the four files above | `tc-pg-offsite.timer` (03:45 UTC), activated 2026-12-03 | per the lifecycle rule, once set (section 2) |
| Oracle | tc-app boot-volume backups (2, manual) | by hand | until you delete them |

`NAME.globals.sql` contains password hashes: treat it as a secret (files are 0600 root, and encrypted off-site).
Capsule contents are end-to-end encrypted by the clients; the database holds ciphertext and key wraps, so a backup never contains plaintext capsule content.

## 2. Retention: exactly what is kept

**Local (tc-db):** unlimited by design (standing rule: no automatic deletion). Growth today is ~120 kB per night (about 45 MB a year); it will grow with data. The health watch alerts at 80 % disk. Pruning is a manual, approved action (list first, then delete named files).

**B2:** meant to be controlled by one bucket lifecycle rule that **you** set once in the B2 console; B2 executes it itself, so the upload key needs no delete rights. **Not set as of 2026-12-03:** until it is, every bundle is kept. The figures below apply once it exists.
`[{ "fileNamePrefix": "oracle/", "daysFromUploadingToHiding": 30, "daysFromHidingToDeleting": 7 }]`
- Rules run once a day. A bundle uploaded on day 0 is hidden by the first run on or after day 30 and permanently deleted by the first run on or after 7 more days: **visible 30-31 days, stored 37-38 days**. Steady state: 30-31 visible nightly bundles plus ~7 hidden ones.
- Hidden = not shown in normal listings but recoverable: with your owner credentials delete the hide marker (B2 console: show "all versions", delete the marker, or `b2 file unhide`).
- Overlap: if other rules match the same files, B2 applies the smallest value of each property. The bucket is currently "Keep all versions", so nothing overlaps; **re-check before adding the rule** (an empty-prefix rule with a short hide time would shorten retention).
- Time-based, not count-based: if uploads silently stopped, copies still expire after ~37 days. Alerts: health watch warns when no off-site upload succeeded in 30 hours; external ping (healthchecks.io) covers the case where the whole host is down. Local copies are unaffected.
- Recovery point (RPO) = up to 24 h (nightly). Recovery time for the current size: seconds to minutes; scale tested only with seeded data (31 rows): re-run the drill after real data exists.

## 3. Monthly restore drill (proves a backup works; never touches production)

Run on a machine with spare RAM (your Mac), not tc-db:
```bash
# 1. get one backup bundle (from B2 with the age identity) or copy files from tc-db into ./drill/
mkdir -p drill && cd drill
age -d -i ~/tc-backup-identity.txt NAME.bundle.tar.age | tar -x
# 2. restore into a scratch PostgreSQL (same image as production) and verify
/path/to/tc-pg-restore-drill .            # newest backup in the directory; or: tc-pg-restore-drill . NAME
```
PASS means: sha256 matches; globals define `tc_app`; `pg_restore --exit-on-error` succeeded; schema hash equals the manifest; every table's restored row count is within the manifest's before/after counts; `tc_app` can read its tables. Exit code 0 = PASS. Record date and result in the execution log.

## 4. Fetching a backup from B2

Needs a B2 key with `listFiles`/`readFiles` on prefix `oracle/` (your owner key works) and the age identity.
```bash
export RCLONE_CONFIG_B2_TYPE=b2 RCLONE_CONFIG_B2_ACCOUNT=<keyId> RCLONE_CONFIG_B2_KEY=<appKey>   # type them, do not paste into chat/history
docker run --rm -e RCLONE_CONFIG_B2_TYPE -e RCLONE_CONFIG_B2_ACCOUNT -e RCLONE_CONFIG_B2_KEY rclone/rclone@sha256:7cbeec24a44f206067597c0368be4de90ae19a64d5113c7d1938bd737a81e466 lsf B2:tc-db-backups/oracle/ | tail
docker run --rm -e RCLONE_CONFIG_B2_TYPE -e RCLONE_CONFIG_B2_ACCOUNT -e RCLONE_CONFIG_B2_KEY -v "$PWD":/out rclone/rclone@sha256:7cbeec24a44f206067597c0368be4de90ae19a64d5113c7d1938bd737a81e466 copyto B2:tc-db-backups/oracle/NAME.bundle.tar.age /out/NAME.bundle.tar.age
```

### 4a. Exact recovery from an off-site bundle into an isolated temporary database (Mac, never production)

Needs: Docker, the age identity (password manager or offline copy), a B2 key that can read `oracle/` (your owner key is fine), and `tc-pg-restore-drill` from this repo. Nothing here connects to, or writes to, tc-db or the live `timelycapsule` database: the restore runs in a throwaway container with no network and tmpfs storage that the drill removes on exit.

```bash
umask 077; mkdir -p ~/tc-recovery/drill && cd ~/tc-recovery
export RCLONE_CONFIG_B2_TYPE=b2 RCLONE_CONFIG_B2_ACCOUNT=<keyId> RCLONE_CONFIG_B2_KEY=<appKey>      # type them; not in chat or history
R() { docker run --rm -e RCLONE_CONFIG_B2_TYPE -e RCLONE_CONFIG_B2_ACCOUNT -e RCLONE_CONFIG_B2_KEY -v "$PWD":/out rclone/rclone@sha256:7cbeec24a44f206067597c0368be4de90ae19a64d5113c7d1938bd737a81e466 "$@"; }      # a function, so it works in both bash and zsh
R lsf B2:tc-db-backups/oracle/ | grep bundle | tail -3                 # pick NAME (newest first with: sort | tail)
R copyto B2:tc-db-backups/oracle/NAME.bundle.tar.age /out/NAME.bundle.tar.age
age -d -i ~/tc-backup-identity.txt NAME.bundle.tar.age | tar -x -C drill   # the identity comes from your password manager/offline copy
/path/to/repo/deploy/oracle/tc-db/tc-pg-restore-drill drill NAME        # exit 0 = PASS (sha256, globals, pg_restore, schema hash, row counts, tc_app read)
```

PASS prints one `ok` line per check, including `schema hash equals manifest` and the table counts within the manifest's bounds. For a representative-records check, the drill's own query reads every table; to look yourself, start the same image with the extracted dump and run `select count(*) from users` (compare with `NAME.manifest.json`).

The temporary database is the drill's container; it is removed automatically (`docker ps -a | grep tc-restore-drill` must print nothing). Delete `~/tc-recovery/drill` when finished (it holds the decrypted dump and the roles/password-hash file).

To restore for real afterwards, use Procedure B or C below with the extracted `NAME.dump` and `NAME.globals.sql`.

### 4b. Reading an R2 inventory manifest

```bash
R copyto B2:tc-db-backups/oracle/r2-manifest/NAME.jsonl.gz.age /out/NAME.jsonl.gz.age
age -d -i ~/tc-backup-identity.txt NAME.jsonl.gz.age | gunzip > manifest.jsonl
head -1 manifest.jsonl; tail -1 manifest.jsonl          # header (counts, bytes, listing hash) and the database comparison
```

The manifest is an inventory: it says what existed, not the bytes. A lost media object cannot be restored from it.

## 5. Procedure B: damaged data in production (database server intact)

Rehearsed. Nothing is deleted: the damaged database is kept under a new name.
1. Decide the restore point (a backup from before the damage). Fetch/unpack it (section 4/3 step 1) onto tc-db, or use the local file.
2. On tc-app: `cd /opt/timelycapsule && sudo docker compose stop api worker scheduler` (Caddy may stay up).
3. On tc-db (as tc_admin over the local socket):
```bash
sudo docker exec tc-postgres psql -U tc_admin -d postgres -c "create database timelycapsule_restore owner tc_app"
sudo docker exec -i tc-postgres pg_restore -U tc_admin -d timelycapsule_restore --exit-on-error < NAME.dump
sudo docker exec tc-postgres psql -U tc_admin -d timelycapsule_restore -c "select count(*) from users"   # compare with NAME.manifest.json
sudo docker exec tc-postgres psql -U tc_admin -d postgres \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('timelycapsule','timelycapsule_restore') and pid<>pg_backend_pid()" \
  -c "alter database timelycapsule rename to timelycapsule_damaged_$(date -u +%Y%m%d)" \
  -c "alter database timelycapsule_restore rename to timelycapsule"
```
4. `sudo docker compose up -d` on tc-app; check `/health`, logs, row counts. Keep `timelycapsule_damaged_*` until you approve its removal.
5. Undo: stop the stack and rename the two databases back.

## 6. Procedure C: tc-db lost (new instance)

1. Provision the VM and the 50 GB data volume as in `RUNBOOK.md`; bring up PostgreSQL through the init gate (`tc-pg-preflight`, `tc-pg-init-gate`, `tc-postgres.service`) so it is initialised exactly like production.
2. Apply roles: `docker exec -i tc-postgres psql -U tc_admin -d postgres -v ON_ERROR_STOP=0 -q < NAME.globals.sql` (one expected error: `role "tc_admin" already exists`; the file also restores `tc_app` with its password hash and `CONNECTION LIMIT 24`, so `DATABASE_URL` on tc-app keeps working unchanged).
3. `create database timelycapsule owner tc_app`, then `pg_restore -U tc_admin -d timelycapsule --exit-on-error < NAME.dump`.
4. Check `pg_hba.conf` allows `tc_app` from tc-app's private IP only; verify login from tc-app, then start the stack.
5. Run `tc-pg-backup` once and the drill on its output.

## 7. Procedure D: tc-app lost
The stack is reproducible: compose files and Caddy config are in the repo (`deploy/oracle/tc-app`), images are rebuilt with `release.sh` from the tag. **The only irreplaceable files are `.env.production` (secrets) and the Origin CA private key**; keep both in your password manager. Losing the JWT keys signs users out (no data loss); losing `GATE_TOKEN_SECRET` invalidates outstanding gate tokens.
