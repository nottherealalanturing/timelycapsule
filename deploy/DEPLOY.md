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

Every merge counts, including documentation-only ones: with the switch on, the API restarts on a new image.
The two workflows are independent, and the website usually finishes first, so **an API change must work with both
the old and the new website** (ship the API side in an earlier release if it cannot).
If CI is slow and another commit lands, the older one is skipped. If the newer commit then fails CI, neither deploys.

## API (Oracle): `Deploy API`

1. Gate: CI passed for a push to this repository's `main`.
2. A release tag `vYYYY.M.N` is created on the commit and pushed (an existing tag on that commit is reused).
3. A temporary WireGuard tunnel and SSH connection to tc-app are opened.
4. `deploy/ci/deploy-api.sh`: refuses if `/opt/timelycapsule/docker-compose.yml` or `tc-switch` differ from the
   commit; runs `deploy/oracle/release.sh <tag>` (build amd64 image, load it on tc-app, start nothing); runs
   `tc-switch <tag>` (**migration first and alone**, then api, worker and scheduler); checks all three run that image
   without restarts and that `https://api.timelycapsule.com/health` is ok.

Manual: Actions → Deploy API → Run workflow on `main`. By hand without GitHub: `deploy/oracle/docs/RELEASE.md`.

If `docker-compose.yml` or `tc-switch` changed, install them on tc-app first (`tc-switch` root:root 0755), then re-run.
`Caddyfile` and the other server files are not shipped or checked by this workflow.

## Website (Cloudflare): `Deploy Web`

Gate → build from the exact commit → production-bundle check → `wrangler versions upload` (no traffic) → routing check
against the preview URL → confirm the commit is still newest → `wrangler versions deploy <that Version ID>@100%`.
Nothing is rebuilt between upload and promotion; a failed step stops the run.

Manual (on `main`): leave inputs empty for a full deploy; tick `upload_only` to stop after the preview;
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

| Name | Kind | Used for |
|---|---|---|
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | secret (exist) | Deploy Web |
| `TC_DEPLOY_WG_KEY` | secret | private key of the CI WireGuard peer (10.8.0.3) |
| `TC_DEPLOY_WG_SERVER_PUBLIC_KEY`, `TC_DEPLOY_WG_ENDPOINT` | secret | tc-app's WireGuard public key and `host:port` (secret so logs do not show the origin address) |
| `TC_DEPLOY_SSH_KEY`, `TC_DEPLOY_KNOWN_HOSTS` | secret | CI-only SSH key; tc-app's host key line for `10.8.0.1` |
| `AUTO_DEPLOY_API`, `AUTO_DEPLOY_WEB` | variable | the two on/off switches |

Obsolete, referenced only by the removed workflow: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_PATH`.

## One-time setup (before the first API deployment)

1. **WireGuard peer.** Generate a new keypair for CI. On tc-app add a `[Peer]` with its public key and
   `AllowedIPs = 10.8.0.3/32` to `/etc/wireguard/wg0.conf`, and load it. No firewall change is needed.
2. **SSH key.** Generate a new keypair used by nothing else. Add the public key to `ubuntu`'s `authorized_keys` on
   tc-app, prefixed with `from="10.8.0.3",no-agent-forwarding,no-port-forwarding,no-X11-forwarding`.
3. **GitHub environment** `production` (free for public repositories): restrict deployment branches to `main`.
   Put the `TC_DEPLOY_*` secrets in this environment, not at repository level. Required reviewers are optional and
   would make every deployment wait for a click.
4. Recommended: protect `main` (require a pull request and the `ci` check).
5. Run `Deploy API` by hand once and watch it. Run `Deploy Web` by hand with `upload_only` once.
6. Set `AUTO_DEPLOY_API` and `AUTO_DEPLOY_WEB` to `true`.

**Risk to accept:** the CI SSH user can use `sudo` and Docker, so anyone who can change a workflow on `main`, or
obtain these secrets, controls tc-app. The branch restriction and branch protection are what limit that.

## Cost

GitHub-hosted standard runners and environments are free for this public repository; WireGuard runs on the existing
VM; images go straight to tc-app (no registry); Cloudflare static assets stay on the Free plan. Inbound data to
Oracle is not billed. Each release adds an image on tc-app (they share layers); `release.sh` refuses below 6 GB free,
and removing old images is a manual, deliberate step. If the repository becomes private, re-check runner minutes.
