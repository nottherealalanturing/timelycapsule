# Deploying TimelyCapsule

Production is the API on Oracle Cloud Always Free (tc-app, tc-db) and the website on Cloudflare (static assets).

> **The AWS deployment is obsolete.** The `Deploy` workflow (`.github/workflows/deploy.yml`), which built a GHCR image
> and deployed it to an EC2 VM, has been removed. `docker-compose.prod.yml` and `.env.production.example` at the
> repository root described that VM; they are not used by production.

## What happens when a PR is merged into `main`

1. `CI` runs on the merge commit.
2. If CI succeeds, `Deploy API` and `Deploy Web` start. Each deploys only if its switch is on (repository variable
   `AUTO_DEPLOY_API` / `AUTO_DEPLOY_WEB` equal to `true`) and the commit is still the newest on `main`.
3. With a switch off or unset, the run records "Not deploying" and does nothing.

### Which changes deploy

A switch being on is not enough: the run is skipped when nothing relevant changed **since the last recorded
deployment** (tags `deployed/api/*`, `deployed/web/*`), so a failed or skipped run is not forgotten. The rules are a
deny-list in `deploy/ci/pipeline.py`: **a path nobody listed deploys**.

| Never deploys anything | Also ignored by the API | Also ignored by the website |
|---|---|---|
| `*.md`, `plan/`, `apps/mobile/`, `deploy/oracle/docs/`, `deploy/oracle/tc-db/`, `deploy/oracle/tests/`, `deploy/backup/`, `deploy/Caddyfile`, the compose files, `.env.production.example`, `ci.yml` | `apps/web/`, `packages/ui-web`, `packages/crypto`, `packages/eslint-config`, `deploy-web.yml`, tc-app's `Caddyfile`, health watch, IP updater, `tc-secret` | `apps/api/`, `deploy/oracle/`, `deploy-api.yml`, `deploy-api.sh` |

So root `package.json`, the lockfile, `tsconfig.base.json`, `turbo.json`, `.dockerignore`, `packages/contracts` and
`packages/core` deploy both. A lockfile change made only for the mobile app also deploys both. Manual runs ignore these
rules. With no record at all, the first automatic run deploys.

The two workflows are independent, and the website usually finishes first, so **an API change must work with both
the old and the new website**. If another commit lands while CI runs, the older one is skipped.

## API (Oracle): `Deploy API`

1. Gate: CI passed for a push to this repository's `main`.
2. A release tag `vYYYY.M.N` is created on the commit and pushed (an existing tag on that commit is reused).
3. A temporary WireGuard tunnel and SSH connection to tc-app are opened, as `tc-deploy`, limited to `tc-ci-gate`.
4. `deploy/ci/deploy-api.sh`: refuses if `/opt/timelycapsule/docker-compose.yml` or `tc-switch` differ from the
   commit; runs `deploy/oracle/release.sh <tag>` (build amd64 image, load it on tc-app, start nothing); runs
   `tc-switch <tag>` (**migration first and alone**, then api, worker and scheduler); checks all three run that image
   without restarts and that `https://api.timelycapsule.com/health` is ok.

Manual: Actions → Deploy API → Run workflow on `main`. `mode=check` (default) with `existing_tag` changes nothing.
`mode=deploy` releases the tip of `main`, or with `existing_tag` switches to a release already on tc-app.
By hand without GitHub: `deploy/oracle/docs/RELEASE.md`.

If `docker-compose.yml`, `tc-switch` or `tc-ci-gate` changed, install them on tc-app first (scripts root:root 0755), then re-run.
`Caddyfile` and the other server files are not shipped or checked by this workflow.

## Website (Cloudflare): `Deploy Web`

Gate → build from the exact commit → production-bundle check → `wrangler versions upload` (no traffic) → routing check
against the preview URL → confirm the commit is still newest → `wrangler versions deploy <that Version ID>@100%`.
Nothing is rebuilt between upload and promotion; a failed step stops the run.

Manual (on `main`): `upload_only` is ticked by default and stops after the preview; untick it for a full deploy;
fill `promote_version` to send an existing version to 100%.

## What is deployed, and did it work

- The run summary (Actions tab) shows the commit, and the image tag or Worker Version ID. A failed run is red;
  GitHub emails the person who triggered it according to their notification settings.
