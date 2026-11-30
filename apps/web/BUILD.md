# Building the website

`NEXT_PUBLIC_*` values are compiled into the JavaScript. The Worker has no runtime
variables, so the values present **at build time** are the website's configuration.
`next build` refuses to run if they are missing or unsafe (`build-config.ts`).

| Variable | Required | Value | Where it comes from |
|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | yes | `https://api.timelycapsule.com/v1` (exact) | committed `.env.production` |
| `NEXT_PUBLIC_SITE_URL` | yes | `https://timelycapsule.com` (exact) | committed `.env.production` |
| `NEXT_PUBLIC_GOOGLE_OAUTH_WEB_CLIENT_ID` | yes | public web client ID | committed `.env.production`; Google Cloud Console > Credentials. Must equal the API's `GOOGLE_OAUTH_WEB_CLIENT_ID` |
| `TC_TELEMETRY` | yes | `on` or `off` | chosen by whoever builds; never committed |
| `NEXT_PUBLIC_POSTHOG_KEY` | if telemetry on | `phc_…` (public ingest key) | PostHog > project settings > Project API key |
| `NEXT_PUBLIC_POSTHOG_HOST` | if telemetry on | `https://us.i.posthog.com` | PostHog > project settings |
| `NEXT_PUBLIC_SENTRY_DSN` | if telemetry on | public DSN | Sentry > project (web) > Client Keys |

The production build needs **no secrets**. Deploying needs a Cloudflare API token and
account ID, which are not build variables.

## Production
    TC_TELEMETRY=off pnpm --filter @tc/web run build:cf
    node apps/web/scripts/assert-production-build.mjs apps/web/.open-next/assets
    pnpm --filter @tc/web run deploy:cf      # runs the same check first

Make sure no `.env.local` or `.env.production.local` exists in `apps/web`: both override
`.env.production` (the build refuses, but it is clearer not to have them).

## Local production build (testing only)
    TC_BUILD_TARGET=local NEXT_PUBLIC_API_URL=http://localhost:4001/v1 pnpm --filter @tc/web run build
A local build may only use a localhost API, and the deploy check rejects it.
`next dev` is not gated and defaults to `http://localhost:4001/v1`.

## Telemetry rules (zero-access)
Recipient links carry the capsule key in the URL. Everything sent to Sentry or PostHog
goes through `src/lib/telemetry/`. When upgrading either SDK or adding an event
property, run `pnpm --filter @tc/web run test`: it inspects the real outgoing payloads.
Do not enable tracing, replay, autocapture or PostHog feature flags without extending
those tests first (`/flags` requests bypass `before_send`).

## Turning telemetry back on
Keep `TC_TELEMETRY=off` until all of these pass. With it off, no key is compiled in, the
CSP does not allow either service, and the deploy check refuses a bundle containing a key.
1. The telemetry tests pass on the exact commit to be deployed.
2. A telemetry-on **preview** build, pointed at a *separate test* PostHog and Sentry project, is
   driven through a test capsule link, in-app navigation, reset and guest pages; every outgoing
   request is inspected and contains no key, token, email or capsule text.
3. In the PostHog project: web vitals, heatmaps, session replay and exception capture are off.
4. Only then build with `TC_TELEMETRY=on`, deploy with `TC_ALLOW_TELEMETRY=verified`, and
   re-enable the Sentry client key.

