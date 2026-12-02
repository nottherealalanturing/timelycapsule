# Building the website

`NEXT_PUBLIC_*` values are compiled into the JavaScript. The site is static files with no
runtime variables, so the values present **at build time** are the website's configuration.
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
    TC_TELEMETRY=off pnpm --filter @tc/web run build        # static export in apps/web/out, plus out/_headers
    pnpm --filter @tc/web run preview:cf                    # Cloudflare's asset router, locally
    node apps/web/scripts/check-static-routing.mjs http://localhost:8787   # run from apps/web
    pnpm --filter @tc/web run deploy:cf                     # runs scripts/assert-production-build.mjs first

Make sure no `.env.local` or `.env.production.local` exists in `apps/web`: both override
`.env.production` (the build refuses, but it is clearer not to have them).

## Hosting: static files only (no Worker script)
The site must stay on Cloudflare's free plan. `wrangler.jsonc` has no `main`, so page requests
run no code of ours, so the free plan's per-request Worker CPU limit does not apply to them.
- Do not add `main`, server components that read the request, route handlers, middleware,
  server actions or `next/headers`.
- **Dynamic routes** prebuild one shell with the placeholder `_` (`lib/static-shell.ts`).
  Read the real value with `useRouteParam()`; `useParams()` returns `_` on a direct load.
- A new dynamic route needs rules in `public/_redirects` (page, `.txt`, `/*`). Cloudflare
  applies rules even when a file exists, so a static sibling (like `/capsule/new`) needs a
  static rule of its own, above every rule with a placeholder. **Cloudflare's edge does not read
  the file like `wrangler dev` does** (static rules only count before the first dynamic rule;
  dynamic rules run in ASCII order of their source text, not file order; a rule that rewrites to
  itself is skipped). The header of `public/_redirects` has the details, and
  `test/redirect-rules.test.ts` enforces them. Only a real deployment settles it: run
  `check-static-routing.mjs <preview url>` (the Deploy Web workflow does) before promoting.
- **Trailing slashes** redirect with 308 to the address without one. Their rules sort first, so
  `/c/<token>/` keeps its token. They cover four path segments; add a rule for anything deeper.
- **Preview image:** the recipient preview image also answers at its earlier address. If its
  generated name changes, the build stops until the rule in `public/_redirects` is updated.
- `pnpm --filter @tc/web run test:routing` runs these rules in Cloudflare's local asset router.
  Wrangler needs Node 22 or newer (so does `preview:cf`); CI runs this step on Node 22.
- Security headers live in `security-headers.ts`; the build writes them to `out/_headers`.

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