- API: on tc-app, `sudo docker ps --format '{{.Names}} {{.Image}}'`; the commit is
  `sudo docker image inspect timelycapsule-api:<tag> --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'`.
- Website: in `apps/web`, `pnpm exec wrangler deployments status` (the version tag is `web-<commit>`).

## Rollback

First switch the relevant `AUTO_DEPLOY_*` variable off, or the next merge deploys again.

- **Website:** Run `Deploy Web` with `promote_version` = the earlier Version ID (the log of every promotion prints the
  one it replaced).
- **API:** on tc-app: `cd /opt/timelycapsule && sudo cp .env.pre-<new tag> .env && sudo docker compose up -d`.
  This restores the previous image tag. It does **not** undo migrations. Images are never removed by the pipeline.
  There is no automatic rollback. Exit codes: `deploy/oracle/docs/RELEASE.md`.

## Database migrations

`tc-switch` runs the migration alone; if it fails nothing is replaced. Between the migration and the switch, and
after a rollback, the **previous** app runs against the **new** schema, so migrations must be backward compatible:
add first, remove in a later release. With automatic deployment on, merging a migration applies it to production.

## Required GitHub settings (names only)

All secrets belong in the **`production` environment**, not at repository level, so that only the two deploy jobs
(which declare that environment, from `main`) can read them. `ci.yml` has read-only permission and no secrets.

| Name | Kind | Used for |
|---|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | environment secret (today: repository secrets; move them) | Deploy Web |
| `TC_DEPLOY_WG_KEY` | environment secret | private key of the CI WireGuard peer (10.8.0.3) |
| `TC_DEPLOY_WG_SERVER_PUBLIC_KEY`, `TC_DEPLOY_WG_ENDPOINT` | environment secret | tc-app's WireGuard public key and `host:port` |
| `TC_DEPLOY_SSH_KEY`, `TC_DEPLOY_KNOWN_HOSTS` | environment secret | CI-only SSH key; tc-app's host key line for `10.8.0.1` |
| `AUTO_DEPLOY_API`, `AUTO_DEPLOY_WEB` | repository variable | the two on/off switches |

