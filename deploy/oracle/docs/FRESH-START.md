# Fresh-start release (empty production database)

Requirement: nothing in production is kept (no users, capsules, guest sessions). The new release must start on a database that is genuinely empty and be migrated from migration 0000 to 0015 in one pass. **Do not run `tc-switch` against the current database**: it would apply 0015 to the old data and call that a fresh install.

## Facts (read-only, 2026-12-02)
- PostgreSQL 16.15 in container `tc-postgres` on tc-db, data on the 50 GB volume at `/srv/pgdata` (1% used). One application database, `timelycapsule`, owned by the non-superuser role `tc_app` (24 connections max). Admin role `tc_admin` is reachable only through `docker exec` (peer map); TCP for it is rejected.
- `pg_hba.conf` allows exactly one remote entry: database `timelycapsule`, user `tc_app`, from 10.0.0.232 (tc-app), scram-sha-256. Everything else is rejected.
- tc-app reaches it through `DATABASE_URL` in `/opt/timelycapsule/.env.production` (not printed or changed). The URL names the database `timelycapsule`.
- Current database fingerprint: oid **16384**, 15 migrations, 43 tables (drizzle 1, pgboss 12, public 30), 0 users, 0 capsules, 0 recipients, 0 guest sessions, 1 outbound email row.
- `db:migrate` creates the extension `citext` itself, then applies every migration inside drizzle's transaction. `tc_app` may do that (citext is a trusted extension and `tc_app` owns the database). The worker and scheduler create the `pgboss` schema on first start.
- The nightly backup (`tc-pg-backup`) dumps the database named `timelycapsule`; the 29 existing dumps are untouched by this procedure.

## Method (recommended): rename the old database, create a new one with the same name
Nothing in `.env.production`, `pg_hba.conf` or the backup job changes, because the name `timelycapsule` now simply points at the new empty database. The old database is kept under a legacy name and cannot be reached by the application: its name matches no `pg_hba` entry and we also set `ALLOW_CONNECTIONS false` on it. Nothing is deleted.

Needs the three application services stopped for a few minutes (a database with connections cannot be renamed). There are no users, so nothing is lost; the API returns 502 from Caddy meanwhile.

1. **Record the legacy fingerprint** (read-only; expect oid 16384, 15 migrations, 43 tables).
   Save the check script once on your Mac as `state.js` (the file is in this folder: `fresh-check.js`) and run:
   ```bash
   ssh tc-app-wg 'cd /opt/timelycapsule && sudo docker compose run --rm -T --no-deps -w /app/apps/api -e CODE="$(cat)" migrate sh -c "node -e \"\$CODE\""' < deploy/oracle/docs/fresh-check.js
   ```
2. Ship the image and install `tc-switch` (no effect on running services): see `RELEASE.md`, with `TC_SSH_HOST=tc-app-wg deploy/oracle/release.sh <tag>`.
3. **Stop the app services** (approval; brief downtime):
   ```bash
   ssh tc-app-wg 'cd /opt/timelycapsule && sudo docker compose stop api worker scheduler && sudo docker compose ps -a --format "{{.Service}} {{.State}}"'
   ```
   Expect api, worker, scheduler `exited`, caddy `running`.
4. **Swap the databases** on tc-db. The first query must return 0 (no connections); stop if it does not. Dated legacy name: `timelycapsule_legacy_20261202`.
   ```bash
   ssh tc-db-wg 'P() { sudo docker exec tc-postgres psql -U tc_admin -d postgres -X -v ON_ERROR_STOP=1 -At -c "$1"; }
   [ "$(P "select count(*) from pg_stat_activity where datname=$$timelycapsule$$")" = 0 ] || { echo STOP: connections still open; exit 1; }
   P "ALTER DATABASE timelycapsule RENAME TO timelycapsule_legacy_20261202"
   P "ALTER DATABASE timelycapsule_legacy_20261202 ALLOW_CONNECTIONS false"
   P "CREATE DATABASE timelycapsule OWNER tc_app TEMPLATE template0 ENCODING $$UTF8$$ LC_COLLATE $$en_US.utf8$$ LC_CTYPE $$en_US.utf8$$"
   P "select datname, pg_get_userbyid(datdba), oid from pg_database where datname like $$timelycapsule%$$ order by oid"' </dev/null
   ```
   Expect two rows: `timelycapsule_legacy_20261202 | tc_app | 16384` and `timelycapsule | tc_app | <new oid, different>`.
5. **Hard gate: prove the target is empty, before anything migrates** (same command as step 1). Required output: `"db":"timelycapsule"`, `"usr":"tc_app"`, `oid` **not 16384**, `"tables":0`, `"has_drizzle":false`, `"migrations":0`. If any differs, do not continue.
6. **Migrate from empty and start the new release** (migration alone first, services only if it succeeds), inside tmux:
   ```bash
   ssh -t tc-app-wg 'tmux new -A -s release "sudo /opt/timelycapsule/tc-switch <tag>"'
   ```
   Expect "migrations applied", "OK: running <tag>, api healthy", exit 0.
7. **Verify fresh and complete** (same check): `"db":"timelycapsule"`, new oid, `"tables":43`, `"has_drizzle":true`, `"migrations":16`. Public health: `curl -sk --resolve api.timelycapsule.com:443:127.0.0.1 https://api.timelycapsule.com/health` gives 200. `announce_on_seal` default is `false`.
8. **Web** (after step 7): run the manual GitHub workflow "Deploy Web" from the merged commit. It builds from the committed `apps/web/.env.production` (API `https://api.timelycapsule.com/v1`) and `assert-production-build.mjs` must pass. It publishes to Cloudflare: your explicit go at that moment.

## Reverting step 4 (nothing is deleted either way)
Stop the app services, then: `ALTER DATABASE timelycapsule RENAME TO timelycapsule_failed_<date>; ALTER DATABASE timelycapsule_legacy_20261202 RENAME TO timelycapsule; ALTER DATABASE timelycapsule ALLOW_CONNECTIONS true;`, set `IMAGE_TAG` back and `docker compose up -d`.

## What happens to the old database and volume
The old data stays in the same PostgreSQL instance on the same volume as `timelycapsule_legacy_20261202`, closed to connections, about 10 MB. The volume, the container and all 29 nightly dumps are untouched. Dropping the legacy database is a separate, later decision (it is not part of this release).

## What can still go wrong
- Skipping step 4 and running `tc-switch` applies 0015 to the old database. Step 5 exists to catch exactly this: `tables` is 0 only on a new database.
- The nightly backup keeps working but now dumps the new database. Off-site backups remain disabled (unchanged).
- R2 objects and Resend state are not touched; with zero capsules in the old database there is nothing in R2 that a user depends on.
