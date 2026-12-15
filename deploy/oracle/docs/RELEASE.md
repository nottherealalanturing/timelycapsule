# Releasing to Oracle (tc-app)

Automated releases run these same two steps from GitHub Actions: see `deploy/DEPLOY.md`. This page is the by-hand path.

Two steps, kept apart on purpose:

1. **Ship the image** (your Mac): `deploy/oracle/release.sh <tag>` (set `TC_SSH_HOST=tc-app-wg` when only the WireGuard path is allowed; default `tc-app`) builds the image for amd64 and loads it on tc-app. It refuses unless the tag points at a commit on `origin/main`. It starts nothing.
2. **Switch** (tc-app): `sudo /opt/timelycapsule/tc-switch <tag>` runs the database migration alone, and only if that passes replaces api, worker and scheduler.

Why the migration runs alone: `docker compose up -d` removes and recreates api/worker/scheduler *before* it runs the migration, so a migration that fails used to leave all three stopped. Tested on 2026-12-02.

For a release onto an empty database (nothing from the old one kept), follow `FRESH-START.md` instead of switching directly.

## First run on Oracle (once)

`tc-switch` has never been run on the real tc-app. It was exercised against an isolated local compose stack only (section "What was tested"). Before the first real release:

| Requirement | Check |
|---|---|
| Install the script root-owned, executable | `sudo install -m 0755 -o root -g root tc-switch /opt/timelycapsule/tc-switch` (copy it up with `scp` first; it is not shipped by `release.sh`) |
| Run it with `sudo` | `sudo /opt/timelycapsule/tc-switch v2026.12.3`. Inside, it calls `sudo docker ...`, which is a no-op as root. Over SSH use a session that can `sudo` without a prompt (`sudo -n true` must succeed), or the run stops at a password prompt between steps |
| `bash`, `awk`, `mktemp`, `sed`, `head`, `cp` | present on stock Ubuntu. No GNU-only flag is needed by the script itself (`cp -p` keeps the mode of `.env`) |
| Docker Compose v2 plugin | `docker compose version` (the script uses `compose run -T`, `compose ps -q`) |
| `/opt/timelycapsule/.env` has an `IMAGE_TAG=` line | and mode 0600; the script keeps the mode on the file it writes |
| Compose file and `.env.production` in `/opt/timelycapsule` | the script `cd`s there. Override with `TC_DIR` only for tests |
| The image is already on the host | `release.sh` did it. The script refuses (exit 2) if `timelycapsule-api:<tag>` is missing |
| Be present for the first real run | read the output; do not run it unattended |

Manual equivalent (also printed by `release.sh`): save `.env` as `.env.pre-<tag>`, set `IMAGE_TAG`, `sudo docker compose run --rm -T migrate`, stop if it fails, then `sudo docker compose up -d`. Step 1 of the manual form uses `sed -i`, which is fine on Ubuntu (GNU sed) and not on macOS.

## Migration rule

Between the migration and `up -d` the **previous** app version keeps serving, and after a rollback it runs against the **new** schema. So every migration must work with the previous release: add first, remove in a later release. (Verified: v2026.11.3 ran healthy against the schema migrated by v2026.12.2.) **Migration 0016 is a deliberate partial exception: read `ZERO-ACCESS-ROLLBACK.md` before rolling back a release that includes it.**

## Exit codes and what to do

| Exit | Meaning | State | Do |
|---|---|---|---|
| 0 | Switched, api healthy | new tag running | Record `tag`, commit, image id in the RUNBOOK |
| 2 | Refused: bad tag, no `.env`/`IMAGE_TAG`, image not on host, cannot `cd` | nothing changed | Fix the cause, run again |
| 10 | Migration failed | **nothing replaced**; api/worker/scheduler untouched on the old tag; `.env` restored; the migration is one transaction so the schema is not half-changed | Read the error, fix the release, build a **new** tag |
| 20 | Migration applied, `up -d` failed | migration **applied**; some services may be recreated and **api may be down** (seen: api `Created`, worker and scheduler on the new tag) | Remove the cause (port in use, memory, disk). Either re-run `tc-switch <tag>` (the migration is a no-op the second time), or go back: `cd /opt/timelycapsule && cp .env.pre-<tag> .env && sudo docker compose up -d` |
| 30 | Switched but api not healthy within `TC_HEALTH_WAIT_S` (default 120 s) | new tag running, api `unhealthy`; no automatic rollback | `sudo docker compose logs api`; fix and re-run, or go back with the same `cp .env.pre-<tag> .env && sudo docker compose up -d` |

Rollback never removes images, and the script never deletes the previous `.env.pre-*` copy after a switch.

## What was tested (local only, isolated compose projects, never production)

Real production image `v2026.11.3` as the old release, `v2026.12.2` (real migration 0015) as the new one, throwaway Postgres.

| Case | Result |
|---|---|
| Failing migration (`v2026.12.1`) | exit 10, containers byte-identical before/after, `.env` restored, schema unchanged (`f1-evidence/f1-phase0-switch-test`) |
| Success after that failure | exit 0, healthy, 16 migrations, default changed |
| Migration ok, `up -d` fails (host port already taken) | exit 20, 16 migrations, api left `Created` (down); rollback with `cp .env.pre-<tag> .env && up -d` restored `v2026.11.3` healthy on the migrated schema; after freeing the port, `tc-switch` re-run exit 0 healthy |
| Migration ok, api never healthy | exit 30 after 20 s, api `unhealthy`; same rollback restored healthy; after the fault was removed, `tc-switch` re-run exit 0 healthy |
| `.env` mode | 0600 kept on `.env` and on `.env.pre-<tag>` with no GNU `chmod --reference` |

Not tested: the script on real tc-app (sudo behaviour, real `.env.production`, arm64 host), and a failure between migrate and `up -d` that is not a compose error (power loss, SSH drop mid-run). If SSH drops during the run, use `tmux` or `nohup` for the real thing, then check `docker compose ps` and `.env`.