GitHub does not show a stored secret again: to move the Cloudflare ones, enter them in the environment (a new API
token if the old one is not saved), then delete the repository-level copies.
Obsolete, referenced only by the removed workflow: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_PATH`.

## GitHub protections (before switching anything on)

**Environment** (Settings → Environments → `production`): Deployment branches and tags → *Selected branches and
tags* → add branch `main` only, no tag rules. Required reviewers: optional. A workflow that names a missing
environment creates it **without** restrictions, so create it first.

**Branch protection** (Settings → Branches → add rule for `main`):
- Require a pull request before merging; required approvals **0** (a single maintainer cannot approve their own).
- Require status checks to pass: `ci`; require branches to be up to date.
- Do not allow bypassing the above settings.
- Leave "allow force pushes" and "allow deletions" off.

**Actions** (Settings → Actions → General): workflow permissions *read*; fork pull requests: *require approval for
all outside collaborators*.

## Server access for CI

The existing admin peer (10.8.0.2), the `ubuntu` account and the firewall are not changed, and public SSH stays closed.

- **Network.** CI is a second WireGuard peer, `AllowedIPs = 10.8.0.3/32`. The existing rules let it reach SSH on
  tc-app (plus the public 80/443 and ping). Forwarding from the tunnel is denied by default, so it cannot reach
  tc-db or the admin peer.
- **Account.** `tc-deploy`: no password, not in `sudo` or `docker`; one sudo rule, for `tc-ci-gate`.
- **Key.** In a root-owned `authorized_keys`: `restrict,from="10.8.0.3",command="sudo -n /usr/local/sbin/tc-ci-gate \"$SSH_ORIGINAL_COMMAND\""`
  (no shell, terminal or forwarding).
- **Gate.** Only: the five commands `release.sh` sends, file hashes, image revision, `tc-switch <tag>`, service status.

**What this does not prevent:** CI must be able to load an image and switch to it. Whoever controls `main` or these
secrets can therefore run code inside the app containers, with the app's credentials, and can overwrite image tags
on tc-app. They do not get a shell or root on the host. Branch protection and the environment rule guard this.

### Setup (needs the owner's approval; nothing here has been done)

On a trusted machine create two new keypairs used by nothing else (`wg genkey | tee ci-wg.key | wg pubkey`;
`ssh-keygen -t ed25519 -f ci-ssh -N ''`). Then on tc-app, keeping the admin session open:

```bash
sudo cp -p /etc/wireguard/wg0.conf /etc/wireguard/wg0.conf.pre-ci
printf '\n[Peer]\n# GitHub Actions deploy\nPublicKey = %s\nAllowedIPs = 10.8.0.3/32\n' "$CI_WG_PUBLIC" | sudo tee -a /etc/wireguard/wg0.conf >/dev/null
sudo wg set wg0 peer "$CI_WG_PUBLIC" allowed-ips 10.8.0.3/32     # live, without restarting the tunnel
sudo adduser --disabled-password --gecos '' tc-deploy
sudo install -o root -g root -m 0755 tc-ci-gate /usr/local/sbin/tc-ci-gate
echo 'tc-deploy ALL=(root) NOPASSWD: /usr/local/sbin/tc-ci-gate' > tc-deploy.sudoers
sudo visudo -cf tc-deploy.sudoers && sudo install -o root -g root -m 0440 tc-deploy.sudoers /etc/sudoers.d/tc-deploy
sudo install -d -o root -g root -m 0755 /home/tc-deploy/.ssh
printf 'restrict,from="10.8.0.3",command="sudo -n /usr/local/sbin/tc-ci-gate \\"$SSH_ORIGINAL_COMMAND\\"" %s\n' "$CI_SSH_PUBLIC" | sudo tee /home/tc-deploy/.ssh/authorized_keys >/dev/null
```

Afterwards check that the line in `authorized_keys` reads as shown under **Key**, and delete the private key files
once they are stored as secrets. Undo: `sudo wg set wg0 peer "$CI_WG_PUBLIC" remove`, restore `wg0.conf.pre-ci`,
`sudo deluser --remove-home tc-deploy`, remove `/etc/sudoers.d/tc-deploy` and `tc-ci-gate`.

## First deployment, without changing what runs

Production today: API `v2026.12.1` (commit `21ad356`), website version `5e3e6598-…` (commit `8375a2f`).

1. Protections, server access and secrets above. Merge the PR with both switches **unset**: nothing deploys.
2. `Deploy API`, `mode=check`, `existing_tag=v2026.12.1`. Proves tunnel, account, gate and server files, and that
   the three services run that image. **Changes nothing.**
3. `Deploy Web` with `upload_only` ticked. Builds and checks a preview; production traffic does not move (it leaves
   one unused version in Cloudflare).
4. Optional rehearsal of the switch itself: `Deploy API`, `mode=deploy`, `existing_tag=v2026.12.1`. No build and no
   new code. It runs `tc-switch` on the running tag: the migration step finds nothing to apply, and
   `docker compose up -d` leaves unchanged containers alone. It **would** recreate them if the server's compose or
   env files were edited since they started. Do it at a quiet time, after that night's backup.
5. Record the baseline, so documentation-only merges do not release. First confirm that no shipped code differs:
   `git diff --stat 21ad356 origin/main -- apps/api packages/contracts packages/core` (expected: one test file) and
   `git diff --stat 8375a2f origin/main -- apps/web packages` (expected: nothing). If so, tag the merge commit:
   ```bash
   git fetch origin && git tag deployed/api/baseline origin/main && git tag deployed/web/baseline origin/main
   git push origin deployed/api/baseline deployed/web/baseline
   ```
   If not, stop: that code is unreleased and needs a deliberate deployment.
6. Set `AUTO_DEPLOY_WEB`, then `AUTO_DEPLOY_API`, to `true`. Watch the first release that follows: it is the first
   real build and ship from GitHub.

## Cost

GitHub-hosted standard runners and environments are free for this public repository; WireGuard runs on the existing
VM; images go straight to tc-app (no registry); Cloudflare static assets stay on the Free plan. Inbound data to
Oracle is not billed. Each release adds an image on tc-app (they share layers); `release.sh` refuses below 6 GB free,
and removing old images is a manual, deliberate step. If the repository becomes private, re-check runner minutes.
