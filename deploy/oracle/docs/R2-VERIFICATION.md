# Verifying the storage adapter against real Cloudflare R2

`apps/api/scripts/verify-r2.ts` has passed against a local S3 stand-in. It has **not** run against R2.
It stays on the free tier: about 11 MB written and deleted, a few dozen operations.

## What you create in the Cloudflare dashboard

1. **R2 → Create bucket**: name `tc-r2-test`. Default location, Standard storage. No public access, no custom domain.
2. **R2 → Manage R2 API Tokens → Create API token**:
   - Token name `tc-r2-test`.
   - Permission **Object Read & Write**.
   - **Apply to specific buckets only** → `tc-r2-test`. Not "all buckets".
   - TTL: the shortest offered (for example 24 hours).
3. Optional, to check browser uploads: bucket **Settings → CORS policy**:

   ```json
   [{ "AllowedOrigins": ["https://timelycapsule.com"], "AllowedMethods": ["GET", "PUT"], "AllowedHeaders": ["*"], "ExposeHeaders": ["ETag"], "MaxAgeSeconds": 3600 }]
   ```

Before saving the token, check the summary names only `tc-r2-test`. Never reuse the production token.

## Running it

Put the values in a file only you can read, outside the repository. Do not paste them into chat.

```bash
umask 077 && printf 'R2_TEST_ACCOUNT_ID=\nR2_TEST_ACCESS_KEY_ID=\nR2_TEST_SECRET_ACCESS_KEY=\nR2_TEST_BUCKET=tc-r2-test\nR2_TEST_CORS_ORIGIN=https://timelycapsule.com\n' > ~/.tc-r2-test.env
```

Fill it in with an editor (leave out the CORS line if you skipped step 3), then from `apps/api`:

```bash
set -a; . ~/.tc-r2-test.env; set +a; pnpm exec tsx scripts/verify-r2.ts
```

The script refuses a bucket whose name lacks `test`, and `tc-media` and `tc-backups` by name.

## What a pass means

`PASS … checks against Cloudflare R2`, covering:

| Area | Check |
|---|---|
| Initiation | multipart upload created, part URLs carry no body checksum |
| Single part | presigned upload, part tag equals MD5, completion, size and contents |
| Multipart | 8 MiB + 1 MiB, completion, a wrong part tag reported as the client's error |
| Retrieval | full, ranged, missing and empty reads; byte-for-byte SHA-256 |
| Signed URLs | unsigned, altered, re-targeted, lengthened, expired and wrong-method requests refused; download name applied |
| Abort | nothing left, cannot be completed |
| Deletion | every key written is gone |
| CORS (optional) | preflight accepted and `ETag` readable from the origin |

A line ending `NOT R2` means a local stand-in was used and proves nothing about Cloudflare.

## Afterwards

Delete the token and the bucket, and remove `~/.tc-r2-test.env`.

## Not covered

- The production bucket's own CORS and lifecycle rules: read them in the dashboard before cutover
  (`ExposeHeaders` must include `ETag`).
- That the production token is restricted to `tc-media`: check the token's page. Do not test it from here.
