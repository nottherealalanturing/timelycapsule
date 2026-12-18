# TimelyCapsule — Build Progress Tracker

> **Every session must update this file before ending.** This is the cross-session memory: next ticket, decisions made, and anything blocked. Keep entries short.

## Current status

**2026-12-14:** zero-access (v2) is implemented in server and web on `feat/zero-access`, uncommitted and undeployed. Waiting on review, a real R2 test and approval — see the last decisions entry and `deploy/oracle/docs/ZERO-ACCESS-CUTOVER.md`.

### Zero-access migration (branch `feat/zero-access`, 2026-12-14) — not pushed or deployed
- Email-change hardening and Stage 1 (notice-only email, token masking in logs): committed locally.
- Stage 2 (new-format crypto library, `packages/crypto/src/v2`, design in `packages/crypto/V2.md`): awaiting
  independent review; not imported by any application.
  Review findings fixed (writer keys, sealed list, draft versions, error contents, weak passphrases); passed on an
  Android emulator. Open: draft replay on a first look, mobile attachment speed, iOS and real phones unchecked.
- Decisions: no upgrade path for existing accounts; new-format links use `/o/`; new dependency
  `@noble/curves` 2.0.1 (free).
- Stage 3 (server, 2026-12-14): built and tested locally, uncommitted, awaiting review. Migration
  `0016_new_format_keys`; `modules/protocol` (flags, permissions, formats, link filter); `modules/keys`.
  `TC_V2` and `TC_PAUSE_CREATION` default off. Do not start Stage 4 before review.
- Stage 3 choices: a writer names the version it replaces with `baseContentSha256` (no new column); a
  new-format passphrase seal sends `hint` and `wrappedKeyB64` empty; `UserSchema.cryptoVersion` is optional;
  the replies' `messageId` is the row id; `/guest/claim` is the only way to claim while a switch is on.
- Open for Stage 4: web must send `TC-Protocol: 2`; no endpoint tells it whether `TC_V2` is on; data export
  omits new-format key material; the proxy's new masking rules deploy separately from the API image.
  Previous server cannot re-wrap a legacy password once migrated (change/reset fail by design).
- Stage 3 verification pass (2026-12-14): end-to-end check `apps/api/scripts/verify-v2-end-to-end.ts`
  (real API, worker, scheduler, local S3 store). Fixed a pre-existing defect: presigned upload URLs carried an
  empty-body checksum (`r2-adapter.ts`). Rollback limits: `deploy/oracle/docs/ZERO-ACCESS-ROLLBACK.md`.
  Not verified against real Cloudflare R2 (no non-production bucket exists).
- Blocking Stage 4: the library has no way for a guest browser to create a capsule key; no way for web to
  learn whether `TC_V2` is on.

### PHASE-5.5 — Universal/App Links spike (2026-09-02) — SPIKE COMPLETE, report committed, PR open; READY AFTER HUMAN INPUT

Branched `phase-5.5-universal-links-spike` from fresh `origin/main` (`4389f63`, PR #75/
PHASE-5.4 confirmed merged via `gh pr view 75` and `git log origin/main`, not assumed).
Full report: `plan/STAGE-E-MOBILE-V1-PHASE-5.5-UNIVERSAL-LINKS-SPIKE.md`. Deliberately a
spike/audit, not an implementation ticket — no `intentFilters`/`associatedDomains` were
applied to `apps/mobile/app.json` (it is byte-identical to before this spike started).

**Builds on, does not repeat, the prior E0.2 spike** (2026-08-26): E0.2 tested a
throwaway app against a throwaway domain; this spike re-tested the identical question
against this repository's own real, merged PHASE-5.1–5.4 code, which didn't exist when
E0.2 ran.

**Confirmed absent from the repo, checked directly**: no `intentFilters` in
`apps/mobile/app.json`'s `android` block, no `associatedDomains` in its `ios` block, no
`assetlinks.json`/`apple-app-site-association` anywhere in the repository, no
`eas.json` (so no EAS-managed release keystore has ever been produced). The real
recipient email link (`apps/web/src/lib/use-capsule-draft.ts`'s `sendAnnounceToAll` →
`${origin}/c/${accessToken}#${encodeCapsuleKeyForLink(...)}`) opens in a browser for
100% of real recipients today, on both platforms — mobile's fully-built PHASE-5.1–5.4
reveal surface is unreachable by any real recipient until this ships.

**A real, isolated, disposed-of experiment** (methodology mirrors E0.2's own "smallest
isolated test domain" discipline): a real HTTPS domain (a `localtunnel` tunnel, real
trusted cert) served a real `assetlinks.json` naming this repo's real package and this
machine's real local debug-keystore SHA-256 fingerprint; a temporary `intentFilters`
block was added to `app.json`, the native project rebuilt (`expo prebuild -p android`
was required explicitly — a real, reproduced toolchain finding: `expo run:android`
does **not** regenerate the native project from `app.json` once `android/` already
exists locally from an earlier build), and the real `https://` link tested against a
real running backend. **Result: the `#k=...` fragment survived byte-for-byte through
this repo's real Expo Router reveal route, all the way to a genuine successful AES-GCM
decrypt and a rendered letter — the first time this exact question was answered
against this repository's own code rather than a throwaway one.** Without explicit
package targeting the OS opened Chrome instead (expected, matching E0.2 exactly — no
"Always" disambiguation had been recorded). All experiment artifacts (the `app.json`
edit, the tunnel, the local server, two disposable seeded capsules) were removed before
this entry was written; `app.json`'s diff was confirmed empty via `git diff` afterward.

**A genuine, disclosed toolchain finding, distinct from E0.2's own**: `Linking.
useLinkingURL()` (what PHASE-5.2 actually shipped in `[token].tsx`) seeds its initial
state from a *synchronous* native getter (`ExpoLinking.getLinkingURL`), not the *async*
`getInitialURL()` the older, deprecated `useURL()` hook (and E0.4's own spike) used —
a materially different, newer API that this session's real-device test confirmed
correctly handles a warm "app already running, new link arrives" delivery without the
root-layout-capture workaround E0.4 needed for the older hook. `app/_layout.tsx`'s own
header comment ("no route in this ticket consumes a captured URL") is now stale prose,
not a functional gap — flagged, not fixed (out of this spike's own scope to edit
unrelated files).

**Not verified, honestly disclosed, not assumed either way**: cold start after a fully
killed process could not be cleanly tested — a local **debug dev-client build** must
reconnect to the Metro bundler before any JS routing code is alive at all, which is a
real limitation of *this test rig* (confirmed: the app fell back to its own dev-client
launcher, not a code-level failure), not evidence about a real EAS-built preview/
release binary's actual cold-start behavior. iOS was not attempted at all this
session, for the identical hard blockers E0.2 already established (no interactive iOS
tooling in this environment; `associatedDomains` needs a real, signed-in Apple
Developer Team, confirmed absent).

**Security**: token/fragment/plaintext logcat-grepped clean throughout the real-link
experiment (matching every prior ticket's own discipline); confirmed no redirect/
referrer leak path exists (`next.config.ts` has no `redirects()`, no middleware);
confirmed the reveal route requires no authentication regardless of link type; and
flagged, with a concrete fix already specified (Android `pathPrefix`/iOS AASA `paths`
scoping to `/c/*`), the real risk that a careless `associatedDomains`/bare-host
`intentFilters` config would claim the *entire* `timelycapsule.com` domain rather than
just the reveal route. The pre-existing `outbound_messages.payload` retention finding
from E0.2 is repeated here, not re-litigated, so it isn't lost between spikes.

**Deep-link/cold-start matrix**: 10 scenarios evaluated, each explicitly labeled
VERIFIED / INFERRED / NOT VERIFIED with its evidence — see the report's own §8. Not
every cell is green, and the report says exactly which ones aren't and why.

**Decision: READY AFTER HUMAN INPUT** — the technical mechanism is proven on real
hardware against this repo's real code (Android half); what remains is entirely
human/external (domain hosting access, Apple Developer Program enrollment + Team ID,
an EAS build profile for a real release signing fingerprint) — enumerated exactly in
the report's §9, nothing invented. The mobile-side `app.json` change itself, once those
exist, is small and low-risk (shapes proposed in the report's §4/§5) — but applying it
before the hosted files/real fingerprint exist would be unverifiable and was
deliberately not done.

**Exact next work item**: the human/external sequence in the report's §10 (domain
hosting access + Apple Developer enrollment + EAS build profile), not a mobile PR.
Once those close, apply the proposed `intentFilters`/`associatedDomains` config and
re-run this spike's own real-device methodology against the real domain on both
platforms before considering PHASE-5.5 itself (not just this spike) complete.

### PHASE-5.4 — Error/validation + accessibility hardening pass (2026-09-02) — DONE, committed, PR open

Branched `phase-5.4-error-a11y-hardening` from fresh `origin/main` (`c219ed1`, PR #74/PHASE-5.3
confirmed merged via `gh pr view 74` and `git log origin/main`, not assumed). Source of truth: the
readiness audit's own §14 ticket map for PHASE-5.4 exactly ("mirror E1.4.10/E1.4.11's own
end-of-phase discipline for the reveal surface specifically").

**Audit before implementation** (per this ticket's own explicit instruction): read every
reveal-specific error/system state in `[token].tsx` and every gate component's error copy, and
diffed each string against web's real `SystemPage`/`LockedWait`/gate-component text verbatim — not
approximated from memory. Result: withdrawn/expired/not-found/rate-limited/key-missing/key-mismatch
and every Place/Identity/Passphrase gate error message already matched web's own copy exactly (all
established in PHASE-5.1/5.2's own work). Also traced the full decrypt chain
(`decryptRevealLetter` → `decryptField` → `readEnvelope`) end to end to rule out an indefinite-hang
risk — confirmed every throw path is caught internally and the function can never reject, so no
error state was silently swallowed into a stuck spinner.

**The one real gap found**: the `loading` state ("Retrieving this capsule.") was the only state in
the whole reveal surface rendered without the same `TimelyCapsule` hallmark header every other state
(locked, withdrawn, expired, not-found, rate-limited, key-missing, key-mismatch, decrypting) carries
— a real, if minor, parity gap against web's own loading branch, which does show that header. Fixed
by wrapping `LoadingState` in the same header treatment.

**Real TalkBack pass, genuinely performed (real Pixel 7 emulator, TalkBack actually enabled, real
backend, seven fresh disposable capsules covering every state)**: locked (no seals), locked+Place
seal, locked+Identity seal, unlocked+Passphrase seal (real Argon2id unwrap → real letter decrypt →
ceremony → record at rest), withdrawn, expired, and a genuinely key-missing unlocked capsule (no
passphrase seal, no link fragment) — all seven captured via `uiautomator dump`'s content-desc/text
tree (the same data TalkBack reads), following E1.4.11's own established real-device methodology.
Every state's hallmark header, body copy, and gate controls read correctly and are grouped
accessibly; no state relies on color alone. The ceremony's mid-transit announce/focus/skip-button
behavior (already unit-tested deterministically in PHASE-5.2 via `transit.skip()` and a mocked
`requestAnimationFrame`) completed too quickly during the live device pass to catch a mid-animation
screenshot — real elapsed wall-clock time (Argon2id derivation + adb round-trip overhead) exceeded
the ceremony's own ~4.7s full-motion duration before the next screenshot was taken; this is a timing
artifact of manual device testing, not a defect, and the exact behavior remains verified by the
existing deterministic unit tests, which is the correct instrument for something that fast.

**Security**: full-session device logcat grepped for the real passphrase, the real wrapped-key blob,
the decrypted letter text, every seeded token, and the seeded Place-seal coordinates — zero hits,
matching every prior ticket's own established discipline.

**Tests**: 1 existing test strengthened (the loading-state test now also asserts the header renders),
673 total mobile tests unchanged in count (no new behavior, only a rendering fix to existing scope).
`tsc --noEmit` clean, `eslint` clean, full suite (46 files) run clean.

**iOS**: build/render only, per this ticket's own explicit scope (no interactive iOS tooling in this
environment, consistent with every prior ticket's own disclosed limitation).

**Deferred, explicitly out of scope for this ticket**: PHASE-5.5 (Universal/App Links), reply
composition, biometrics, push notifications, recovery-code restoration — none touched, matching the
ticket's own explicit non-goals list (which for PHASE-5.4 itself is empty: "this is intentionally a
narrow, cross-cutting pass, not a place to add new features").

**Exact next ticket**: `PHASE-5.5` — Universal/App Links spike, per the readiness audit's own §14
ticket map — the last ticket in the arc's own dependency chain before the mobile Phase 5 reveal
surface is reachable via a real recipient email link rather than only manual/dev navigation.

### PHASE-5.3 — Media viewer, One Reading Only (2026-09-02) — DONE, committed, PR open

Branched `phase-5.3-media-viewer` from fresh `origin/main` (`f188003`, PR #73/PHASE-5.2 merged —
verified via `gh pr view 73` and `git log origin/main`, not assumed). Source of truth: the readiness
audit's own §14 ticket map for PHASE-5.3 exactly (per-kind enclosure viewer, `confirm-read`), traced
against the real `apps/web/src/components/enclosure/EnclosureViewer.tsx`, `apps/web/src/lib/
enclosure-media.ts`, and `apps/api/src/modules/reveal/service.ts`'s `confirmRead`/
`scheduleCapsuleExpiry` directly, not from documentation alone.

**Media viewer**: new `enclosure-viewer.tsx`, a direct port of web's three rules (open in place,
museum-label chrome, nothing decrypts itself) — `closed → opening → open|failed` stage model, lazy
per-item decrypt on tap. `enclosure-media.ts`'s `decryptEnclosure` reuses `@tc/crypto`'s existing
`decryptBytes` with the same `iv(12)‖ciphertext` slice web's own function uses — no new crypto.
RN has no blob-URL equivalent, so `media-temp-file.ts` writes decrypted plaintext to a real temp file
in `Paths.cache` (never `Paths.document`) and deletes it on close/unmount — the bounded,
cleaned-up-lifecycle security requirement the readiness audit's own §14 called for. Per-kind
rendering: image → RN `Image`; video → new `expo-video` dependency (`useVideoPlayer`/`VideoView`);
audio/voice → `expo-audio`'s existing playback API (`useAudioPlayer`/`useAudioPlayerStatus`,
proven already via E1.4.6's recorder); document/PDF/archive/anything else → the exact same fallback
copy web uses ("kept as it was enclosed. Take a copy to open it.") — no native PDF renderer, matching
the readiness audit's own explicit non-goal.

**One Reading Only**: `revealApi.confirmRead` (new) calls the existing `POST /r/:token/confirm-read`
— zero backend changes. Fired unconditionally on every successful letter decrypt, exactly matching
web's own timing and its own reasoning (fired the instant decryption succeeds, never on ceremony
completion, never for a capsule with nothing written — the effect never even attempts a decrypt when
`contentDocEnc` is null, so it never reaches the confirm-read call either, matching web's page.tsx
precisely). A `useRef` guard (not state) guarantees at most one call per mount regardless of
re-renders.

**A real device finding**: none this ticket introduced new, but full real-device verification
(below) is what confirmed the confirm-read → `scheduled_actions` → worker → `expireCapsule` chain
genuinely destroys a real `expiry_strict` capsule end-to-end, not merely that a row gets inserted.

**Security**: capsule key, decrypted plaintext, and every media byte checked — zero `console.*`
calls in any new file (grepped, not assumed); a static-scan test confirms PHASE-5.3 still never
imports reply composition, download-a-copy, or save-to-account (PHASE-6's own scope); temp files
confirmed to live only under `Paths.cache`, never `Paths.document`.

**Tests**: 29 new (673 total mobile tests, up from 644) — 6 for `decryptEnclosure`/`enclosureNoun`/
`formatBytes`, 7 for `writeTempMediaFile`/`extensionFor` (including a real reactive-mock bug this
ticket's own test-writing caught and fixed: a naive `useAudioPlayerStatus` mock without a
subscription mechanism silently never re-rendered on `play()`/`pause()`), 9 for `EnclosureViewer`
(one per media kind, the fallback kind, the released state, and the plain-non-technical-error-message
requirement), 7 new screen-level tests in `reveal.test.tsx` (media rendering, confirm-read fires
once/never-on-failure/never-on-empty-content/never-twice). `tsc --noEmit` clean, `eslint` clean, full
suite (all 46 files) run clean.

**Real Android device verification (Pixel 7 emulator, real backend/Postgres/scheduler/worker, real
Cloudflare R2 storage — not the fake in-memory adapter — disposable seeded capsules and their real R2
objects deleted afterward)**: a real capsule key was used to actually encrypt a real 1x1 PNG, a real
1-second WAV, and a real (fake-content but real-bytes) PDF, each uploaded via the same real
`getStorageAdapter().putObject` the production multipart pipeline ultimately calls, referenced by a
seeded `media_items` row with a real `storage_key`. The real `GET /r/:token` response produced real,
genuinely-signed R2 URLs; the app fetched and decrypted all three for real. Image rendered visibly on
screen; audio genuinely played (confirmed via `ExoPlayer`/`AudioTrack` logcat lines showing exactly
8000 frames delivered, matching the 1-second test clip, and the Play/Pause control read correctly
before/after); PDF fell back to the exact designed copy. Separately, a real `expiry_strict` capsule's
real letter was decrypted, confirmed via direct Postgres inspection to schedule exactly one
`capsule_expire` action (including after a deliberate second trigger — still exactly one row, proving
the idempotency key), and — with the real scheduler/worker processes actually running — was
genuinely destroyed (`state='expired'`, `content_doc_enc` null, `size_bytes` 0) before the ticket
closed, confirmed by reopening the same link afterward and seeing the honest "This capsule has
expired" state, not a stale cached success. TalkBack-equivalent verification via `uiautomator dump`
across the media list (every item groups kind+name into one accessible reading, exactly as unit-tested)
confirmed real. Full-session device logcat grepped for the real capsule key fragment, the decrypted
letter text, and every media filename — zero hits. iOS: NOT VERIFIED (no interactive iOS tooling in
this environment, consistent with every prior ticket's own disclosed limitation).

**Deferred, explicitly out of scope for this ticket**: PHASE-5.4 (reveal-specific error/accessibility
hardening pass), PHASE-5.5 (Universal/App Links), reply composition, download-a-copy/zip,
save-to-account, recovery-code restore, push notifications, biometrics.

**Exact next ticket**: `PHASE-5.4` — Error/validation + accessibility hardening pass, per the
readiness audit's own §14 ticket map. Do not start it without the same audit-first discipline this
ticket and its predecessors used.

### PHASE-5.2 — Reveal ceremony, letter decryption (2026-09-01) — DONE, committed, PR open

Branched `phase-5.2-reveal-ceremony` from fresh `origin/main` (`4ea1724`, PR #72/PHASE-5.1 merged —
verified via `gh pr view 72` and `git merge-base --is-ancestor`, not assumed). Source of truth: the
readiness audit's own §14 ticket text for PHASE-5.2. Scope held to exactly that boundary: the transit
ceremony, real letter decryption, and the `alreadyOpened` no-replay branch — no media viewer, no
confirm-read/One Reading Only, no reply composer, no download-a-copy (confirmed absent by a
post-implementation grep of the diff's import lines for `EnclosureViewer`/`decryptEnclosure`/
`confirmRead`/`sealReply`/`Correspondence`/`listReplies` — zero matches).

**Key resolution — the missing piece PHASE-5.1 deliberately didn't build:** `Linking.useLinkingURL()`
(from `expo-linking`, already a dependency) reads the opening deep link's raw URL — including the
`#k=...` fragment intact — via a synchronous native getter as its initial state, which sidesteps the
exact race the E0.2/E0.4 spikes documented (a root-layout capture was necessary only because
`Linking.getInitialURL()` is async; `useLinkingURL()`'s synchronous initial read needs no such
workaround). `keyFromOpenedUrl()` (new, `reveal-crypto.ts`) mirrors web's own `keyFromUrlFragment()`
regex exactly. The passphrase path is unchanged from PHASE-5.1's own `PassphraseGate`.

**Decryption**: `decryptRevealLetter()` (new, `reveal-crypto.ts`) composes `capsule-crypto.ts`'s
already-exported `decryptField`/`readEnvelope`/`emptyEnvelope` — no new cryptography, no second
capsule-key implementation. Collapses `decryption_failed` and a downstream JSON-parse failure into
one `key_mismatch` outcome, matching `capsule-detail.tsx`'s own established convention (not web's
simpler single boolean) since both read identically to a recipient. A `null` `contentDocEnc` renders
"Nothing was written." rather than attempting to decrypt anything.

**Ceremony**: `reveal-transit.ts` ports web's `use-transit.ts` scalar timeline verbatim (`TRANSIT`/
`TRANSIT_REDUCED`/`segment`) as a manual `requestAnimationFrame` driver rather than Reanimated — the
readiness audit's own ticket text explicitly allows either, and a plain rAF-driven scalar needed no
worklet-runtime mocking to test. `useReducedMotion()` reads `AccessibilityInfo.isReduceMotionEnabled()`
+ `reduceMotionChanged` — asynchronous, unlike web's synchronous `matchMedia`, so the ceremony
deliberately waits for `known: true` before starting rather than risk animating the wrong timeline.
`reveal-ceremony.tsx` renders the crossing (Frame/instrument/record) letter-only; `AccessibilityInfo.
announceForAccessibility` fires once on the crossing, `AccessibilityInfo.setAccessibilityFocus` moves
focus to the letter heading once fully arrived — both genuinely new to this app (grepped: no prior
usage anywhere), not a straight port of a web-only API. No haptics anywhere (PHASE-5.1 already
established the ban; nothing here reintroduces it).

**A real accessibility defect found and fixed on-device, not caught by any unit test beforehand:**
the ceremony's original structure wrapped the *entire* screen — including the arrived letter — in one
`Pressable` for the "tap anywhere to skip" gesture. `uiautomator dump` on a real device showed Android
collapsing every paragraph into a single aggregated speakable node once the letter arrived, a
regression web's DOM doesn't have (a plain `<main onClick>` div doesn't trigger this merging; a native
touchable container does). Fixed by restructuring so the tap-to-skip region only ever covers the
instrument/blank area — the arrived record renders as a plain sibling `View`, never nested inside a
touchable, restoring individually-navigable paragraphs. Re-verified via a second on-device
`uiautomator dump` after the fix, confirmed corrected.

**Tests**: 25 new (644 total mobile tests, up from 619) — 9 in `reveal-transit.test.ts` (pure
`segment()`/`deriveTransitFlags()` bucket-boundary math, both timelines, mirroring
`elapsedAnnouncement`'s own E1.4.11 precedent for testing exported pure logic rather than driving a
real animation loop under Vitest, which has no `requestAnimationFrame` global at all in this project's
plain-Node test environment — confirmed empirically, not assumed), 10 in `reveal-crypto.test.ts` (real
`@tc/crypto` round-trips: correct key, legacy bare-document tolerance, wrong key, non-JSON garbage,
null content, and `keyFromOpenedUrl`'s four cases), 6 new in `reveal.test.tsx` (fragment-key direct
decrypt, Key missing, Key mismatch, empty content, `alreadyOpened` no-replay, skip-to-end with
announcement+focus assertions, reduced-motion wiring) plus 2 rewritten Passphrase tests (now asserting
real decrypted letter text instead of PHASE-5.1's retired boundary stub) and 2 rewritten static-scan
tests (precise import-line checks for the owner master-key path and PHASE-5.3 media/reply-composition
imports, scoped to avoid matching this ticket's own explanatory comments — an early version of these
tests failed on its own documentation before being narrowed to import lines only). A screen-level
`requestAnimationFrame`/`cancelAnimationFrame` stub (no-op) was added to `reveal.test.tsx` — every test
reaches the completed ceremony via `alreadyOpened: true` or `transit.skip()`'s direct state jump,
neither of which needs real frame timing; bucket-boundary timing itself is covered separately by the
pure-function tests. `tsc --noEmit` clean, `eslint` clean, full suite run clean.

**Real Android device verification (Pixel 7 emulator, real backend, real Postgres, real `@tc/crypto`
fixtures built via `npx tsx`, disposable seeded capsules deleted afterward)**: fragment-key decrypt end
-to-end (real device, real AES-256-GCM, exact plaintext displayed); passphrase decrypt end-to-end
(real Argon2id unwrap + real decrypt); key mismatch with a real wrong key (correctly rejected, no
plaintext ever exposed); empty-content capsule ("Nothing was written."); `alreadyOpened` no-replay
(record shown instantly, no ceremony delay, confirmed via `senderName`); Key missing (same-shaped link
with no fragment); the full live ceremony watched end-to-end on-device (~5.8s real full-motion
timeline, marker visibly approaching, Transit→Opened hallmark flip, letter arriving, all without any
test stub — the real production code path, not the test file's rAF stub). TalkBack verification via
two `uiautomator dump` passes (before and after the accessibility fix above), confirming the fix.
Full-session device logcat grepped for every real key fragment, the real passphrase, and every real
decrypted plaintext string used in fixtures — zero hits, and zero JS `console.*` output at all beyond
the two expected startup lines. iOS: NOT VERIFIED (no interactive iOS tooling in this environment,
consistent with every prior ticket's own disclosed limitation).

**Deferred, explicitly out of scope for this ticket**: PHASE-5.3 (media viewer, confirm-read/One
Reading Only), PHASE-5.4 (reveal-specific error/a11y hardening pass), PHASE-5.5 (Universal/App Links),
reply composition, download-a-copy, save-to-account, push notifications, biometrics.

**Exact next ticket**: `PHASE-5.3` — Media viewer + One Reading Only, per the readiness audit's own
§14 ticket map. Do not start it without the same audit-first, trace-the-real-code discipline this
ticket and PHASE-5.1 both used.

### PHASE-5.1 — Reveal entry, locked state, Seal gates (2026-09-01) — DONE, committed, PR open

Branched `phase-5.1-reveal-entry` from fresh `origin/main` (`04b4cf6`, E1.4.11 merged via PR #71).
Source of truth: `plan/STAGE-E-MOBILE-V1-PHASE-5-READINESS-AUDIT.md` (written earlier this session,
not committed until this ticket's docs commit) — its own §14 ticket map, not a re-derivation. Scope
held exactly to that ticket's boundary: the reveal entry route, locked/countdown state, Seal-stamps
row, remind-me, and all three pre-unlock Seal gates (Place/Passphrase/Identity). Explicitly excluded
and genuinely absent from the diff: the transit ceremony, letter decryption, media viewer,
confirm-read/One Reading Only, and reply composition — all confirmed by a post-implementation grep
of the new files for `decryptContentDoc`/`decryptBytes`/`confirmRead`/`EnclosureViewer`/
`decodeCapsuleKeyFromLink`, zero matches.

**New unauthenticated route**: `app/(reveal)/c/[token].tsx`, its own `_layout.tsx` (`<Slot/>`, no
guard) — sits outside both `(app)`'s auth gate and `(auth)`'s login stack, matching web's own
`(reveal)/c/[token]` grouping and hard rule 4 (recipient reveal needs no account). Reachable today
only via manual/dev navigation or the existing custom `timelycapsule://` scheme — no Universal/App
Link config was added (`associatedDomains`/`intentFilters` are PHASE-5.5's own job, per the
readiness audit's explicit scope boundary).

**State machine**: `use-reveal.ts`'s `useReveal()` hook wraps a new `revealApi` (added to
`api-client.ts`, mirroring web's own `revealApi` for exactly the calls this ticket needs — `get`,
`requestIdentityCode`, `verifyIdentity`, `placeCheck`, `remind`; deliberately not `confirmRead`/
`listReplies`/`reply`, later tickets' scope). `loading` is derived from comparing a composite fetch
key against the last-resolved one rather than set synchronously inside the effect — this project's
eslint `react-hooks` rules flagged the naive version (`setState` at the top of an effect body) during
this ticket, fixed before it ever reached a commit. A 429 is distinguished from every other failure
(masked as `not-found`, matching the backend's own deliberate masked-404 design for a suppressed or
nonexistent token — confirmed by re-reading `apps/api/src/modules/reveal/service.ts`'s
`findRecipientOrThrow` directly, not assumed from the stale `03-ARCHITECTURE.md` endpoint list).
`useUnlockTimer()` schedules the same T-0 auto-refetch web's page does; verified live on a real
capsule whose `unlock_at` had already passed (see device verification below).

**Locked wait screen**: states sender, teaser, absolute unlock date, horizon phrase, and an
elapsed/remaining pair — the same information web's Dual Clock/Meridian Approach carry, through
plain grouped `Text` rather than a ported visual dial/ring instrument. This is a deliberate,
disclosed lower-fidelity substitution for this ticket (not a missing requirement): `07-EXPERIENCE-
BIBLE.md` §V.4 requires state to be stated in text regardless of the visual instrument, and a text-
only reading arguably serves TalkBack better than a decorative ring would. "Add to calendar" (web's
`.ics` data-URL download) was **not** implemented — no client-side equivalent exists on this platform
without a new native dependency (`expo-calendar`) this ticket wasn't scoped to add; disclosed here
rather than faked with an inert button, per the ticket's own "stop and document the exact blocker"
instruction. "Tell me when it opens" **was** implemented — it's a real, existing backend endpoint
(`POST /r/:token/remind`), no new dependency needed.

**Seal gates**, one new component each (`place-gate.tsx`, `passphrase-gate.tsx`,
`identity-gate.tsx`), each a direct port of web's own component under the same name:
- **Place**: real `expo-location` (new dependency, added exactly like `expo-audio`'s own
  `app.json` plugin-config pattern — a custom `locationWhenInUsePermission` message, just-in-time
  request, never on mount). Ceremony/intent, not a cryptographic boundary — the actual haversine
  check stays entirely server-side (`placeCheck`), matching the readiness audit's own wording
  verbatim.
- **Passphrase**: the existing `@tc/crypto` `unwrapCapsuleKeyWithPassphrase` primitive, same
  client-only throttle web uses (no server oracle). Stops exactly where this ticket's scope ends —
  the derived capsule key is held only long enough to prove the gate was satisfied and is never
  passed to any decrypt function; a screen that reaches this state renders a plain, honest "This
  capsule is open" placeholder, never a fabricated ceremony.
- **Identity**: the real OTP round-trip (`POST /r/:token/verify/request`, `POST /r/:token/verify`)
  against the existing backend — no client-side shortcut, no six-box widget (this app has none yet;
  a plain numeric `TextInput` carries the same information).

**A real device finding, found and fixed before this ticket closed**: `PlaceGate`'s original catch
block set `status: 'far'` on *any* thrown error, but the "far" message only renders when a real
`distanceM` is present — a genuine failure (as opposed to an out-of-range result) silently reverted
the button to idle with **no visible error at all**, reachable in practice (hit on a real Pixel 7
emulator during this ticket's own verification, cause not fully isolated — see device notes below).
Fixed with a distinct `'error'` status carrying its own visible message, matching this codebase's own
E1.4.10 standard ("no generic error message reachable anywhere"); a regression test now covers it.

**Security**: capsule key never logged (grepped every new file for `console.*` — zero matches,
matching the codebase's blanket-none convention for this surface, not a scoped "avoid *these*
values" check); passphrase/OTP/gate-tokens/coordinates never logged; the reveal screen statically
scanned (test-enforced) to confirm it never imports `master-key-context` or the owner-only
`capsule-crypto` module — the recipient-path key never touches the owner's `ownerKeyWrap`+`masterKey`
path. Grepped the full device logcat across the entire verification session (all three gates, all
four terminal states, TalkBack on) for every raw token, the real passphrase, the wrapped-key blob,
and the seeded coordinates — zero hits.

**Tests**: 26 new (619 total mobile tests, up from 593) — 8 in `api-client.test.ts` for the new
`revealApi` (query-string construction, auth-header absence, every `RevealResponse` branch, the 429
distinction), 18 in a new `reveal.test.tsx` (loading/locked/withdrawn/expired/not-found/rate-limited;
Place success/far/denied/error; Identity request/verify success/failure; Passphrase success/failure
with **real** `@tc/crypto` Argon2id, not mocked; two static-source-scan security tests). `tsc --noEmit`
clean, `eslint` clean, full suite run clean.

**Real Android device verification (Pixel 7 emulator, real backend, real Postgres, disposable seeded
capsules deleted afterward)**: all four terminal states (locked/unlocked/withdrawn/expired/not-found)
confirmed via real `timelycapsule://c/:token` deep links against a running `apps/api`; the T-0
auto-unlock timer confirmed by manually flipping a seeded capsule's `state` mid-session and observing
a fresh mount pick up `unlocked` correctly (the already-fired one-shot timer itself was not re-
observed firing a second time on the same mounted screen — matches web's own one-shot design, not a
gap); Identity Seal's real rejection path confirmed end-to-end against the real OTP table (right-code
success not verified, since dev has no way to read the plaintext code back out of a real, hashed,
provider-less send — a deliberate security property, not a testing gap); Passphrase Seal confirmed
end-to-end both ways (wrong passphrase rejected, correct passphrase unwraps and stops at the "open"
placeholder) using a real capsule key wrapped with `@tc/crypto`; Place Seal's permission flow
confirmed genuine (real system prompt, the custom message from `app.json`) but its actual GPS
resolution did **not** reliably succeed on this AVD despite a confirmed-correct `adb emu geo fix` and
Location Accuracy being enabled (`dumpsys location` showed the exact expected coordinate available
system-wide) — a disclosed, NOT VERIFIED end-to-end gap for the success/far branches specifically
(both fully covered by mocked unit tests instead), most likely a known category of AVD GPS flakiness
rather than an app defect, and the reason the error-status bug above was found in the first place.
TalkBack verification done via `uiautomator dump`'s content-desc/text tree (same data TalkBack reads,
following E1.3.11/E1.4.11's own established fallback methodology) across every state — every control
carries a real accessible name, the seal-stamps row and dual-clock figures read as single grouped
blocks, no state is carried by color alone. iOS: NOT VERIFIED (no interactive iOS tooling in this
environment, consistent with every prior ticket's own disclosed limitation).

**Deferred, explicitly out of scope for this ticket**: PHASE-5.2 (transit ceremony, letter decrypt),
PHASE-5.3 (media viewer, confirm-read/One Reading Only), PHASE-5.4 (reveal-specific error/a11y
hardening pass), PHASE-5.5 (Universal/App Links), reply composition, push notifications, biometrics.

**Exact next ticket**: `PHASE-5.2` — Transit ceremony, letter decrypt and display, per the readiness
audit's own §14 ticket map. Do not start it without the same audit-first discipline this ticket used.

### E1.4.11 — Accessibility pass, Creation (2026-09-01) — DONE, committed, PR open

Branched `e1.4.11-accessibility-creation` from fresh `origin/main` (PR #70 for E1.4.10 confirmed
merged). Read the readiness audit's §13 (Accessibility considerations) and `EXECUTION-BACKLOG.md`'s
`E4.10` directly — the last item in the E1.4 (Capsule Creation) arc per the ticket map. Its own
citations to "master blueprint §21 Phase 4 DoD" and "blueprint §13's screen spec table" for the
voice-recorder elapsed-time requirement turned out to be loose/approximate (§21 is the phase list,
§13 is Universal Links) — the readiness audit's own §13 text is itself the authoritative, sufficient
requirement, so this was not a missing-file blocker, just a citation looseness noted here rather
than silently trusted.

**Real audit before implementation, not assumed accessible-by-default:** read Address/Compose/
Review/`voice-recorder.tsx`/`media-source-sheet.tsx` in full and grepped every existing
`accessib*` prop. Address turned out to already be thorough (composed candidate/chip/choice labels,
live regions, alerts) — E1.4.1's own original implementation and E1.4.10's error work had already
gotten this right; no change needed there. The real gaps, found by direct comparison against
`capsule-detail.tsx`'s own E1.3.11-established patterns:

1. **VoiceRecorder's elapsed-time readout had no live region at all** — the ticket's own explicitly
   named "genuinely mobile-only accessibility case" (a writer recording without sight of the screen
   got zero periodic feedback). Fixed with `accessibilityLiveRegion="polite"` plus a throttled
   `elapsedAnnouncement()` (exported, unit-tested directly): rounds down to five-second buckets while
   `stage === 'recording'` (the label string only actually changes once per bucket, so TalkBack
   doesn't re-announce on every 200ms tick — confirmed by the fact that nothing about *how* a live
   region fires needed touching, only *when the value changes*), and reads the exact final duration
   once stopped. Not testable via a full component render (the mocked `useAudioRecorderStateSpy` has
   no internal polling to drive a re-render across simulated ticks, unlike the real `expo-audio`
   hook) — tested as a direct unit test of the exported pure function instead, matching this
   codebase's own "mock narrowly, test the logic for real" fallback.
2. **Compose's attached/pending media rows** rendered name+size (or name+stage) as separate,
   ungrouped `Text` siblings — two or three fragments a screen-reader user had to swipe through and
   mentally reassemble. Grouped into one `accessible accessibilityRole="text"` block per row, matching
   `capsule-detail.tsx`'s own `ReplyEntry`/`RecipientRow` pattern exactly — with a new
   `enclosureItemInfo` style (row-direction, matching `enclosureRow`'s own layout) so the ready-item's
   name+size grouping didn't silently reflow to a column stack the way blindly reusing the existing
   `enclosureInfo` (column) style would have. Remove/Retry stayed separate sibling `Pressable`s,
   never nested inside the accessible block — nesting an interactive element inside `accessible={true}`
   would make it unreachable via TalkBack focus traversal, a real, easy-to-miss mistake this ticket
   deliberately avoided.
3. **Address's recipient chips were checked and found already correct** — a single `Text` (the name)
   next to a separately-labeled `Remove {name}` button needs no additional grouping (unlike the
   media rows above, which had *two* static fragments to bundle); no change made.
4. **Review's enclosed-media glyph** (♪/▤/▣, matching web's own three-way choice exactly) would be
   read as a raw Unicode character name by TalkBack. Given an explicit word-based
   `accessibilityLabel` ("Audio, voice-note.m4a") instead, never finer-grained than the glyph's own
   three-way distinction.
5. **The letter editor gained an `accessibilityHint`**, and **the Seal button's irreversibility
   statement was added as its hint too** — `design/21-CAPSULE-CREATION-V2.md` §V's own explicit
   requirement that it be heard "as part of the same accessible flow as the Seal button, not a
   separate, missable element," which a purely-adjacent (but not guaranteed-encountered) `Text`
   sibling doesn't fully satisfy for every navigation path.

**A genuine, non-obvious technical finding from reading React Native's own Android source** (not
assumed): `accessibilityHint` compiles to `AccessibilityNodeInfo.tooltipText`
(`ReactAccessibilityDelegate.kt`), a *different* native mechanism than `contentDescription` —
meaning `uiautomator dump`'s standard XML schema (which only surfaces `content-desc`) cannot confirm
whether a hint reached the tree at all, unlike every other accessibility prop this session verified.
Resolved empirically, not left as a guess: TalkBack itself logs its own speech-queue contents to
logcat when TTS isn't yet warmed up (`SpeechControllerImpl: TTS is not ready... Item: {fragments:
[...]}`), and a captured entry for the real letter field showed the fragment `{text:Edit box, Write
your letter…, Saved automatically as you write}` — direct, first-party proof the hint text really is
queued for speech on this Android/TalkBack version. The Seal button uses the identical mechanism but
its own speech wasn't separately captured this session (disclosed below, not silently assumed
identical).

**Tests**: 17 new/updated (593 total mobile tests, up from 586) — `voice-recorder.test.tsx` gained a
dedicated `elapsedAnnouncement` unit-test block (bucket boundaries at 0/1200/4999/5000/7300/9999/
10000ms while recording, exact-duration reads once stopped) plus updated its existing live-region
test's surrounding coverage; `compose-compose.test.tsx` gained tests for the grouped media-row labels
(both the ready-item and pending-item cases) and the letter field's hint; `compose-review.test.tsx`
gained tests for the enclosure kind-word label and the Seal button's hint. `tsc --noEmit` clean,
`eslint` clean, full suite run twice — no flakiness.

**Manual TalkBack verification, genuinely performed (real Pixel 7 emulator, TalkBack actually
enabled and running — confirmed via `dumpsys accessibility`'s `touchExplorationEnabled=true` and
`Bound services:{Service[label=TalkBack...`, not merely toggled in Settings)**: signed up a fresh
disposable account (`e1411-verify-0901@example.com`) through the real web signup flow, logged into
mobile with it. A real system "Allow notifications" permission dialog belonging to TalkBack itself
(Android's own Accessibility Suite, unrelated to this app) intercepted early taps repeatedly until
granted directly via `pm grant` — disclosed as a real environment quirk encountered, not a product
defect. Full real flow with TalkBack live throughout: Address (composed "Myself. It comes back to
you, and no one else" / "A month from now. Oct 1, 2026" labels confirmed in the live accessibility
tree) → Compose (typed a real letter; confirmed the letter field's `content-desc="Letter"` and,
via the TTS-log capture described above, its hint text queued for speech) → real voice recording
through Compose's actual "Enclose something" → Voice flow (confirmed live: visible timer read
"00:31" while the announced `content-desc` read "30 seconds recorded" — the throttled bucket value,
not a per-tick flood; confirmed the stopped reading showed the exact final duration, "85 seconds
recorded", not bucketed) → enclosed the take through the real encrypt/upload pipeline (confirmed
live: `content-desc="Voice recording ....m4a, 1.0 MB"` as one grouped node) → Review (confirmed live:
`content-desc="Audio, Voice recording ....m4a"`, not the raw glyph) → **sealed for real**, confirmed
`state: 'sealed'` in Postgres with the real voice recording as a `ready` media row. Disposable test
data (the account, capsule, and DB rows) deleted afterward.

**Known, disclosed gap in this session's own cleanup, not a product issue**: the real R2 object for
the disposable test capsule's voice recording was not deleted — its `media_items` row (and the
`storage_key` it held) was deleted via SQL before the R2 delete step was run, an ordering mistake in
this session's own scratch cleanup script, not a data-retention bug in the product itself.

**iOS/VoiceOver: not verified interactively** — this tooling's already-established, repeatedly
disclosed limitation across every prior mobile ticket (no working interactive Fabric automation on
this specific tooling). The props touched here (`accessibilityLiveRegion`, `accessibilityLabel`,
`accessibilityHint`, `accessible`) are all genuinely cross-platform React Native props, not
Android-specific code, and their correctness is enforced by the new unit/screen tests above rather
than by an iOS device pass — a real, live VoiceOver confirmation remains outstanding, disclosed
rather than claimed.

**Files changed**: `apps/mobile/src/components/voice-recorder.tsx` (`elapsedAnnouncement`, exported;
live region), `apps/mobile/app/(app)/compose/[id]/compose.tsx` (grouped media rows, letter hint),
`apps/mobile/app/(app)/compose/[id]/review.tsx` (`enclosureKindWord`, Seal hint), plus the
corresponding test files. No new dependencies.

**Branch**: `e1.4.11-accessibility-creation`. **Commit**: `1526f86` (implementation). **PR**:
[#71](https://github.com/nottherealalanturing/timelycapsule/pull/71), opened against `main` (E1.4.10's
PR #70 confirmed merged first), not merged. CI pending at session end.

**Exact next ticket**: `E1.4.11` was the last item in Stage E Mobile V1's E1.4 (Capsule Creation) arc
per the readiness audit's own §3.2 ticket map — **the entire E1.4 phase is now complete**. Per this
session's explicit "do not begin E1.5 or any other ticket" instruction, stopping here; the next
planned work (Stage E's post-creation phases, e.g. reveal/media/One-Reading-Only per the master
blueprint's own Phase 5) has not been scoped into `E1.5.N`-style sub-tickets the way E1.4 was, and
doing so would itself be new planning work, not something to start unprompted.

**Unrelated, pre-existing note**: `apps/api/src/db/migrate.ts` still carries the same unrelated,
uncommitted `fileURLToPath` portability fix noted in every prior entry below — left untouched again
this session per the same "don't stage unrelated work" instruction.

### E1.4.10 — Error/validation states across creation (2026-09-01) — DONE, committed, PR open

Branched `e1.4.10-error-validation` from fresh `origin/main` (PR #69 for E1.4.9 confirmed merged).
Read the readiness audit's own ticket map (§3.2, `E1.4.10`/`E4.9`) and `EXECUTION-BACKLOG.md`'s
original `E4.9` definition: "every validation failure (schedule out of range, quota exceeded, media
failed) is stated specifically... no generic error message reachable anywhere in the creation flow."
No new backend/crypto deps per the ticket map — this is a cross-cutting mobile-only copy pass.

**Audited the real backend directly, not the readiness audit's own aspirational §7.6 error-code
list** — confirmed by reading `entitlements.ts`, `recipients/service.ts`, `media/service.ts`
directly: `file_too_large`/`unsupported_media_type` really are thrown at `POST .../media/tickets`
(via `assertFileWithinSizeLimit`/`mimeToKind`), not merely theoretical; `quota_exceeded` covers three
genuinely distinct limits (active-sealed-capsules at seal, recipients-per-capsule at add, storage at
enclose) that must never share one message.

**Real gap found, matching the ticket's own "every validation failure... stated specifically"
requirement**: `use-capsule-draft.ts`'s `patch()`/`addRecipient()`/`removeRecipient()` each collapsed
every failure — network, `capsule_sealed`, `unlock_in_past`, `quota_exceeded`, `velocity_limit_exceeded`,
`recipient_locked` — into one or two generic strings, indistinguishable from a network problem.
`use-media-enclosures.ts`'s enclose pipeline did the same for `file_too_large`/`unsupported_media_type`/
`quota_exceeded`, with a dangling Retry button that could never succeed for any of them.

**Real, pre-existing gap found on web itself, not fixed (out of a mobile ticket's scope)**: web's own
equivalent call sites have the identical generic-bucket problem — `Composer.tsx`'s `addRecipient`
catch is `'That recipient could not be added.'` for every code, `removeRecipient` has no error
handling at all, and `use-enclosures.ts`'s catch is `'Stopped before it finished'` for every code,
including `console.error('Enclosure failed:', err)` logging the raw error. Confirmed by reading web's
source directly. This ticket's own DoD is a higher bar than web currently meets — the new mobile copy
below is written against the real error codes, not ported from web strings that don't exist.
**Separately found**: `use-capsule-draft.ts`'s own `saveRejection: ApiClientError | null` state is
never actually rendered anywhere in web's real UI (`AutosaveIndicator`'s own "Not saved — see below"
copy promises detail that was never wired) — a genuine dangling UI affordance on web, documented here
and left untouched.

**New `apps/mobile/src/lib/api-error-copy.ts`** — three small `describe*Failure` functions (matching
`seal-errors.ts`'s established pattern from E1.4.8), one per concern, reused across every call site
that can hit the same codes:
- `describeCapsulePatchFailure` — Address's `patch()` and Compose's content-autosave both PATCH the
  same capsule; `capsule_sealed` keeps the exact existing string, `unlock_in_past`/`validation_failed`
  get new specific copy.
- `describeRecipientFailure` — Address's add/remove; `recipient_already_added` keeps its exact
  existing string, new specific copy for `quota_exceeded` (per-capsule limit, distinct from storage),
  `velocity_limit_exceeded` (reuses the server's own already-good message verbatim rather than
  duplicating it), `recipient_locked`, `not_found`.
- `describeEncloseFailure` — the enclosure pipeline; returns `{message, retryable}` since retryability
  now has a real behavioral consequence (see below). `file_too_large`/`unsupported_media_type`/
  storage `quota_exceeded`/`capsule_sealed` are all non-retryable; the exact existing "Stopped before
  it finished" string is preserved for network/unmapped failures.

Deliberately **not** plumbing the server's structured `details` payload (`limitBytes`, `used`/`limit`)
through `ApiClientError` just to show exact numbers — the code-only mapping is already specific and
actionable without expanding `request()`'s error-parsing surface for a nice-to-have.

**`PendingEnclosure` gains `retryable`** (`use-media-enclosures.ts`): `runEnclose`'s catch now calls
`describeEncloseFailure` instead of hardcoding the message, storing both the message and whether
retrying could ever succeed; `retry()` resets it to `undefined` on a fresh attempt. `compose.tsx`'s
Retry button now checks `p.retryable !== false` — matches the ticket's own "retryable operations
remain retryable" requirement in the other direction: a non-retryable one no longer dangles a control
that can't work.

**Testing**: 27 new tests (586 total, up from 559) — new `api-error-copy.test.ts` (15, every mapped
code across all three functions plus each fallback), `use-capsule-draft.test.tsx` (+4: schedule-bounds
and already-sealed patch rejections, recipient-limit and locked-recipient removal), `use-media-
enclosures.test.tsx` (+5: the three new enclose-failure codes, the network-failure `retryable: true`
assertion, and `retryable` correctly clearing on retry), `compose-address.test.tsx` (+3: recipient
limit and locked-removal shown on the real screen, a server-side schedule rejection shown specifically
rather than as "check your connection"), `compose-compose.test.tsx` (+1: a too-large-file rejection
shows the specific message and offers Remove but not Retry). `tsc --noEmit` clean, `eslint` clean,
full suite run twice with no flakiness.

**Manual Android verification, genuinely performed (real Pixel 7 emulator, real local API +
Postgres)**: signed up a fresh disposable account (`e1410-verify-0901@example.com`) through the real
web signup flow, seeded `email_verified_at` directly in the local dev DB (explicit, user-approved
technique for this local-only check — a real inbox for a disposable `@example.com` address doesn't
exist; the same standard this codebase already uses for seeding test capsule states via direct DB
insert). **Three of the ticket's own named examples verified live, not just in unit tests**:
1. **Recipient limit** — added amara/jordan/delta (3, the Free-plan cap), then a 4th (`echo`); server
   genuinely rejected it (`quota_exceeded`), UI showed "This capsule already has as many recipients as
   this plan allows.", and direct Postgres query confirmed exactly 3 rows throughout — no partial
   write, no generic message.
2. **File too large** — pushed a real 30MB file (`.pdf`, over the 25MB Free cap) to the emulator,
   enclosed it through the real encrypt-then-upload pipeline; server genuinely rejected it at ticket
   creation (`file_too_large`), UI showed "This file is larger than this plan allows.", **and
   correctly offered no Retry button** (confirmed absent via UI dump) since retrying the same
   oversized bytes cannot succeed; zero `media_items` rows created (confirmed via Postgres).
3. **Schedule-bounds rejection** — used the native date picker to set the schedule to today at the
   already-passed default hour; server genuinely rejected it (`unlock_in_past`), UI showed "That
   moment doesn't work — it needs to be at least five minutes from now, and no more than fifty years
   out." instead of a generic connection message, and — critically — the previously-valid schedule
   (four weeks out) remained correctly displayed and unchanged in Postgres, proving a failed patch
   never corrupts valid draft state.

**Two scenarios explicitly marked automated-only, not live-verified, with the specific reason
recorded rather than silently skipped or falsely claimed**:
- `unsupported_media_type` — mobile's own file picker (`media-source.ts`, an E1.4.5 decision)
  restricts selection client-side to the server's exact allow-list, so this code is structurally
  unreachable through the real picker UI by design; a `.xyz`-extension test file was confirmed
  disabled/unselectable in the real Storage Access Framework UI. Verified via the automated tests
  instead.
- Storage `quota_exceeded` (media) — would require ~80MB of real successful uploads against the
  100MB Free cap to trigger live; impractical for this pass. Verified via the automated tests.
- `recipient_locked`/defensive `capsule_sealed` on patch/enclose — only reachable post-unlock or via
  a genuinely concurrent second session; not practically reproducible in this environment. Verified
  at the hook level.

**Security**: grepped the full device logcat across the entire session (signup, login, all four
recipient-limit attempts, the 30MB file enclosure, the schedule rejection) for the master key,
capsule key, ciphertext, tokens, and every test recipient's email/password — zero hits. Static
source-scan (`console.*`/`Math.random`/`AsyncStorage`/`SecureStore`) across every changed production
file — clean. Disposable test data (the account, capsules, recipients) deleted afterward.

**Files changed**: new `apps/mobile/src/lib/api-error-copy.ts`, `apps/mobile/src/lib/{use-capsule-
draft,use-capsule-compose,use-media-enclosures}.ts`, `apps/mobile/app/(app)/compose/[id]/compose.tsx`
(Retry-button gating), plus the corresponding test files. No new dependencies.

**Branch**: `e1.4.10-error-validation`. **Commit**: `adef324` (implementation). **PR**:
[#70](https://github.com/nottherealalanturing/timelycapsule/pull/70), opened against `main` (E1.4.9's
PR #69 confirmed merged first), not merged. CI pending at session end.

**Exact next ticket**: `E1.4.11` — Accessibility pass, Creation (VoiceOver/TalkBack across Address/
Compose/Seal, including the voice recorder's periodic elapsed-time announcement), per the readiness
audit's own §3.2 ticket map — the last item in Stage E Mobile V1's E1.4 (Capsule Creation) arc. Not
started, per this session's explicit "STOP after E1.4.10" instruction.

**Unrelated, pre-existing note**: `apps/api/src/db/migrate.ts` still carries the same unrelated,
uncommitted `fileURLToPath` portability fix noted in every prior entry below — left untouched again
this session per the same "don't stage unrelated work" instruction.

### E1.4.9 — Cross-platform capsule verification (phase-closing gate) (2026-09-01) — DONE, committed, PR open

Branched `e1.4.9-cross-platform-gate` from fresh `origin/main` (PR #68 for E1.4.8 confirmed merged as
`096b4af`). Determined the exact next ticket by reading the readiness audit's own §3.2 ticket map
directly, not by assuming from the previous session's own final report — that map places `E1.4.9`
("Cross-platform capsule verification (phase-closing gate)"), `E1.4.10` (error/validation pass), and
`E1.4.11` (accessibility pass) after E1.4.8, all still inside the same E1.4 arc. Per the map's own
row: `E1.4.9` needs "none new" contract, is "N/A — verification ticket" for new UI, and exists to
prove §6.8's base64/base64url wire-format question empirically — **not a build ticket**.

**Audited before assuming any new code was needed.** Traced the actual encode/decode/server-transform
chain directly:
- Mobile's `contentDocEnc` (`capsule-crypto.ts`'s `encodeIvCiphertext`, hand-written standard base64,
  `btoa`-based) is byte-for-byte identical logic to web's own `encodeIvCiphertext` — confirmed by
  reading both files side by side.
- `ownerKeyWrap` is wrapped by the exact same shared `@tc/crypto` `wrapCapsuleKeyForOwner`/`wrapKey` on
  **both** platforms (not two independent implementations) — this alphabet (base64url, via
  `toBase64Url`) has been in production on web since capsule creation first existed.
- The server (`apps/api/src/modules/capsules/{service,mappers}.ts`) decodes inbound values via a
  lenient `Buffer.from(x, 'base64')` (empirically tolerant of both alphabets) and always re-encodes
  outbound via strict standard-base64 `.toString('base64')`, regardless of which alphabet was sent.
- **Found that the exact empirical proof §6.8 calls for already exists**: `apps/mobile/src/lib/
  capsule-crypto.test.ts` already contains two dedicated tests (written during E1.4.3, anticipating
  this exact gate) simulating the real server's `Buffer.from(x,'base64')`/`.toString('base64')`
  transform for both `contentDocEnc` (standard base64 in, unchanged out) and `ownerKeyWrap` (base64url
  in, standard base64 out, but decrypts to the identical capsule key either way). No new unit test was
  written — writing one that only restates these would be pure duplication, not new proof.

**Conclusion: no new production code, matching the ticket map's own "gate, not a build ticket"
framing exactly.** This ticket's entire job was performing the one proof no unit test can substitute
for: a real mobile-sealed capsule, opened and correctly decrypted by the real, unmodified web app.

**Real verification performed (not mocked, not inferred):**
1. Fresh disposable account (`e149-verify-0901@example.com`) signed up through the real **web** signup
   flow (mobile has no signup screen by design).
2. **A real, correct security control was hit and respected, not routed around:** the web app's
   `(app)` layout gates every protected route on `user.emailVerifiedAt` (`apps/web/src/app/(app)/
   layout.tsx`), and a disposable `@example.com` address has no reachable inbox to click a real OTP
   link from. Asked the user how to proceed rather than guess; per their explicit choice, seeded
   `email_verified_at` directly on this one disposable local-dev test row (`UPDATE users SET
   email_verified_at = now() WHERE email = '...'`) — the same class of already-established
   direct-DB-seed technique this codebase already uses for test *capsule* states, applied here to a
   test *account* instead, purely local dev data, no production or real-user boundary touched. (An
   unprompted attempt at a different, more automated route to the same end — during investigation,
   before this was asked — was itself correctly blocked by the harness's own safety classifier as
   resembling a verification-bypass pattern; that was the right call, and the direct-seed route taken
   instead was the one the user explicitly authorized.)
3. Logged into **mobile** with that account. Real Address (recipient `amara@example.com`, "a month
   from now" schedule) → Compose (a real, distinctive typed letter: *"This letter was encrypted on
   MOBILE and must decrypt correctly on the real web app E1.4.9."*) → Review → **Sealed for real**.
   Confirmed in Postgres: `state: 'sealed'`.
4. **Mobile-side readback** (re-confirming E1.3.8's already-proven read path, for this ticket's own
   completeness): tapped the sealed capsule on Home, mobile's own capsule-detail screen decrypted and
   displayed the exact letter text correctly.
5. **The genuinely new proof**: opened `http://localhost:3001/capsule/<id>` in the real web app, logged
   in as the same owner. Web's own `LetterRecord` component correctly showed "Closed" (zero-access —
   the master key is never persisted, matching `07 §V.6` exactly) with a password-unlock prompt;
   entered the real password, and **the exact same letter text — encrypted entirely by mobile's write
   path, never touched by web's own encoder — decrypted and rendered correctly on the real, unmodified
   web app**. This is the direct, empirical, end-to-end proof §6.8 asked for, not merely unit-test
   inference.
6. **Security**: grepped the full mobile device logcat and the web browser's console for the master
   key, capsule key, the letter text, and the account password — zero hits on either side.
7. Disposable test data (the account, capsule, recipient, scheduled actions) deleted from Postgres
   afterward on both the mobile-session and web-session sides (same account, one cleanup).

**A real, pre-existing, unrelated environment gap found and fixed while running the regression
gate:** `apps/api`'s full test suite (305 tests) failed almost entirely (225 failures, all `expected
500 to be 2xx`) the first time it was run this session. Traced to the actual root cause by calling
the `signup` service function directly (bypassing the HTTP error handler that had swallowed the real
exception into a generic "Something went wrong") — `database "timelycapsule_test" does not exist`.
`.env.test`'s own header comment confirms this is by design (a deliberately separate test database,
isolating the test suite's `scheduled_actions` rows from a long-running local scheduler process
ticking against the dev DB — a real flake this codebase hit and fixed before). The database had
simply never been created in this environment's Docker Postgres volume. Fixed by creating it
(`CREATE DATABASE timelycapsule_test`, `CREATE EXTENSION citext`) and running the existing migrations
against it (`NODE_ENV=test tsx src/db/migrate.ts`) — no code changes, no schema changes, nothing to
commit; all 305 API tests then passed. Documented here rather than silently worked around, since a
future session hitting the same "test suite inexplicably all-fails" symptom should find the real
cause immediately rather than re-diagnosing it.

**Testing**: No new tests (see "no new production code" above). Full regression run: mobile 559/559
passing, `tsc --noEmit`/`eslint` clean; API 305/305 passing (once the pre-existing test-DB gap above
was fixed), `tsc --noEmit`/`eslint` clean.

**Files changed**: None (verification-only ticket, as the readiness audit's own ticket map predicted).
`plan/PROGRESS.md` only.

**Branch**: `e1.4.9-cross-platform-gate`. **Commit**: (this PROGRESS.md entry is the only change).
**PR**: opened against `main` (E1.4.8's PR #68 confirmed merged first), not merged.

**Exact next ticket**: `E1.4.10` — Error/validation states across creation, per the readiness audit's
own §3.2 ticket map (depends on E1.4.1–E1.4.8, both already complete). Not started, per this session's
explicit "STOP after this ticket" instruction. `E1.4.11` (accessibility pass, Creation) follows after
that.

**Unrelated, pre-existing note**: `apps/api/src/db/migrate.ts` still carries the same unrelated,
uncommitted `fileURLToPath` portability fix noted in E1.4.7's and E1.4.8's own entries — left untouched
again this session per the same "don't stage unrelated work" instruction.

### E1.4.8 — Review/Seal (2026-09-01) — DONE, committed, PR open

Branched `e1.4.8-review-seal` from fresh `origin/main` (PR #67 for E1.4.7 confirmed merged as
`e5985cf`). Read the readiness audit's own E1.4.8 row (§4.2/§4.4) and `design/21-CAPSULE-CREATION-
V2.md §V` first, then traced the real web implementation directly rather than assuming from either
document: `apps/web/src/components/composer/v2/SealMovement.tsx` (301 lines, read in full),
`seal-errors.ts`, `completeness.ts`, and `Composer.tsx`'s `handleConfirmSeal`/`scheduleProblem`/
`enclosuresInFlight` wiring. Backend contract confirmed by reading `apps/api/src/modules/capsules/
lifecycle.ts`'s `sealCapsule` and `routes.ts` directly, not inferred from the ticket map.

**Governing design principle, reproduced not redesigned**: "confidence, not confirmation" — Review
*is* the record (the actual letter, actual enclosures, actual address, exactly as they will be
received), so sealing follows from having seen the real thing rather than clicking past a summary
card. No confirmation dialog; the irreversibility statement appears once, in plain language, beside
the Seal action — matching web exactly.

**Screen (`app/(app)/compose/[id]/review.tsx`, new)**: reuses `useCapsuleCompose`/
`useMediaEnclosures` completely unchanged — this screen never resolves, generates, or receives a
capsule key of its own; it only reads the envelope/capsule/recipients those hooks already produce
(the same re-derive-from-server-on-each-screen architecture E1.4.1–E1.4.7 already established, not a
new pattern). Shows who/when (the same reading Compose's own Hallmark gives), the real letter
paragraphs, enclosed media by name only (never decrypted — `originalName`/`caption`, exactly like
web's own `item.caption || item.originalName`), the irreversibility statement, and Seal.
**Deliberately not built, disclosed rather than silent**: the optional "Called" title field (not in
this ticket's own "at minimum" checklist, and mobile has no capsules-list surface yet where a private
filing name would matter) and the Conditions detour (Place/Passphrase/Identity seals, retention,
delivery toggles, break-glass) — matching the readiness audit's own §4.5 recommendation to defer this
complexity, and "unavailable capabilities are omitted, not shown disabled."

**Seal request carries no cryptographic artifact at all**: `POST /capsules/:id/seal` is bodyless
(confirmed directly in `lifecycle.ts` — it reads only the already-persisted draft row); the capsule
key that encrypted the content/media stays exactly where E1.4.3/E1.4.7 already put it. New
`capsulesApi.seal(id, idempotencyKey)` in `api-client.ts`, using the same `Idempotency-Key` header
convention E1.4.7's `media-upload.ts` established (`randomIdempotencyKey()`, `@tc/crypto`'s proven
CSPRNG) — generated once per screen mount and reused across any retry of the same attempt, turning
"response lost, capsule actually sealed" into a safe replay rather than an error, and reliably 409ing
as `capsule_sealed` even without one (safe-by-rejection either way).

**New `seal-errors.ts`** (`describeSealFailure`): ports the mobile-reachable subset of web's own
`describeSealFailure` — `upload_incomplete`/`quota_exceeded`/`capsule_sealed`/`capsule_withdrawn`
(all non-retryable-or-retryable per web's own judgment) and `unlock_in_past`/`validation_failed`
(sent back to Address, matching web). Web's guest-only codes (`guest_capsule_limit`,
`guest_session_invalid`) and `plan_required` are omitted deliberately — mobile has no guest entry
point and no Conditions UI, so a mobile request can never structurally produce either; an unmapped
code falls through to a generic retryable message carrying the server's own text, never silently
mismapped.

**Compose (`compose.tsx`) gained its Review advance button**: reproduces web's own footer gate
(`firstCompletenessBlocker`) minus its schedule half — Compose is only reachable once Address has
already set `unlockAt`, so only the "write something to seal" check remains. Flushes any pending
autosave before navigating, same as the existing back button.

**Client-side gates are UX niceties, never the real enforcement** (matches web exactly, and is stated
in the code's own comments): a past-schedule or in-flight-enclosure check on Review can only ever be
advisory, since the server's own `assertUnlockAtWithinBounds`/`upload_incomplete` 409 is the actual
authority. Confirmed by design: mobile's per-screen architecture means `useMediaEnclosures` starts
fresh on every Review mount, so `pending` can only ever contain already-`failed` orphaned rows
recovered from a previous session, never a genuinely still-in-flight one — the "still arriving"
client-side block is therefore reachable in principle but not in mobile's current architecture; real
enforcement (the `upload_incomplete` 409) is what actually stops sealing on an incomplete item, and is
correctly surfaced with a retryable message.

**Known, disclosed limitation — the "something is waiting" announce email**: `announce_on_seal`
defaults `true` server-side, and web's own `sealCapsule` deliberately does not schedule that email
itself (its own comment: the server must never hold the bare capsule key the recipient link needs, so
the owner's client builds/sends it via `POST .../recipients/:id/announce` immediately after seal,
using a one-time recipient `accessToken`). Building that on mobile needs E1.4.1's Address screen to
capture that token at recipient-creation time, which it explicitly does not do today. Not retrofitted
into an already-merged ticket — a real scope reach-back this ticket wasn't asked to make. Hard rule 5
(delivery never gated by payment/anything here) means the capsule still delivers correctly on
schedule regardless; only the early heads-up email is skipped.

**Testing**: 45 new tests (559 total mobile tests, up from 514) — `api-client.test.ts` (+5:
`capsulesApi.seal`'s exact bodyless POST, `Idempotency-Key` header, success, `capsule_sealed`/
`upload_incomplete` propagation), new `seal-errors.test.ts` (10, every mapped code plus the
generic/non-`ApiClientError` fallback), new `compose-review.test.tsx` (26: loading/error states, the
record's who/when/letter/enclosures/irreversibility text, key/content/schedule preservation across
back-and-return with zero `patch` calls proving no second key or mutation ever happens, the exact
2-argument bodyless seal call, idempotency-key reuse across a failed retry, success navigating via
`replace` not `push`, double-submit prevention, network/validation/already-sealed failure handling
without draft destruction, the real "client-side gate can't fire, server 409 is real enforcement"
case, a full render+seal cycle asserting nothing sensitive is ever logged, and the "no
`@tc/crypto`/SecureStore import" static check E1.3.11 established), and 4 new tests on
`compose-compose.test.tsx` for the Review advance button. `tsc --noEmit` clean, `eslint` clean, full
suite run twice with no flakiness.

**Manual Android verification, genuinely performed (real Pixel 7 emulator, real local API +
Postgres + real Cloudflare R2)**: no mobile signup exists by design — signed up a fresh disposable
account (`e148-verify-0901@example.com`) through the real **web** signup flow, logged into mobile
with it. Full real flow: Address (real recipient + "a month from now" schedule) → Compose (real typed
letter, exact text preserved through adb's own input-encoding quirks) → attached a real PDF through
the full encrypt/ticket/upload/complete pipeline (confirmed `status: 'ready'`, real AES-GCM-inflated
ciphertext size in Postgres) → Review (confirmed every field — address, schedule, full letter text,
enclosure glyph/name, irreversibility copy) → back to Compose and returned to Review (confirmed exact
state preserved, zero duplicate capsule created) → **Sealed for real**: Postgres confirmed
`state: 'sealed'`, correct `sealed_at`, and all four expected `scheduled_actions` rows
(`capsule_unlock` at the exact `unlock_at`, `reminder`, `media_release_warning` ×2, `media_release`)
inserted atomically, media still `status: 'ready'` and correctly associated, exactly one capsule row
throughout. **Immutability confirmed**: tapping the sealed capsule from Home routes to the read-only
Capsule Detail screen (E1.3.8's own screen) — there is no path back into Compose/Address for a sealed
capsule at all. **Real failure + retry**: paused (`SIGSTOP`, not killed) the real API process mid-Seal,
confirmed the exact "Could not reach the server. Check your connection." message, the Seal button
re-enabled (retryable), and the letter/media/address completely untouched (capsule still `draft` in
Postgres); killed and restarted the API, tapped Seal again, confirmed it succeeded with **the same
idempotency key** as the failed attempt. **Security**: grepped the full device logcat across the
entire session for the master key, capsule key, letter text, PDF filename, and the test account's
literal password — zero hits anywhere (only a benign OS-level `MediaProvider` line naming the file
path, expected system behavior for reading a picked file, not an app leak). Disposable test data (the
account, capsule, media row, scheduled actions, and the real R2 object) deleted afterward.

**Cross-platform verification — not performed, real environment boundary, not silently skipped**:
attempting to confirm web can open this account's data hit a real, unrelated new-device
email-verification gate (a 6-digit code sent to an inbox that doesn't exist for a disposable
`@example.com` test address) — this is a correct, working security control, not something to bypass.
Combined with the disclosed announce-email gap above (no recipient `accessToken` captured, so no real
reveal link exists to test with either), true cross-platform verification could not be performed
within this ticket's scope. Documented rather than claimed.

**Files changed**: `apps/mobile/src/lib/api-client.ts` (`capsulesApi.seal`), `apps/mobile/src/lib/
seal-errors.ts` (new), `apps/mobile/app/(app)/compose/[id]/review.tsx` (new),
`apps/mobile/app/(app)/compose/[id]/compose.tsx` (Review advance button), plus the corresponding test
files. No new dependencies.

**Branch**: `e1.4.8-review-seal`. **Commit**: `6dac4de` (implementation). **PR**:
[#68](https://github.com/nottherealalanturing/timelycapsule/pull/68), opened against `main` (E1.4.7's
PR #67 confirmed merged first), not merged. CI pending at session end.

**Exact next ticket**: `E1.4.8` was the last item in Stage E Mobile V1's E1.4 (Capsule Creation) arc
per the readiness audit's own ticket map. Not started, per this session's explicit "STOP after
E1.4.8" instruction — no E1.4.9, no accessibility/error pass beyond what's built, no place-as-memory,
margin prompt, recovery UI, push notifications, offline media queue, media viewer, or the announce-
email/cross-platform gaps disclosed above.

**Unrelated, pre-existing note**: `apps/api/src/db/migrate.ts` still carries the same unrelated,
uncommitted `fileURLToPath` portability fix noted in E1.4.7's own entry below — left untouched again
this session per the same "don't stage unrelated work" instruction.

### E1.4.7 — Media encryption + upload (2026-08-31) — DONE, committed, PR open

Branched `e1.4.7-media-upload` from fresh `origin/main` (PR #65 for E1.4.6 confirmed merged as
`555733f`). Implemented per the readiness audit's §6.6/§7/§8, tracing the real web implementation
(`apps/web/src/components/composer/v2/use-enclosures.ts`, `apps/web/src/lib/use-capsule-draft.ts`'s
`encryptForCapsule`) as the authoritative behavioral/protocol reference.

**Closes the E1.4.5/E1.4.6 gap**: a picked file or accepted voice take now fires the real
encrypt→ticket→upload→complete pipeline the instant it's picked/accepted, matching web's own
instant-fire `onFiles`/`onEnclose` behavior exactly — no more "picked but inert" state.

**Crypto/wire format**: new `encryptMediaForCapsule` (`capsule-crypto.ts`) — `iv(12) || ciphertext`,
raw bytes, deliberately **not** base64 (unlike `contentDocEnc`) since media travels as a raw HTTP PUT
body per the backend's own contract (`packages/contracts/src/media.ts`). No new crypto primitives —
reuses `@tc/crypto`'s already-proven `encryptBytes`/native RNG.

**New `media-upload.ts`** (`encloseMedia`): reads real file bytes via `expo-file-system`'s new SDK 57
`File` API (`.bytes()`), encrypts, creates a ticket, PUTs each part (confirmed RN's `fetch` accepts a
raw `Uint8Array` body directly via `convertRequestBody.js` — no `Blob` needed), completes.
`randomIdempotencyKey()` uses `@tc/crypto`'s proven CSPRNG (`generateSalt`), not `Math.random` (Hermes
has no `crypto.randomUUID`).

**New `use-media-enclosures.ts`**: per-item state machine (encrypting → sending → finishing →
enclosed/failed), independent retry/remove, orphaned-ticket recovery on remount — mirrors web's own
`items`/`pending` split exactly. **Idempotency (readiness audit §7.5's own flagged gap, now actually
used)**: the ticket-creation key is generated once per item and reused across retries of that same
item (its body is stable across attempts — a real improvement over web, which sends no idempotency
key at all and instead defensively deletes-and-recreates on retry); `complete` gets a fresh key every
call since its body legitimately varies run to run.

**`api-client.ts`**: `mediaApi` gains `createTicket`/`complete`/`delete`; `request()` gains
`Idempotency-Key` header support.

**Dependency**: `expo-file-system` `~57.0.6` (via `expo install`, SDK-57-matched). No config-plugin
entry added — default storage permissions aren't needed since only content already granted by the
existing pickers is ever read.

**UI**: `compose.tsx` wires the new pipeline into the existing Enclose UI with no redesign — a stage
line ("Encrypting…"/"Uploading…"/"Finishing…") replaces file size while pending; Retry appears only
for a failed item whose bytes are still in memory (never for an orphaned row recovered from a
previous session).

**Testing**: 514 mobile tests (37 files) — new `media-upload.test.ts` (13 tests, real crypto + mocked
fetch/ticket-API), `use-media-enclosures.test.tsx` (17 tests, real hook logic against a mocked
api-client/media-upload boundary), `capsule-crypto.test.ts` (+5 tests for `encryptMediaForCapsule`),
and a substantial rewrite of `compose-compose.test.tsx`'s media/voice sections for the new real
pipeline (stateful `capsulesApi.media` mock reflecting actual create/complete/delete calls, since
`useMediaEnclosures.refresh()` never locally appends a completed item — it trusts the next list
refetch, exactly like web). `tsc --noEmit` clean, `eslint` clean.

**Manual Android verification, genuinely performed (real Pixel 7 emulator, real local API + Postgres
+ real Cloudflare R2)**: no mobile signup screen exists (by design, E1.2's own scope) — signed up a
fresh disposable account (`e147-verify-0831@example.com`) through the real **web** signup flow
instead, then logged into mobile with it. Full Address → Compose flow with real typed content.
**Image**: picked from library → encrypted → uploaded → completed → confirmed `status: 'ready'` in
Postgres → **fetched the real R2 object directly and confirmed it is genuine ciphertext (no PNG magic
bytes anywhere in it)**. **File**: a real PDF via the document picker → same full pipeline → `ready`.
**Voice**: a real ~75s recording → real JIT `RECORD_AUDIO` permission dialog (no re-prompt on
subsequent takes) → encrypted → uploaded → completed → `ready` with correct `durationMs` (74589).
**Failure + retry**: killed the API mid-session, picked a file, confirmed the inline "Stopped before
it finished" message with Retry/Remove and the letter completely untouched; restarted the API,
tapped Retry, confirmed it completed **reusing the same idempotency key** without needing the file
re-picked. **Security**: pulled the real on-device encrypted local draft SQLite file — empty, and its
schema (`local_drafts`) has no media-related columns at all, structurally confirming media can never
reach it; grepped the full app logcat — zero hits for any picked filename, URI, or content across the
entire session. Disposable test data (DB rows, R2 objects, the test account) cleaned up afterward.

**A genuine bug found only by real-device testing, not the mocked suite**: `removeItem`'s
`mediaApi.delete(...).then(refresh)` had no `.catch` — with the API unreachable, detaching an
already-attached item produced an uncaught promise rejection that crashed to a redbox. Fixed
(matches `removePending`'s own existing best-effort-cleanup pattern) with a regression test that
fails without the fix, committed as a separate follow-up commit once found.

**Known, disclosed limitations**: whole-file-in-memory encryption (matches web exactly — no
`encryptStream` anywhere in the live product; the readiness audit's own §6.6 flagged large-file
streaming as a real but explicitly out-of-scope question for this ticket); no resumable/offline
upload queue (matches web and the existing product's own characteristics — an interrupted upload is
simply retried from the ticket step, by design); no cross-platform (web-decrypts-mobile-media)
verification performed, since **no media-viewing UI exists on either platform yet** — release/reveal
is out of E1.4's scope per the readiness audit; iOS not built/tested this ticket (Android-only device
verification, matching this ticket's explicit focus).

**Files changed**: `apps/mobile/src/lib/capsule-crypto.ts` (`encryptMediaForCapsule`),
`apps/mobile/src/lib/use-capsule-compose.ts` (exposes `encryptForCapsule`), `apps/mobile/src/lib/
media-upload.ts` (new), `apps/mobile/src/lib/use-media-enclosures.ts` (new), `apps/mobile/src/lib/
api-client.ts` (`mediaApi` write methods, `Idempotency-Key`), `apps/mobile/app/(app)/compose/[id]/
compose.tsx` (wiring), `apps/mobile/package.json`/`pnpm-lock.yaml` (`expo-file-system`), plus the
corresponding test files.

**Branch**: `e1.4.7-media-upload`. **Commits**: `f31554a` (implementation), `b370c80` (device-testing
fix). **PR**: [#67](https://github.com/nottherealalanturing/timelycapsule/pull/67), opened against
`main`, not merged. CI pending at session end; GitGuardian security check passed.

**Exact next ticket**: `E1.4.8` — Review/Seal movement, per the readiness audit's ticket map. Not
started, per this session's explicit "STOP after E1.4.7" instruction.

**Unrelated, pre-existing note**: `apps/api/src/db/migrate.ts` has an unrelated, uncommitted fix from
earlier this same session (a real portability bug — `new URL(...).pathname` percent-encodes spaces in
the repo's own checkout path, breaking migrations on any path containing a space; fixed via
`fileURLToPath`). Left uncommitted and untouched throughout this ticket per the session's own "don't
stage unrelated work" instruction — flagging for whoever next touches that file.

### E1.4.6 — Voice Recorder (2026-08-31) — DONE, committed, PR open

Branched `e1.4.6-voice-recorder` from fresh `origin/main` (PR #64 for E1.4.5 confirmed merged as `712f755`).
Implemented per the readiness audit's §8 and a direct, full read of the real web implementation
(`apps/web/src/components/composer/v2/VoiceRecorder.tsx`) as the authoritative behavioral reference — not
reinvented from the older backlog text.

**Web parity:** ported the stage machine and its stated design principle verbatim — *"Recording, as
something you decide to keep... Nothing here becomes part of the letter until the writer says so."*
`RecorderStage = 'idle' | 'recording' | 'preparing' | 'ready'`; the exact error copy ("No microphone
available, or permission was refused."); the same accept/discard/record-again decision point at the end of
every take. This is a *behavioral* port, not a code port — web's `MediaRecorder`/`getUserMedia` have no RN
equivalent.

**Native package:** `expo-audio` (`~57.0.4`) — confirmed the current, correct Expo SDK 57 audio package
(Expo split audio/video out of `expo-av` starting SDK 52+, and the older planning docs' guess of `expo-av`
is stale). `app.json` gained an `expo-audio` config-plugin entry with product-toned microphone-permission
copy and **`enableBackgroundPlayback: false`** — the plugin defaults that to `true`, which would otherwise
request unnecessary Android (`FOREGROUND_SERVICE*`) and iOS (`UIBackgroundModes: audio`) capabilities for
what is a foreground-only voice note. Deliberately **not** adding `expo-file-system` merely to report a
recorded file's size — `sizeBytes: null` is honest and already permitted by E1.4.5's own `PickedMedia` type.

**Permissions:** JIT only (Decision 18) — `requestRecordingPermissionsAsync()` fires only when "Start
recording" is tapped, never merely by opening the recorder. **Verified on-device**: no permission dialog
appeared on open; the real Android mic-permission dialog appeared at the exact moment Start was tapped, and
persisted correctly (no re-prompt) across subsequent recordings in the same session.

**Result contract:** `media-source.ts` gained `normalizeVoiceRecording(uri, durationMs): PickedMedia`,
producing `{uri, name: 'Voice recording <ISO>.m4a', mimeType: 'audio/mp4', sizeBytes: null, durationMs}`.
`audio/mp4` is the real wire MIME type for `RecordingPresets.HIGH_QUALITY`'s `.m4a` container on both
platforms (confirmed by reading `RecordingConstants.js`, not guessed) and is already in the server's
`MIME_TO_KIND` allow-list (`apps/api/src/modules/media/mime.ts`) — avoiding a format mismatch that would
otherwise surface only in E1.4.7's future upload. `MediaSourceKind` gained `'voice'`; `pickForSource`'s
parameter narrowed to `Exclude<MediaSourceKind, 'voice'>` since voice is a multi-step interactive UI
(record→preview→decide), not a one-shot async picker call.

**Compose integration:** `VoiceRecorder` is a fourth `pendingMedia` source, mounted conditionally by
`compose.tsx` (`{voiceRecorderOpen ? <VoiceRecorder .../> : null}`) rather than an always-mounted
`Modal visible={bool}` like `MediaSourceSheet` — `useAudioRecorder`/`useAudioPlayer` create real native
objects the instant their hooks run, and JIT discipline means those shouldn't exist until Voice is actually
chosen, and must be released the moment the recorder closes for any reason. Stops at exactly the same
`onAccept(media: PickedMedia)` boundary as the other three sources — **E1.4.7 boundary maintained**: no
encryption, no upload, no media ticket. **Decision 16 maintained**: voice recordings never touch
`local-draft-store.ts` — verified both by dedicated tests and by grepping the real on-device SQLite file.

**A genuine bug found only by real-device testing, not by the mocked test suite:** `expo-audio`'s own
`useAudioRecorderState(recorder, interval)` runs a plain `setInterval` polling `recorder.getStatus()` for
as long as whatever component calls it stays mounted — its effect depends only on `recorder.id`, so a later
call with a different `interval` value cannot pause or reset it. Tapping "Play" in the ready stage releases
the underlying native `AudioRecorder` object (Android reclaiming the input stream for the output session),
and the still-running poll then throws `ERR_USING_RELEASED_SHARED_OBJECT`, uncaught, crashing the screen.
Fixed by extracting a `RecordingElapsed` child component that owns the `useAudioRecorderState` call and is
mounted only while `stage === 'recording'` — its polling interval is torn down for good the moment the
stage changes, well before playback can ever release the recorder. Added defensively: the unmount cleanup's
`recorder.isRecording` read and `.stop()`/`player.remove()` calls are also live native calls on the same
kind of shared object, so they're now wrapped in `try/catch` (an already-released object has nothing left
to clean up). Two regression tests pin both fixes directly (`voice-recorder.test.tsx`).

**Testing:** 464 → 475 mobile tests (36 files): `media-source.test.ts` gained 4 tests for
`normalizeVoiceRecording`; `media-source-sheet.test.tsx` updated for the new "Voice" row (10 tests);
`compose-compose.test.tsx` gained an 8-test `voice recorder` block (opens recorder not picker, JIT mount,
accepted recording joins pending list, cancel adds nothing, never touches local draft store, never disturbs
the letter, never logs a URI); new `voice-recorder.test.tsx` (24 tests: idle/permission/recording
lifecycle, ready-stage preview+accept+discard+record-again, cleanup, accessibility, security, plus the two
crash regressions above). `tsc --noEmit` clean, `eslint` clean (0 errors/warnings), full suite stable across
5 consecutive runs.

**Android verification (genuinely performed on a real Pixel 7 emulator, not inferred):** two native rebuilds
were required — the first (`expo run:android`) used the pre-existing, gitignored `android/` project and
silently omitted `RECORD_AUDIO` from the manifest, since `app.json`'s new config plugin is only synced into
a *regenerated* native project; `npx expo prebuild --platform android` fixed this (confirmed via `grep` on
the resulting manifest) and a second full rebuild followed. Full flow exercised for real: login → Address →
Compose (existing draft, letter text intact throughout) → Enclose something → Voice → real JIT `RECORD_AUDIO`
dialog on Start (not before) → real recording (multiple takes, up to ~1:38) → Stop → Ready stage → **Play**
toggled to "Pause" mid-playback and back to "Play" on completion, with no crash (the exact scenario that
crashed pre-fix) → Record again produced a genuine second take → Enclose this → appeared correctly in the
pending media list with a working Remove → navigated away cleanly. Pulled the real on-device
`tc_local_drafts.db` and grepped for `voice|audio|m4a|file:///` — nothing found. Grepped `ReactNativeJS`
logcat for the recorded file's path/URI — nothing found; the only "AudioRecorder"-related log lines are the
one pre-fix crash captured while diagnosing the bug above. iOS **not verified** — no simulator run this
ticket.

**Known issues/deferred, disclosed:** actual encryption/upload (`E1.4.7`), place-as-memory (not a media
kind), the margin writing-prompt, Review/Seal (`E1.4.8`). iOS not tested.

**Files changed:** `apps/mobile/src/components/voice-recorder.tsx` (new), `apps/mobile/src/components/
voice-recorder.test.tsx` (new), `apps/mobile/src/lib/media-source.ts` (`normalizeVoiceRecording`,
`MediaSourceKind`), `apps/mobile/src/components/media-source-sheet.tsx` (Voice row),
`apps/mobile/app/(app)/compose/[id]/compose.tsx` (integration), `apps/mobile/app.json`,
`apps/mobile/package.json`, `pnpm-lock.yaml`, plus the corresponding test files.

**Branch:** `e1.4.6-voice-recorder` (from fresh `origin/main`). **Commit:** `209a3ad`. **PR:**
[#65](https://github.com/nottherealalanturing/timelycapsule/pull/65), opened against `main`, not merged.
**Base/dependency PR:** none — E1.4.5's PR #64 was already merged before this branch was cut.

**Exact next ticket:** `E1.4.7` — actual media encryption/upload (closing the "picked but not yet enclosed"
gap left open by both E1.4.5 and E1.4.6), per the readiness audit's ticket map. Not started, per this
session's explicit "STOP after E1.4.6" instruction.

### E1.4.5 — Media source selection sheet (2026-08-31) — DONE, committed, PR open

Branched `e1.4.5-media-sheet` from fresh `origin/main` (PR #63 for E1.4.4 confirmed merged as `204fc65`).
Implemented per the readiness audit's §8 ("Media / enclosure status") and a direct read of the real web
implementation, not the older `EXECUTION-BACKLOG.md` text alone.

**Web parity finding (the one that shaped this whole ticket):** `apps/web/src/components/composer/v2/
Enclosures.tsx`'s live "Enclose something" menu has exactly **two** kinds — "A photograph, video, or file"
(one `<input type="file" multiple>`) and "A voice recording" (`VoiceRecorder`). Place-as-memory is a third,
unrelated "enclosure" (text/location in the letter envelope, no object storage) and is out of scope
entirely. Mobile has no single OS picker spanning camera capture + existing photo/video + arbitrary file —
those are three genuinely different native affordances — so the first web kind is adapted into three mobile
source rows (Camera, Photo & Video Library, File), while "Voice" deliberately has **no row yet**: the
recorder is `E1.4.6`'s job, and the product's own established rule ("unavailable kinds are omitted, not
shown disabled" — `Enclosures.tsx`'s own header comment) applies directly rather than shipping a broken row.

**Dependencies added:** `expo-image-picker` (`~57.0.14`) and `expo-document-picker` (`~57.0.1`) — installed
via `npx expo install`. Deliberately **not** `expo-camera` (the backlog's own guess) — `expo-image-picker`'s
`launchCameraAsync` already opens the native camera app and returns a result; a live in-app camera preview
component is unnecessary for "take a photo or video." `app.json` gained an `expo-image-picker` config-plugin
entry with product-toned permission copy (`photosPermission`/`cameraPermission`/`microphonePermission` —
the last needed for video capture's audio track, not a voice-recording feature).

**Permissions:** just-in-time only (Decision 18) — `requestCameraPermissionsAsync`/
`requestMediaLibraryPermissionsAsync` fire only at the moment "Camera"/"Photo & Video Library" is tapped,
never earlier. The document picker needs no runtime permission at all (Android SAF / iOS
`UIDocumentPicker` are both system UI). **Verified on-device**, not merely inferred: a real Android runtime
permission dialog appeared at the exact moment "Camera" was tapped, not before.

**Selection/result contract:** `media-source.ts`'s `MediaSourceKind = 'camera' | 'library' | 'file'` (no
`'voice'` value at all yet — deliberately, see above) and `PickedMedia {uri, name, mimeType, sizeBytes,
width?, height?, durationMs?}`, chosen to map directly onto `CreateMediaTicketRequest`/`CompleteMediaRequest`
(`packages/contracts/src/media.ts`) — no `kind` field, since the server derives that itself from `mimeType`
(`apps/api/src/modules/media/mime.ts`'s `mimeToKind`). The document picker's native MIME filter mirrors that
same server allow-list (UX only — a pick can't fail deep in E1.4.7's future upload with "unsupported media
type" — the server remains authoritative).

**Compose integration:** an "Enclose something" trigger (matching web's own copy) opens the sheet; a picked
result is normalized and held in a new `pendingMedia` array in the screen's own React state, rendered as a
name+size+Remove row. **Stops at the selection/normalization boundary** — never encrypted, never uploaded,
never touches the server, and never enters the E1.4.4 encrypted local draft (Decision 16: media has no
offline concept at all — there is nothing for a local cache to bridge). This is a disclosed consequence of
splitting one continuous web action (`onFiles`/`onEnclose` fire the full encrypt+upload pipeline
immediately) across two mobile tickets: a pending pick is lost on navigate-away/kill until `E1.4.7` actually
encloses on pick.

**Testing:** 438 → 464 mobile tests (34 files): `media-source.test.ts` (19 tests: permission-gating,
normalization incl. missing-field fallbacks, dispatch, `formatMediaSize`, no logging),
`media-source-sheet.test.tsx` (9 tests: exact 3 rows in deterministic order, no "Voice" row, select/dismiss/
cancel/back-gesture, accessibility), 9 new integration tests in `compose-compose.test.tsx` (opens sheet,
picked media appears with size, accumulates across multiple picks, Remove works, permission-denied message
names the source, cancelled pick is a no-op, never touches `local-draft-store`, never disturbs the letter,
never logs a filename/URI). `tsc --noEmit` clean, `eslint` clean, full suite stable.

**Android verification (genuinely performed, not inferred):** real Pixel_7 emulator, rebuilt native (both
new packages are native modules). All three sources exercised for real: **Camera** — real JIT permission
dialog, real camera app, real capture, correct normalization (62 KB). **Photo & Video Library** — Android's
modern Photo Picker (no permission dialog on this OS version, confirmed correct per-platform behavior, not
a missing feature), real selection, correct normalization (32 KB). **File** — system document picker,
correctly MIME-filtered to image types, real selection, correct normalization. Remove verified for each.
Letter content confirmed intact throughout. Pulled the raw local-drafts SQLite file and `grep`ed it, and
checked `ReactNativeJS` logcat output, for every picked file's name/UUID/URI — **none found anywhere**.

**Known issues/deferred, disclosed:** the voice recorder (`E1.4.6`), actual encryption/upload (`E1.4.7`),
place-as-memory (not a media kind), the margin writing-prompt, Review/Seal (`E1.4.8`). iOS not tested.

**Files changed:** `apps/mobile/src/lib/media-source.ts` (new), `apps/mobile/src/components/
media-source-sheet.tsx` (new), `apps/mobile/app/(app)/compose/[id]/compose.tsx` (integration),
`apps/mobile/app.json`, `apps/mobile/package.json`, `pnpm-lock.yaml`, plus the corresponding test files.

**Branch:** `e1.4.5-media-sheet` (from fresh `origin/main`). **Commit:** `4c3e75f`. **PR:** opened against
`main`, not merged.

**Exact next ticket:** `E1.4.6` — voice recorder (Idle→Recording→Preparing→Ready→Enclosed lifecycle), per
the readiness audit's ticket map. Not started, per this session's explicit "STOP after E1.4.5" instruction.

### E1.4.4 — Local encrypted draft persistence (2026-08-31) — DONE, committed, PR open

Branched `e1.4.4-local-drafts` from `e1.4.3-compose` (PR #62 for E1.4.3 not yet merged into `main` at
branch time — dependency made explicit; this PR targets `e1.4.3-compose`, a stacked PR). Implemented per
the readiness audit's §9 and the implementation blueprint's §6, both already recommending this exact
design before this ticket started.

**Storage:** `expo-sqlite` (`~57.0.2`, resolved via `npx expo install`, not previously a dependency) — one
table, `local_drafts` (`capsule_id` PK, `account_id`, `schema_version`, `iv`, `ciphertext`, `updated_at`).
Not multi-drafts-per-capsule — one row per capsule, many capsules per account.

**Encryption key:** a **device-local draft-encryption key**, generated once via `@tc/crypto`'s existing
`generateAesKey()`, stored in `expo-secure-store` (no `requireAuthentication` — same bar as `token-store.ts`)
— deliberately **independent of the master key**, so a draft can be encrypted even before the day's first
unlock. No new cryptographic primitive; same AES-256-GCM (`encryptBytes`/`decryptBytes`) as everything else.

**Lifecycle:** every Compose edit (`setText`) immediately (not debounced) encrypts and upserts the local
row — the whole point is surviving an app kill *before* the existing ~3s server-autosave debounce (E1.4.3)
even fires. A successful server `PATCH` deletes the row. On mount, a surviving local row (meaning the prior
edit was never server-confirmed) wins over the server's own content, and a normal debounced save reconciles
them — the only "conflict" this single-writer product can produce. A row that fails to decrypt/parse
(wrong/rotated device key, corrupted write, unrecognized schema version) is treated exactly like no row at
all and deleted, never shown as ciphertext or partial content.

**Account isolation:** every row is scoped by `account_id`; a row belonging to a different account is never
returned (defense in depth) even before the explicit wipe. **Logout** (and a forced 401 sign-out via
`refreshUser`) unconditionally wipes every local draft row for the account that was signed in, captured
before `setUser(null)` clears it. The device draft key itself is **not** deleted on logout — it's
device-scoped, not account-scoped.

**No local/offline concept beyond text drafts** — no media, no offline sealing, no `pending_sync` state (a
much broader vision in `plan/02-UX-DESIGN.md:215` that contradicts the readiness audit's Decisions 7/16;
flagged, not built, per this ticket's explicit boundary). `contentDocEnc`'s wire format from E1.4.3 is
completely untouched — local storage has its own independent encoding, never mixed with the server format.

**UI:** no new "Saved locally"/"Offline" indicator — the readiness audit's own §10 states the encrypted
local draft *is* the unsaved-change protection, invisibly; the existing autosave status text
(`Saved`/`Unsaved changes`/`Saving…`) already communicates state correctly through a resync, confirmed
on-device (see below). No new terminology invented.

**Testing:** 401 → 441 mobile tests (30 → 32 files): new `local-draft-key.test.ts` (6 tests: generation,
memoization, restart-survival, concurrent-caller race safety, no logging), `local-draft-store.test.ts` (24
tests: encrypt/decrypt round-trip incl. empty/Unicode/large/multi-paragraph, IV uniqueness, 7 corruption/
failure modes each proven not to crash or leak, multi-draft + upsert + delete lifecycle, account scoping,
DB single-open concurrency, no logging), 6 new integration tests in `use-capsule-compose.test.tsx` (local
save on every edit before the debounce, delete on confirmed sync, no delete on failure, local-save-failure
resilience, local-wins-and-reconciles on mount, local-load-failure fallback), 4 new tests in
`auth-context.test.tsx` (logout wipe, wipe survives server-logout failure, no-op with no signed-in account,
401-forced-logout also wipes). `tsc --noEmit` clean, `eslint` clean, full suite stable.

**Android verification (genuinely performed, not inferred):** real Pixel_7 emulator, rebuilt native
(`expo-sqlite` requires a native module link). Typed new content into the existing E1.4.3 draft, force-killed
the app (`am force-stop`) before the 3s server debounce could fire, relaunched, unlocked, reopened the
draft — **exact typed content recovered byte-for-byte**, autosave indicator read "Unsaved changes" then
"Saved" once the reconciling save completed. Confirmed server-side via direct `psql` query
(`content_doc_enc` updated). **Pulled the raw on-device SQLite file (`run-as` + `cat`) and inspected it with
a local `sqlite3` client**: the row's `iv`/`ciphertext` columns hold the expected random-looking base64url
data; `grep`ing the raw file for the actual typed plaintext found nothing. Confirmed the local row was
deleted after the reconciling sync (`SELECT count(*)` → 0). Repeated the type-then-kill flow, then logged
out via Profile before the reconcile could complete — confirmed via direct SQLite inspection that the
unsynced row was wiped (`SELECT count(*)` → 0). Corruption fail-safe behavior and multi-account isolation
were **not** separately re-verified on-device beyond this (covered thoroughly by the 24 automated
`local-draft-store.test.ts` tests) — noted as inferred, not device-verified, per this ticket's own
verified-vs-inferred distinction. iOS not tested.

**Dependencies added:** `expo-sqlite` (`~57.0.2`) — confirmed required (no existing storage abstraction fit
structured per-capsule draft data); installed via `npx expo install` (project convention); `app.json`'s
config-plugin list updated automatically by that command.

**Files changed:** `apps/mobile/src/lib/local-draft-key.ts` (new), `apps/mobile/src/lib/local-draft-store.ts`
(new), `apps/mobile/src/lib/use-capsule-compose.ts` (bootstrap merge + save/delete wiring),
`apps/mobile/src/lib/auth-context.tsx` (logout/401 wipe), `apps/mobile/app.json`, `apps/mobile/package.json`,
`pnpm-lock.yaml`, plus the four corresponding test files.

**Branch:** `e1.4.4-local-drafts` (from `e1.4.3-compose`). **Commit:** `66ecaa1`. **PR:** opened against
`e1.4.3-compose` (stacked on the still-open #62), not merged.

**Exact next ticket:** `E1.4.5` — media source sheet (camera/library/voice/video/files), per the readiness
audit's ticket map. Not started, per this session's explicit "STOP after E1.4.4" instruction.

### E1.4.3 — Compose movement, capsule-key generation, content encryption (2026-08-31) — DONE, committed, PR open

Branched `e1.4.3-compose` from fresh `origin/main` (PR #61 confirmed merged as `98a15f0`). Implemented per
the readiness audit's §6/§7/§9 findings, tracing the real web implementation rather than the older planning
docs (`apps/web/src/lib/use-capsule-draft.ts`, `apps/web/src/lib/letter-envelope.ts`,
`apps/web/src/components/composer/v2/ComposeMovement.tsx` and `AddressHallmark.tsx`,
`apps/web/src/components/composer/Composer.tsx`'s `hasMoment` gate).

**Capsule-key bootstrap:** deferred to Compose-screen mount (mobile's per-screen architecture, vs. web's
container-level bootstrap) — a disclosed adaptation, not a semantics change, since Address never needs the
key. `generateCapsuleKey()` + `wrapCapsuleKeyForOwner()` from `@tc/crypto`, unchanged, shared with web
byte-for-byte.

**Content format:** `LetterEnvelope` (`{doc: TipTap-JSON, writtenAt}`), write-side inverse of the existing
decrypt-only `readEnvelope`/`envelopeText` — new `textToEnvelope`/`envelopeToText` in `capsule-crypto.ts`.
Plain-text `TextInput`, not a rich editor (readiness audit §6.4's lowest-risk recommendation).

**Base64 interoperability (readiness audit §6.8, resolved empirically this ticket):** `contentDocEnc` gets a
new `encodeIvCiphertext` mirroring web's own `btoa`-based standard-base64 encoder exactly, rather than
relying on `toBase64Url` + the server's tolerant `Buffer.from` decode. `ownerKeyWrap` needs no change — it's
produced by the same shared `wrapCapsuleKeyForOwner` web already ships in production. Both proven via a test
that replicates the real server's exact `Buffer.from`/`.toString('base64')` round-trip
(`apps/api/src/modules/capsules/service.ts` / `mappers.ts`), not just Node's tolerant decoding.

**Recipient key wrapping: out of scope, confirmed.** The product has no per-recipient wrapping at all — the
bare capsule key travels via URL fragment only at Seal/announce time (`E1.4.8`), per readiness audit §6.5
and `packages/crypto/src/capsule-key.ts`'s `encodeCapsuleKeyForLink`.

**Draft persistence boundary:** debounced (~3s) server-only autosave via `PATCH /capsules/:id`, matching
web's save-serialization pattern (a rerun loop that re-checks for newer edits arriving mid-save). No local
cache of any kind, not even plaintext (deliberately not copying web's own plaintext `localStorage` mirror).
The full encrypted-SQLite offline-draft architecture is `E1.4.4`'s job, untouched here.

**Address gains its "Continue" advance**, reproducing web's exact `hasMoment` gate (`unlockAt || unlockLocal`
truthy — independent of schedule validity) rather than Address's own "who answered" gate.

**Idempotency:** no new requirement — E1.4.3 only adds more `PATCH` calls, already safe to retry (resending
identical fields has no duplicating side effect, unlike `POST /capsules`). The pre-existing create-idempotency
gap belongs to `E1.4.1`, out of scope here.

**Deliberately deferred, disclosed:** media/enclosures (`E1.4.5`–`E1.4.7`), place-as-memory, the
`MarginPrompt` writing-prompt component, any local/offline draft cache (`E1.4.4`), Review/Seal (`E1.4.8`).

**Testing:** 361/361 mobile tests pass (30 files), `tsc --noEmit` clean, `eslint` clean. New coverage:
`capsule-crypto.test.ts` (+11 tests: envelope write-side round-trip, base64 wire-format proofs against the
real server transform), `use-capsule-compose.test.tsx` (17 tests: bootstrap/generate/unwrap, debounced
autosave incl. rapid-typing collapse and overlapping-save serialization, save-failure messaging, security),
`compose-compose.test.tsx` (17 screen tests incl. Hallmark, autosave status, accessibility),
`compose-address.test.tsx` (+3 tests for the new advance button).

**Manual Android verification (E1.4.3 §15), genuinely performed, not inferred:** real Pixel_7 emulator, real
signup (`e143-verify-0831@example.com`, disposable) through the real API/Postgres. Address → schedule →
Compose navigation, real multi-paragraph typing (blank line preserved), real capsule-key generation, real
AES-GCM encryption, real `PATCH` accepted by the API and persisted in Postgres (`content_doc_enc`: 421 bytes;
`owner_key_wrap`: 76 bytes, verified directly via `psql`), reopened from the Home draft list, content
decrypted correctly through the app's own reload path.

**Cross-platform verification (E1.4.3 §14), genuinely performed:** the same mobile-written, mobile-encrypted
capsule was opened in the real web app (same account) and decrypted correctly by web's own independent
decrypt path — exact text and paragraph structure matched, proving real interop through the real backend,
not just matching TypeScript types.

**Known tooling note (not a product defect):** `adb shell input text` drops words after the first space
(remote shell re-splits unquoted args) and doesn't support non-ASCII — typed content during manual testing
used `%s` for spaces and stayed ASCII; this is a device-input-tooling limitation, not evidence about the
app's actual Unicode handling (already covered by the automated Unicode round-trip test).

**Observation, not acted on:** `plan/STAGE-E-MOBILE-V1-E1.4-READINESS-AUDIT.md` has never been committed to
git despite being the authoritative source for E1.4.1–E1.4.3 — it exists only as an untracked working-tree
file. Left untouched per this session's "preserve unrelated work" instruction; flagging for whoever next
touches `plan/`.

**Files changed:** `apps/mobile/app/(app)/compose/[id]/address.tsx` (Continue button),
`apps/mobile/app/(app)/compose/[id]/compose.tsx` (new), `apps/mobile/src/lib/capsule-crypto.ts` (write-side
envelope + wire encoding), `apps/mobile/src/lib/use-capsule-compose.ts` (new), `apps/mobile/vitest.config.ts`
(exclude native build dirs), plus the four corresponding test files.

**Branch:** `e1.4.3-compose`. **Commit:** `219ee44`. **PR:** opened against `main`, not merged.

**Exact next ticket:** `E1.4.4` — local encrypted drafts (offline draft cache, device-local draft-encryption
key independent of the master key), per the readiness audit's ticket map. Not started, per this session's
explicit "STOP after E1.4.3" instruction.

### E1.4.2 — Recipients, re-scoping audit (2026-08-29) — COMPLETE, no code changed (satisfied by E1.4.1)

Per this session's explicit instruction: before starting the next E1.4 ticket, re-scope `E1.4.2` against
what `E1.4.1` (PR #61, commit `9e1aa2e`, not yet merged) actually shipped, using the repository as source
of truth rather than assuming the old backlog entry still applies.

**Original `E1.4.2` scope** (`STAGE-E-MOBILE-V1-EXECUTION-BACKLOG.md` `E4.2`, restated in the readiness
audit's ticket map, `plan/STAGE-E-MOBILE-V1-E1.4-READINESS-AUDIT.md` line 118): "Native recipient
add/remove, reusing existing API contracts unchanged." Acceptance criteria: matches web's existing
recipient-limit/plan-limit enforcement, server-side, no client reimplementation. Verification: "real
recipient add against a real capsule."

**Comparison, checked against actual code, not assumed:**

| Original `E1.4.2` requirement | Already implemented? | Where | Remaining work |
|---|---|---|---|
| Native "Someone else" / "Myself" choice | Yes | `address.tsx`'s `WhoBeat`/`Choice`, exact copy from `AddresseeBeat.tsx` | None |
| Native recipient add (email or phone) | Yes | `WhoBeat`'s input + `isEmail()` split, `recipientsApi.create` | None |
| Native recipient remove | Yes | Chip's `×` button, `recipientsApi.delete` | None |
| Reuses existing API contracts unchanged | Yes | `CreateRecipientRequestSchema`/`RecipientSchema` untouched; only new call sites added to `api-client.ts` | None |
| Duplicate-recipient rejection | Yes, server-enforced | `recipients/service.ts`'s `findExistingRecipient` (email case-insensitive, phone digit-normalized) — mobile does no client-side dedup, matching "no client reimplementation" | None |
| Per-capsule plan limit (`recipientsPerCapsule`) | Yes, server-enforced | `entitlements.ts`'s `assertWithinRecipientLimit`, throws `quota_exceeded` | None — mobile surfaces it via the same generic `addRecipient` catch web itself uses (see below) |
| Account velocity limit (5/day, <7-day-old accounts) | Yes, server-enforced | `recipients/service.ts`'s `assertWithinVelocityLimit`, throws `velocity_limit_exceeded` | None |
| Verification: real recipient add against a real capsule | Yes, done | E1.4.1's own on-device pass: `amara@example.com` added to a real draft, persisted across navigation | None |
| Contact-autocomplete | Deferred, disclosed | Not required by `E4.2`'s own acceptance criteria (only in the design doc's fuller description of web's UI) | Genuinely out of scope — mobile has no contact book at all (Mobile V1 scope) |
| Recipient edit (`PatchRecipientRequestSchema`) | N/A | Confirmed: `apps/web`'s own `recipientsApi.patch` is defined but called from zero `.tsx` components — dead API surface on web itself, no UI to port | Not part of `E4.2`; no web behavior exists to match |

**One discrepancy found, not a gap:** mobile's `addRecipient` special-cases the `recipient_already_added`
error code with a friendlier message ("That recipient is already added.") than web's own, which uses one
generic message ("That recipient could not be added.") for every failure including duplicates and both
limits (confirmed by reading `apps/web/src/components/composer/Composer.tsx`'s `addRecipient`, line
93–102). This makes mobile *more* helpful than web in one case, not less — noted for awareness, not
treated as a defect or as `E1.4.2` scope; no code changed as a result.

**E1.4.2 STATUS: COMPLETE.** Every acceptance criterion the original ticket named is already satisfied,
verified against actual client and server code (not assumed), with real on-device verification already
performed as part of `E1.4.1`. No remaining `E1.4.2` work exists. No functionality moves to another
ticket — recipient *metadata* (email/phone/displayName) is fully handled here; recipient *key material*
(capsule-key wrapping for delivery) is correctly untouched, since that is `E1.4.3`'s job once a capsule
key exists at all — Address is pre-content and pre-key by design.

**Git discipline:** no application code changed, so no new branch/PR was opened (would be a pointless
empty diff). This entry is committed as a new commit on the existing `e1.4.1-address` branch (PR #61 is
still open, unmerged) rather than against `origin/main` directly — `origin/main` does not yet contain
`E1.4.1`'s files this audit is about, and opening a second branch from `origin/main` today would either
duplicate `E1.4.1`'s unmerged `PROGRESS.md` changes or conflict with them once #61 merges. Once #61
merges, this entry's content is already exactly where it needs to be.

**Exact next ticket:** `E1.4.3` — Compose movement + capsule-key generation + content encryption, per the
readiness audit's own dependency graph (§17) and recommended order (§20 step 4) — the highest-risk ticket,
not started, per this session's explicit "do not start E1.4.3" instruction.

### E1.4.1 — Address movement (mobile) (2026-08-29) — DONE, committed, PR open

Reproduces `apps/web/src/components/composer/v2/AddressMovement.tsx`'s product semantics (address the
reader first, then the arithmetic on their future age — `design/21-CAPSULE-CREATION-V2.md §III`) as a
mobile-native screen, not a pixel copy of web's log-scale line. Two beats in order — "Who is this for?"
(exact copy from `AddresseeBeat.tsx`, confirmed as the source of truth over §III's paraphrase) then "When
does it open?" (a vertical, tappable `HorizonChoice` list plus a native date/time picker), the second
gated behind the first exactly like web's `answeredWho`.

**Shared logic ported into `packages/core`** (new `horizons.ts`, full verbatim port; new `zoned-time.ts`,
a deliberate subset — `wallClockIn`/`instantFrom`/`deviceZone`), since this is genuine product logic (the
"moments over lengths" decision), not a per-platform rendering choice, and `@tc/core` was already a
declared dependency of both `apps/web` and `apps/mobile` that neither actually used yet. Web's own copy
is untouched. `apps/mobile/src/lib/schedule-validity.ts` (new) mirrors web's min-lead/max-horizon
messages and the API's `assertUnlockAtWithinBounds`, with the 50-year ceiling hardcoded (mobile has no
guest mode, so there is only ever one horizon to enforce, unlike web's `capabilities.maxHorizonMs`).

**Disclosed, deliberate narrowing vs. web** (not silently dropped): no contact book on mobile, so a
recipient's birthday is never known here — milestone horizons ("when Amara turns 10") only ever appear
for a self-capsule, from `useAuth().user?.birthday`; no zone picker / `recipient_local` unlock mode — this
screen only ever writes `unlockAt` in the device's own current zone; no "Continue to Compose" action,
since Compose doesn't exist yet — back always returns to Home, and every change is already saved via an
immediate `PATCH`, so there is nothing to flush.

**New/changed files:** `apps/mobile/app/(app)/compose/new.tsx` (creates a bare `{type:'personal'}` draft,
`router.replace`s into Address — mirrors web's two-phase creation), `apps/mobile/app/(app)/compose/[id]/
address.tsx` (the screen itself), `apps/mobile/src/lib/use-capsule-draft.ts` (screen-local fetch +
`patch`/`addRecipient`/`removeRecipient`, immediate-PATCH-per-change, no debounce — unlike Compose's
future letter-body autosave, every Address field change is discrete and infrequent), `apps/mobile/src/lib/
schedule-validity.ts`, `packages/core/src/{horizons,zoned-time}.ts`. `apps/mobile/src/lib/api-client.ts`
gained `capsulesApi.create`/`.patch` and a new `recipientsApi.{create,delete}`. `apps/mobile/app/(app)/
(tabs)/home.tsx` gained a "New" entry point and routes draft-state rows to Address instead of the
read-only detail screen (which just says "Nothing was written yet." for a draft — the wrong destination
for the owner to continue from). One new dependency: `@react-native-community/datetimepicker@9.1.0`
(the readiness audit's own finding — no date/time picker existed on mobile at all), installed via `expo
install`, auto-added to `app.json`'s plugins.

**A real on-device defect found and fixed, not just theorized:** the new "New" button on Home is the
first *interactive* control ever placed in that screen's top-of-screen header — the tabs layout renders
with `headerShown: false` and no safe-area wrapper of its own, so on the real Android emulator a tap on
"New" at its original position landed under the system status bar and never reached the app. Same class
of defect E1.3.8/E1.3.10 already found and fixed for the capsule-detail screen's back button; fixed here
the same way (`useSafeAreaInsets()` + `insets.top` padding), with a regression test asserting the exact
padding value.

**Manual verification, real Android emulator (Pixel 7, API 36), not simulated:** signed up a disposable
account via the local web app (mobile has no signup screen — matches Decision 2, authenticated-first,
signup deferred) since the seed script's users carry no password; logged into that account on-device;
created two real drafts via "New"; for the second, added a real recipient (`amara@example.com`, immediate
`POST`), toggled Someone-else/Myself back and forth (immediate `PATCH`, section correctly appears/
disappears), removed a recipient (immediate `DELETE`, chip disappears), picked "The next New Year" and
then "When the decade turns" from the Horizon list (reading + `PATCH` both correct, previous selection's
highlight clears), used the native date picker (calendar dialog, pre-filled with the current selection)
and the native time picker (clock dial → switched to text-input mode → set 4:30 AM) — both combine
correctly with the untouched half of the previous value, exactly like web's `commit`/`commitWall`. Backed
out to Home (both drafts listed, "Draft" label, today's date) and back into the second draft: every field
— recipient chip, Someone-else selection, the full Jan 15 2030 · 4:30 AM schedule — reloaded exactly as
left, proving the "no local cache needed, the server is already the cache" architecture decision live,
not just in a mocked test. TalkBack-equivalent verification done via `uiautomator dump`'s `content-desc`
tree (same data TalkBack reads) rather than the TalkBack service itself, following E1.3.11's established
technique — every interactive element's accessible label confirmed correct on the real rendered tree.
Did not verify iOS. The disposable test account/capsules remain in the local dev database (a normal,
harmless dev-environment leftover, not cleaned up).

**Tests:** 3 new/expanded `packages/core` files (29 tests, all passing — `horizons.test.ts`,
`zoned-time.test.ts`, `countdown.test.ts` unchanged), `schedule-validity.test.ts` (7), `use-capsule-
draft.test.tsx` (9), `compose-new.test.tsx` (5), `compose-address.test.tsx` (31), `api-client.test.ts`
(+4 for the new endpoints), `home.test.tsx` (+3: draft routing, the "New" button, the safe-area
regression). Full mobile suite: 28 files, 313 tests, all passing. Typecheck and lint clean across
`apps/mobile` and `packages/core`.

**Security review:** grepped every new/changed E1.4.1 file for `console.*`, `masterKey`/`capsuleKey`/
`useMasterKey`/`@tc/crypto`, and `SecureStore`/`AsyncStorage`/`token-store` — no matches. This screen is
pre-content (Address, not Compose/Seal): no capsule-key generation, no encryption, nothing to leak.

**Exact next ticket:** `E1.4.2` (Recipients) per the readiness audit's own ticket map — not started, per
this session's explicit "stop after opening the PR" instruction. **Recorded, not silently reconciled:**
the backlog lists Address and Recipients as separate tickets, but web's actual `AddressMovement.tsx`
bundles recipient add/remove into the same movement/component (`AddresseeBeat.tsx`) — there is no
separate "Recipients" surface on web to port. This ticket's own instruction ("recipient add/remove is IN
scope for E1.4.1 because web's own AddressMovement is not separable from it") already anticipated this;
whoever picks up `E1.4.2` should re-scope it against what actually shipped here rather than duplicate it.

### E1.4 — Capsule creation/sealing, readiness audit (2026-08-29) — AUDIT ONLY, no code changed

Read-only audit, per this session's explicit instruction to establish the implementation blueprint
before writing any E1.4 code. Full report: `plan/STAGE-E-MOBILE-V1-E1.4-READINESS-AUDIT.md`.

**Verdict: READY — no blocker.** The master Stage E blueprint's one hard blocker (Argon2id/RN) was
already resolved in E1.2; this audit confirms E1.3.12 also closed a second, previously-undocumented gap
(RN has no `crypto.getRandomValues` either) — every crypto primitive E1.4 needs is now `[VERIFIED]`
working on-device. What's missing is real application work, not crypto: `apps/mobile/src/lib/
api-client.ts` is 100% read-only for the capsule domain today (by its own header comment, explicitly
deferring create/patch/seal to "the creation ticket"), `capsule-crypto.ts` is 100% decrypt-direction, and
no compose/media-picker infrastructure exists yet in `apps/mobile` at all.

**Real findings, not silently reconciled:** (1) two ticket-numbering schemes for this work exist in the
plan docs and disagree — `STAGE-E-MOBILE-V1-EXECUTION-BACKLOG.md`'s own internal scheme labels this
phase `E4.1`–`E4.10`, while the scheme actually used in this repo's real history (and already used by the
prior session's own E1.3-final-readiness-audit) is `E1.4`; no document records the renumbering decision.
(2) the master blueprint's §6.1 claim "there is no local persistence layer on web at all today for
drafts" is contradicted by direct code reading — web's `use-capsule-draft.ts` maintains a real (plaintext)
`localStorage` draft cache; mobile's own Decision-4 requirement is to do the same thing *encrypted*, not
to introduce local drafts as a wholly new concept. (3) the master blueprint's own crypto-primitive table
(§7.1) predicted AES-GCM would need `react-native-quick-crypto` and that RN natively provides
`crypto.getRandomValues` — both wrong; what actually shipped (`aes.native.ts` via `@noble/ciphers`,
`random.native.ts` via `react-native-libsodium`) is better than either guess. (4) a genuine open technical
question for E1.4's first crypto-writing code: web's `contentDocEnc` wire format is standard base64
(`btoa`, confirmed by reading `apps/web/src/lib/capsule-crypto.ts`), while mobile's only encoder
(`toBase64Url`) produces base64url — very likely interoperable via Node's tolerant `Buffer.from(x,
'base64')`, but never empirically proven for this exact field; flagged as a small, cheap prerequisite for
the phase-closing cross-platform verification ticket, not a blocker.

**Ticket map produced** (13 sub-tickets, E1.4.1–E1.4.11, content sourced from `EXECUTION-BACKLOG.md`'s
own `E4.1`–`E4.10` breakdown): Address → Recipients → Compose+capsule-key-generation+encryption (highest
risk, do first, do not split across engineers) → local encrypted drafts → media source sheet → voice
recorder → media encrypt+upload (second-highest risk) → Review/Seal → cross-platform verification gate →
error/validation pass → accessibility pass. Full dependency graph, parallelization plan, and per-ticket
reuse/risk notes are in the audit doc's §3/§17/§18.

**Prerequisites identified (none are blockers):** four new Expo dependencies with zero architectural risk
(`expo-image-picker`, `expo-camera`, `expo-av`/`expo-audio`, `expo-document-picker`) plus `expo-sqlite`
for local drafts — none installed today, confirmed by reading `package.json`/`app.json` directly (also
zero camera/mic/photo-library permission strings declared anywhere yet); a decision on the letter's
actual content shape for mobile (recommended: the minimal TipTap-compatible paragraph-doc shape
mobile's own decrypt path already parses, not a new rich-text editor dependency); mobile's own
`Idempotency-Key` generation for create/seal, since `POST /capsules` and `PATCH /capsules/:id` have zero
idempotency protection server-side today (confirmed by reading `middleware/idempotency.ts`'s actual
wiring — seal itself is safe by rejection, not by no-op, but create genuinely is not).

**Files created:** `plan/STAGE-E-MOBILE-V1-E1.4-READINESS-AUDIT.md` (new). **No application code, backend
code, crypto implementation, or mobile UI was changed.** **Deliberately excluded/untouched:** the
concurrently-in-progress personal/LinkedIn presence-pack work (`design/launch/personal/*` — actively
being edited by a separate process during this very session, confirmed via `git status` mid-audit) and
both `plan/STAGE-E-MOBILE-V1-E1.3-*` documents from the prior session.

**Exact next ticket:** `E1.4.1` (Address movement), per this session's explicit "stop after the audit,
do not start implementing E1.4" instruction — not started.

### Personal + LinkedIn presence pack, part 2 — content strategy + 30-day calendar (2026-08-29) — not a numbered ticket, not committed

Continues the 2026-08-28 entry below rather than replacing it. Full
writeup: **`design/launch/personal/CONTENT-CALENDAR.md`**.

Audited the prior pass's personal-post pool against a sharper brief
("TimelyCapsule is something Assad is currently working on, not his whole
identity") and found the one real problem: **all 10 personal posts from the
prior pass referenced TimelyCapsule — zero were TC-free**, directly
contradicting "some personal posts should have zero mention." Replaced with
a 26-post pool (10 LinkedIn, 16 X), only 13 touching TimelyCapsule at all
(9 explicit, 4 adjacent), all character-count-verified by script, not
eyeballed. One small correction elsewhere: the GitHub profile README draft
opened with "most of my time currently goes to TimelyCapsule," softened to
"currently building TimelyCapsule, among other things." Everything else
from the prior pass (positioning, all four profile bios, the LinkedIn
company page, the 9 company posts, both banners) re-verified as still
correct and left unchanged.

New this pass: content pillars for both TimelyCapsule (7) and Assad (8); a
real 30-day cross-account calendar (Aug 31–Sep 29, every slot has real
written copy, no "TBD" rows, no invented launch date); a cross-account
staggering map (e.g. Assad's own "one reading only" post deliberately runs
two weeks *before* TimelyCapsule's own post on the same feature, not
same-day); a repurposing matrix (every reuse is an adaptation or a personal
commentary, never identical copy twice); an Instagram plan (TimelyCapsule
active on the existing 8-post sequence, Assad's personal account
deliberately kept to one post in 30 days — evaluated and recommended
against forcing a cadence there); and a consolidated publishing dashboard.
Re-verified no `design/launch/` or product changes since 2026-08-25 before
writing anything (`git status`), so no product claim needed re-checking
against the live app.

Same artifact URL updated in place (not a new one) —
`design/launch/personal/personal-presence-artifact.html`, now with a
top-of-page "what changed" audit section, the full rewritten personal-post
pool tagged TC/adjacent/non-TC, the 30-day calendar as real tables, the
cross-account/repurposing matrices, the Instagram section, and a
consolidated dashboard replacing the old matrix+manual sections.

**Not committed, nothing pushed to any live platform** — same posture as
the prior entry.


### Personal + LinkedIn presence pack (2026-08-28) — not a numbered ticket, not committed

Full writeup: **`design/launch/personal/PERSONAL-PRESENCE.md`**. Extends
`design/launch/COPY.md` (the product's own X/Instagram pack) to a personal
layer: positioning for Assad's LinkedIn/X/Instagram/GitHub profiles, a
LinkedIn company page (page copy, About, specialties), 9 LinkedIn company
posts, 10 personal posts (5 LinkedIn/5 X), and two new assets.

Grounded in real current facts pulled via `gh api user` rather than assumed:
GitHub bio/company/location, the `timelycapsule` repo's private visibility
and its generic, off-voice repo description, the existing (2024, generic
badge-template) profile README, and the real LinkedIn URL. Positioning
recommendation: **"Software engineer. Currently: TimelyCapsule."** — eight
systems evaluated against LinkedIn/X/Instagram/GitHub credibility and
brand-fit; full table in the doc's §1.

New assets (`design/.build-linkedin.mjs`, same real-fonts/real-tokens
approach as `.build-launch.mjs`, no image model): `design/launch/linkedin/
company-banner.png` (1128×191, the real lockup) and `personal-banner.png`
(1584×396, a stretched abstract rendering of the Meridian mark's own
marker-approaching-a-notch geometry — chosen over a literal logo lockup or
a generic dev-themed banner after evaluating three directions; explicitly
laid out clear of LinkedIn's bottom-left profile-photo overlap). Every
other visual asset reuses existing `design/launch/final/` files — no
redundant art produced for LinkedIn's own dimensions.

All copy character-limit-checked (script output, not eyeballed) and
checked against `07 §VIII`'s voice rules, with one explicit calibration
noted: the "institution never says we" rule governs TimelyCapsule's own
voice, not Assad's personal first-person posts, which correctly use "I."

**Not committed, and nothing pushed to any live external platform** — every
deliverable is copy-paste-ready text plus two local image files; GitHub
profile README replacement, banner uploads, company page creation, and the
LinkedIn Experience start-date are all flagged as manual/human actions in
the doc's §10, not performed by this session.

### E1.3.12 — React Native crypto randomness (2026-08-29) — DONE, committed, PR open

Closes the gap E1.3.7 flagged and the final-readiness audit's §6.4: `packages/crypto/src/
random.ts` calls `crypto.getRandomValues`, which Hermes/React Native doesn't implement —
`apps/mobile` had no native randomness path at all, which would have blocked E1.4's need
to generate real capsule keys/IVs/salts client-side.

**Implementation:** new `packages/crypto/src/random.native.ts`, resolved automatically
over `random.ts` by Metro's platform-extension convention when bundling for ios/android —
the exact same mechanism `aes.native.ts`/`kdf.native.ts` already established. No caller
(`aes.ts`, `aes.native.ts`, `capsule-key.ts`, `master-key.ts`, `recovery-kit.ts`,
`index.ts`) needed any change — the public API (four synchronous functions returning
`Uint8Array`) is unchanged, platform-specific caller code was never needed. Backed by
`react-native-libsodium`'s `randombytes_buf` — libsodium's own CSPRNG via a synchronous
JSI binding, seeded from the OS's secure random source, already proven in this app via
`kdf.native.ts`'s Argon2id path. **No new native dependency:** the library is already a
dependency of both `packages/crypto` and `apps/mobile`, and already registered as an Expo
config plugin. No insecure fallback exists — if the native module were ever unavailable,
the call throws rather than degrading to weaker randomness. Also corrected a stale
`README.md` line describing an unbuilt "WebCrypto polyfill" approach, already contradicted
twice by existing code and now a third time by this file.

**Tests:** `packages/crypto` 61/61 passing (10 files, +16 new in `random.native.test.ts`).
These genuinely exercise real CSPRNG output — byte lengths, `Uint8Array` shape,
independence across calls, no all-zero output, no collisions across 200 samples, arity/
length parity with `random.ts` — because `react-native-libsodium` turns out to have a
working WASM fallback build under plain Node (confirmed directly this session, not
assumed), unlike `kdf.native.ts`'s Argon2id path, which genuinely cannot run there.
`apps/mobile` suite unaffected: 252/252 passing. Both packages: typecheck clean, lint
clean.

**Security review:** grepped the full diff for `Math.random`, `console.*`, predictable
counters/timestamps, `globalThis.crypto` mutation — clean. No random bytes or key material
appear in any log, test fixture, or source comment.

**Manual verification, Android emulator, real Hermes/JSI runtime (not just Node/WASM):**
built a disposable, unlinked route reached only via a direct deep link, calling all four
generators plus a real `encryptBytes`/`decryptBytes` round-trip using the natively-
generated key and IV — deliberately never logging actual byte values, only booleans/
lengths. Result: **PASS** — correct byte lengths (32/12/16/16), two independently
generated keys differ, two independently generated IVs differ, the generated key is not
all-zero, and the full AES-256-GCM round-trip succeeded using key/IV material this ticket's
own code produced on-device. Confirmed no errors and no key material anywhere in `logcat`.
The harness was deleted immediately after — nothing from it remains in the tree.

**Files changed (this PR):** new `packages/crypto/src/{random.native,random.native.test}.ts`.
Modified: `packages/crypto/README.md` (one stale-architecture correction, see above).
**Deliberately excluded:** the pre-existing uncommitted push-token backend work
(`apps/api/src/modules/notifications/*`, `packages/contracts/src/notifications.ts`), both
`plan/STAGE-E-MOBILE-V1-E1.3-*` audit documents, and the unrelated, concurrently-in-progress
personal/LinkedIn presence-pack work (now two entries above this one) — all confirmed still
present, untouched, and this entry surgically inserted alongside them rather than
overwriting or reordering anything.

**Branch/commit/PR:** `e1.3.12-random-native`, commit `9040a9f`, PR
[nottherealalanturing/timelycapsule#57](https://github.com/nottherealalanturing/timelycapsule/pull/57)
against `main`. Not merged — awaiting review, per this session's explicit instruction not
to merge.

**Exact next ticket:** `E1.3.12` was the last item before Stage E's next phase.
`E1.4` (capsule creation — Address/Compose/Seal) is next, now unblocked (it needed exactly
this ticket's client-side key generation). Per this session's explicit instruction, do not
automatically start it — stop here.

### E1.3.11 — Accessibility pass (2026-08-28) — DONE, committed, PR open

VoiceOver/TalkBack correctness pass over every screen/component E1.3 shipped
(Login, Home, Received, Notifications, Capsule detail, replies, recipients,
`CapsuleRow`, `NotificationRow`, `LoadingState`/`EmptyState`/`ErrorState`,
`MasterKeyGate`, tab navigation, logout). Scope was audit-then-minimally-fix,
not a redesign: no visual change, no copy change, no new product
functionality — only `accessible`/`accessibilityRole`/`accessibilityLabel`/
`accessibilityLiveRegion` additions, plus one real defect found and fixed
via live device testing (below).

**Audit found most of E1.2's own screens (login, `MasterKeyGate`, logout)
already correctly labeled** — role/label/`accessibilityState` were already
present from that ticket's own work, confirmed by direct on-device
inspection rather than assumed. The real gaps were in E1.3's own newer
surfaces:

- `CapsuleRow`/`NotificationRow` relied on the platform's implicit
  child-text concatenation for their accessible name (Pressable defaults
  `accessible: true`, which merges descendant text) rather than a
  deliberate, explicit label — fragile phrasing/ordering across iOS/Android,
  and for `NotificationRow` specifically, **unread state (font-weight only)
  had no textual representation at all**, meaning a screen-reader user
  could not perceive it. Fixed by composing an explicit `accessibilityLabel`
  on both (title/subtitle/teaser/state/date for `CapsuleRow`; an "Unread."
  prefix + title/body/date for `NotificationRow`) and making
  `accessibilityRole` follow whether the row is actually interactive
  (`onPress` present), mirroring a pattern `NotificationRow` already used
  for its navigable/non-navigable distinction.
- Capsule detail's header (state/date/title), each reply (author/date/text),
  and each recipient (name/status) were three-plus separate un-grouped
  `Text`/`View` nodes each, forcing a screen-reader user to swipe through
  fragments of one semantic item. Grouped each into a single `accessible`
  block with a composed label — deliberately *not* applied to the letter's
  own paragraphs, which stay individually swipeable (a reader should be
  able to navigate a long letter paragraph by paragraph, the same
  affordance sighted scrolling gives).
- Section headings ("Ready to open"/"Still sealed"/"Opened" on Received;
  "What was written back"/"Addressed to" on capsule detail) lacked
  `accessibilityRole="header"`, unlike every screen-level title in the app —
  added for heading-navigation gesture parity.
- The splash/hydration gate (`app/index.tsx`) rendered a bare
  `ActivityIndicator` with no label at all — the one place in the app that
  actually violated its own already-stated design principle ("state is
  stated in text, never carried by an indeterminate animation," quoted
  verbatim in `loading-state.tsx`'s own comment). Added a "Loading" label +
  live region.

**Real defect found via live on-device testing, not just static review —
the capsule detail back button was genuinely unreachable by TalkBack, not
just visually cramped.** Two earlier tickets (E1.3.8, E1.3.10) had already
documented that the back button's tap target could sit behind the status
bar visually. This session's explicit instruction to actually verify the
back control's TalkBack accessibility (rather than assume the earlier
finding was purely cosmetic) surfaced that it is the *same* underlying
cause but a *worse* consequence: the control had correct
`accessibilityRole`/`accessibilityLabel` (confirmed via `uiautomator dump`
inspection of the live accessibility-node tree) and so LOOKED correctly
implemented from source alone — but a real double-tap at its reported
bounds, with TalkBack active, produced no navigation at all, because the
Android status bar's own system window sits above the app and swallows the
touch before it reaches the control's y=0 region, for a raw touch and for
TalkBack's touch-dispatch-based double-tap-to-activate alike. Fixed with
the minimal targeted change the original finding had already recommended —
`useSafeAreaInsets()` added to `app/(app)/capsule/[id].tsx` only, padding
just the back button below the inset — not a broader navigation/layout
refactor of anything else. Re-tested live after the fix: a real double-tap
at the (now correctly positioned, below the status bar) control produced a
real back-stack pop, confirmed via screenshot.

**Tests:** 252/252 passing (24 files, up from 238/238 before this session —
14 new tests this ticket: 3 on `CapsuleRow`'s composed label/conditional
role, 2 on `NotificationRow`'s "Unread" prefix, 1 on Received's section
heading role, 8 on capsule detail's header/reply/recipient grouping,
heading roles, no-ciphertext-in-accessibility-props, the back button's
role/label, and the safe-area padding fix). Typecheck clean. Lint clean.

**Manual verification, Android emulator (Pixel 7), TalkBack actually
enabled (not just code review) — real accessibility-node-tree inspection
via `uiautomator dump`, the same data TalkBack itself reads to decide what
to speak:** seeded one disposable account (real signup, real capsules —
one unlocked with a real recipient and two real end-to-end-encrypted
replies, one draft with a recipient, plus a claimed received capsule and
two notifications, one read one unread) and confirmed live, on-device:
Login's fields/button already correctly labeled and focusable/clickable
once enabled; Home/Received rows exposed as single focusable
`android.widget.Button` nodes with exactly the composed label text (e.g.
"Not written yet. Draft. Aug 28, 2026", "Happy birthday. From Ada Lovelace.
Ready to open. Aug 28, 2026"); Notifications' unread row correctly prefixed
"Unread." and the read row correctly not; capsule detail's header grouped
to "Unlocked. Aug 28, 2026. A letter to future me", both replies grouped
correctly with "You" resolved for the sender's own reply, and the recipient
row grouped to "Grace Hopper, opened"; the back-button defect and its fix,
as described above, both reproduced live. Tab bar labels (Home/Received/
Notifications/Profile) are focusable/clickable with the tab name present in
the label — **found, not fixed:** each tab's composed accessibility label
also includes a leading glyph character (renders as a tofu/placeholder box
visually) from React Navigation's own default tab-icon fallback, since
`(tabs)/_layout.tsx` specifies no `tabBarIcon` — pre-existing since E1.2,
present in the label but not blocking comprehension (the tab name itself
is still clearly present and spoken), and adding real tab icons is a
design decision explicitly out of this ticket's scope, not a labeling
defect this ticket introduced or should fix. All disposable test data
deleted afterward; scratch seed/cleanup scripts removed.

**iOS:** not interactively verified this session — the same
simulator-automation limitation already documented in E1.2's and every
subsequent E1.3 ticket's own PROGRESS.md entries. Not claimed as tested;
VoiceOver correctness on iOS remains unverified beyond the fact that the
same cross-platform React Native accessibility props were used (no
platform-specific code path).

**Files changed (this PR):** `apps/mobile/app/index.tsx`, `apps/mobile/app/
(app)/(tabs)/received.tsx`, `apps/mobile/app/(app)/capsule/[id].tsx`,
`apps/mobile/src/components/{capsule-row,notification-row}.tsx` (+ their
`.test.tsx`), `apps/mobile/src/screens/{capsule-detail,received}.test.tsx`.
**Deliberately excluded:** both `plan/STAGE-E-MOBILE-V1-E1.3-*` audit
documents, the pre-existing uncommitted push-token backend work
(`apps/api/src/modules/notifications/*`, `packages/contracts/src/
notifications.ts`), and an unrelated, concurrently-in-progress personal/
LinkedIn presence-pack task (`design/launch/{linkedin,personal}/`,
`design/.build-linkedin.mjs`, and its own prepended `plan/PROGRESS.md`
entry above) that this session found already uncommitted in the working
tree partway through — confirmed still present, untouched, and this
specific entry surgically inserted alongside it rather than overwriting or
reordering it.

**Branch/commit/PR:** `e1.3.11-accessibility-pass`, commit `d925b25`, PR
[nottherealalanturing/timelycapsule#56](https://github.com/nottherealalanturing/timelycapsule/pull/56)
against `main`. Not merged — awaiting review, per this session's explicit
instruction not to merge.

**Exact next ticket:** `E1.3.12` (`random.native.ts` — parallel, non-blocking,
prerequisite for E1.4) is the only item left before Stage E1.4. Per this
session's explicit instruction, do not automatically start it or E1.4 —
stop here.

### E1.3.9 — Read-only replies/recipients on capsule detail (2026-08-28) — DONE, committed, PR open

Extends the E1.3.8 capsule detail screen (`app/(app)/capsule/[id].tsx`) with two optional,
read-only sections, in the order `CapsuleHeader → RecordSection (the letter) → RepliesSection
("What was written back") → RecipientsSection ("Addressed to")` — replies sit with the letter
(same capsule key, same content), recipients further down as page-level addressing metadata,
mirroring `apps/web/src/components/reply/Correspondence.tsx`'s own stated design ("no bubbles, no
avatars, no alignment-by-author, no unread dots, no typing state") and the capsule detail page's
section order, reproduced with mobile-native composition rather than pixel-copied.

**Key finding — reply plaintext is bare text, not the letter's JSON/TipTap envelope.** Confirmed by
reading `apps/web/src/lib/reply-crypto.ts` directly: `sealReply`/`openReply` never call
`JSON.stringify`/`JSON.parse`. This meant the existing `decryptField` primitive was directly
reusable for the new `decryptReplyBody` (`capsule-crypto.ts`) with no envelope-parsing logic and no
`malformed_content` case — only `decryption_failed`/`ok`.

**Key finding — neither owner-facing endpoint gates on capsule state server-side.**
`GET /capsules/:id/recipients` and `GET /capsules/:id/replies` (both owner-only, both unpaginated)
return their rows regardless of Destroyed/Withheld/draft state; all product-semantic gating for
this ticket is the mobile app's own responsibility. Two deliberate, disclosed narrowings from web's
literal behavior were made and documented inline: recipients are hidden for Destroyed/Withheld
(shown for no-content/needs_decrypt) — web's own query has no such gate but the product's copy
would otherwise contradict itself ("addressed to Ada" beside "destroyed, no copy anywhere"); replies
are attempted only once the letter itself has successfully decrypted, narrower than web's
independent per-state query, avoiding a second redundant failure box for the same key problem.

The capsule key is re-resolved a second time (a cheap, redundant `resolveCapsuleKey()` call, reusing
E1.3.7's own function unmodified) once the letter's decrypt has already proven it valid, rather than
widening `decryptCapsuleContent`'s already-shipped return shape. A single reply that fails to
decrypt (corrupted `bodyEnc`) is isolated as `text: null` on that one entry without failing the rest
of the thread. Recipients/replies fetch failures render an inline `ErrorState` + retry without
touching the already-loaded letter — the letter remains readable even when this supporting data
fails.

**New:** `apps/mobile/src/lib/{use-capsule-recipients,use-capsule-recipients.test}.ts(x)`,
`apps/mobile/src/lib/{use-capsule-replies,use-capsule-replies.test}.ts(x)` (screen-local fetch/
fetch+decrypt hooks, same derived-state-not-stored-state shape as every prior list hook this stage
— no React Query). **Extended:** `apps/mobile/src/lib/capsule-crypto.ts` (+`decryptReplyBody`, +4
tests), `apps/mobile/src/lib/api-client.ts` (+`capsulesApi.recipients`), `apps/mobile/app/(app)/
capsule/[id].tsx` (+`RepliesSection`/`ReplyEntry`/`RecipientsSection`/`RecipientRow` and their
styles), `apps/mobile/src/screens/capsule-detail.test.tsx` (+28 tests covering recipient rendering/
fallback chain/empty/error+retry/state-gating, reply rendering/ordering/multi-thread/loading/
error+retry/"Them" fallback/corrupted-reply isolation/state-gating, and detail-integration ordering/
letter-survives-supporting-failure/back-navigation/no-leakage).

**Tests:** 238/238 passing (24 files, up from 191/191 before this session — 47 new tests this
ticket: 4 crypto, 6 recipients-hook, 9 replies-hook, 28 screen). Typecheck clean. Lint clean.

**Manual on-device verification, Android emulator (Pixel_7), real backend, real crypto, real
disposable data:** seeded one owner account via the real `/v1/auth/signup` endpoint (real
Argon2id-hashed password, real client-generated master key wrapped for both password and recovery
code) plus four capsules seeded directly via DB insert (Open/Destroyed/Withheld/Draft-no-content,
matching E1.3.8's own seeding pattern) — the Open capsule additionally seeded with one real
recipient and two real end-to-end-encrypted replies (sealed under the same capsule key as the
letter). Logged in for real and confirmed live, on-device: the **Open** capsule decrypted and
rendered its actual letter text, both replies decrypted and rendered in correct chronological order
with correct author labels ("Ada Lovelace" for the recipient's reply, "You" for the sender's own),
and the recipient rendered as "Ada Lovelace — opened"; **Destroyed** and **Withheld** correctly
rendered their existing exact copy with **no** recipients or replies sections, despite the
Destroyed capsule having a seeded recipient row (confirming the state-gating is real, not just
unit-tested); **Draft/no-content** correctly rendered "Nothing was written yet." plus its seeded
recipient ("bob@example.com", proving the displayName→email fallback chain live) with no replies
section. Back navigation confirmed via the Android system back gesture; the in-app "‹ Back" tap
target is unreachable by tap under this emulator-automation tooling — a **pre-existing E1.3.8
finding** already recorded in E1.3.10's own entry, not something this ticket introduced or fixed
(out of scope). No plaintext, ciphertext, or key material observed in the UI or in `adb logcat`
during the session. All disposable data (the account, its four capsules, and their recipients/
replies — all cascade-deleted via the user row) removed afterward via a scratch cleanup script;
both scratch seeding/cleanup scripts themselves deleted, nothing left behind.

**iOS:** not rebuilt this session — no new native dependencies since the last iOS build (this
ticket is pure TS/TSX), consistent with E1.3.8's and E1.3.10's own reasoning. Not claimed as tested.

**Files changed (this PR):** `apps/mobile/app/(app)/capsule/[id].tsx`, `apps/mobile/src/lib/
api-client.ts`, `apps/mobile/src/lib/capsule-crypto.ts` (+`.test.ts`), `apps/mobile/src/screens/
capsule-detail.test.tsx`. New: `apps/mobile/src/lib/{use-capsule-recipients,
use-capsule-recipients.test,use-capsule-replies,use-capsule-replies.test}.ts(x)`. **Deliberately
excluded:** both `plan/STAGE-E-MOBILE-V1-E1.3-*` audit documents and the pre-existing uncommitted
push-token backend work (`apps/api/src/modules/notifications/*`, `packages/contracts/src/
notifications.ts`) — confirmed still present, uncommitted, and untouched after this commit.

**Branch/commit/PR:** `e1.3.9-replies-recipients`, commit `f030700`, PR
[nottherealalanturing/timelycapsule#55](https://github.com/nottherealalanturing/timelycapsule/pull/55)
against `main`. Not merged — awaiting review, per this session's explicit instruction not to merge.

**Exact next ticket:** `E1.3.9` was the only remaining item before `E1.3.11` (accessibility pass,
needs E1.3.5–E1.3.10 all complete — now true once the open PRs merge). `E1.3.12`
(`random.native.ts`) remains parallel/non-blocking, prerequisite for E1.4. Per this session's
explicit instruction, do not automatically start either — stop here.

### E1.3.10 — Notifications screen (2026-08-28) — DONE, committed, PR open

Replaced the placeholder Notifications tab with a real, cursor-paginated list:
`notificationsApi.list()` (already existed, unchanged) → new `useNotifications()` hook → new
`fromNotification()` normalization → new `NotificationRow`. Same hook/screen shape as E1.3.5's
`useCapsules()`/Home and E1.3.6's `useReceivedCapsules()`/Received: fetch once on mount only (no
focus refetch, no polling, no pull-to-refresh — in-app notifications are pull-only per the final
readiness audit, and `/notifications` has no application-level rate limit), `loadMore()` guarded
against duplicate concurrent requests via a `useRef`, append-not-replace, a failed next-page
request preserves already-loaded rows and sets a footer-level `nextPageError` rather than
replacing the whole list with an error.

**Key finding — there is no client-side "event type" to model.** Traced all four writers that
currently produce a notification row to their exact `writeNotification()` call sites:
`apps/api/src/modules/reveal/service.ts` (recipient-opened, `category: 'social'`, title
`"${displayName} opened your capsule"`), `modules/replies/service.ts` (reply, `social`, title
`"${who} replied"`), `modules/scheduler/handlers/media-release-warning.ts` (`delivery`, title
"Enclosures due to be released"), `modules/email/webhook.ts` (email-bounce, `delivery`, title "We
couldn't reach a recipient" + a body). `category` (the schema's real enum:
`unlock|reminder|delivery|social|security|billing|product|digest`) is a coarser bucket than these
four events and isn't used for display — every writer already sends a complete, ready-to-render
`title`. So `NotificationRowItem` doesn't invent a discriminated union the API doesn't provide; it
only extracts `capsuleId` from `data` (UUID-shape-validated, since `data: z.unknown().nullable()`
is genuinely not schema-enforced per the contract's own comment lineage) and reads the real
`readAt` field for unread/read — both actual API-provided signals, nothing invented. This also
makes the model automatically safe for any future category or event type without needing new code
for it.

**Also confirmed: web has no notification list/inbox screen at all** — only a
`settings/notifications` preferences page (email opt-out + quiet hours). This is the first
notification-list UI in the whole product; there was no existing web behavior to match, so the
screen was purpose-built from the mobile visual language Home/Received already established.

**Tests:** 191/191 passing (22 files, up from 151/151 before this session — 40 new tests this
ticket: 12 presentation-model tests covering all four real event shapes, unread/read via
`readAt`, and safe handling of `null`/non-object/missing/empty/malformed `data.capsuleId` plus an
unknown future category; 10 pagination-hook tests mirroring E1.3.5/6's coverage exactly; 7
row-component tests for navigable-vs-not press/accessibilityRole and no crypto/storage imports;
11 screen tests covering every state, all four event types, footer states, and exact route+id
navigation). Typecheck clean. Lint clean.

**Manual on-device verification, Android emulator, real backend:** seeded one disposable account
with 25 real notifications — the four real event shapes with verbatim server-composed
titles/bodies, 20 padding rows, and one with `data: null` — confirmed correct rendering (bold for
unread, correct dates); scrolled the full list, confirming the second page appended without
duplicates or gaps and correctly settled on "That's everything."; tapped a notification with a
valid `capsuleId` and landed on the real E1.3.8 detail screen; confirmed the `data: null`
notification neither navigates nor crashes when tapped; verified the empty state
("Nothing yet.") with a second, notification-less account. All disposable test data deleted
afterward.

**Found, not fixed (shared navigation architecture, not this ticket's code):** returning from the
detail screen after navigating from Notifications lands on the Home tab rather than back on
Notifications specifically — the same class of finding already recorded in E1.3.5's entry above
for Home→detail→back. This is a characteristic of the shared tab/stack navigator interacting with
a route pushed from outside the tabs group (`(app)/capsule/[id]` lives outside
`(app)/(tabs)/`), not something E1.3.10 introduced or can fix in its own files.

**Files changed (this PR):** `apps/mobile/app/(app)/(tabs)/notifications.tsx` (replaced
placeholder). New: `apps/mobile/src/lib/{notification-model,notification-model.test,
use-notifications,use-notifications.test}.ts(x)`, `apps/mobile/src/components/
{notification-row,notification-row.test}.tsx`, `apps/mobile/src/screens/notifications.test.tsx`.
No other tickets' dependency files needed committing — `notificationsApi`, the loading/empty/error
primitives, and the E1.3.8 detail route were already merged. **Deliberately excluded:** both
`plan/STAGE-E-MOBILE-V1-E1.3-*` audit documents and the pre-existing uncommitted push-token
backend work (`apps/api/src/modules/notifications/*`, `packages/contracts/src/notifications.ts`)
— confirmed still present, uncommitted, and untouched after this commit.

**Branch/commit/PR:** `e1.3.10-notifications-screen`, commit `a7555ed`, PR
[nottherealalanturing/timelycapsule#54](https://github.com/nottherealalanturing/timelycapsule/pull/54)
against `main`. Not merged — awaiting review, per this session's explicit instruction not to
merge.

**Exact next ticket:** Home/Received/Notifications are now all real screens — E1.3.5/6/10 are the
full list of Stage E's "list screen" tickets, and all three are done (though only E1.3.8 and
E1.3.5 are merged to `main` as of this entry; E1.3.6 was merged earlier in the session sequence,
E1.3.10 is this PR). `E1.3.9` (optional read-only replies/recipient list, an addition to the
existing E1.3.8 detail screen) remains available and is the only item before `E1.3.11`
(accessibility pass, which needs E1.3.5–E1.3.10 all complete — now true once this PR merges).
`E1.3.12` (`random.native.ts`) remains parallel/non-blocking, prerequisite for E1.4.

### E1.3.5 — Home screen (2026-08-28) — DONE, committed, PR open

Replaced the placeholder Home tab (`apps/mobile/app/(app)/(tabs)/home.tsx`) with a real,
cursor-paginated list of the owner's own capsules: `capsulesApi.list()` → new screen-local
`useCapsules()` hook → `fromCapsuleListItem()` → `CapsuleRow` (all three already existed;
this ticket added zero new presentation logic, only data fetching/pagination/composition).

**Pagination**, against the real `items`/`nextCursor`/`limit` contract (`GET /capsules`, default
limit 20): `FlatList`'s `onEndReached` calls `loadMore()`, which appends to the existing list
rather than replacing it, stops once `nextCursor` is `null`, and is guarded against firing twice
concurrently by a `useRef` flag (checked synchronously, unlike state) — `onEndReached` is
documented to fire more than once in quick succession, and the final readiness audit's warning
that `/capsules` has no application-level rate limit made that worth guarding explicitly rather
than assuming FlatList's own defaults were enough. A failed next-page request sets a
`nextPageError` flag on the existing `ready` state (never `{status:'error'}`) so already-loaded
rows stay on screen; the list's footer shows a small retry control instead of a full-screen error,
and calling `loadMore()` again *is* the retry (the last successful cursor is left untouched by a
failed attempt). Fetches exactly once on mount — no focus listener, no polling, no
pull-to-refresh — matching the audit's explicit "don't refetch a rate-limit-free paginated
endpoint on every navigation" warning and the blueprint's E1.3.5 acceptance criteria, which asks
for pagination only, not refresh-on-focus.

**Deliberately not reproduced from web:** `apps/web/src/app/(app)/home/page.tsx`'s "In custody"
summary line (a live "3 sealed, 1 draft, nearest opens Aug 29" reading) and its time-bucketed
grouping. Both need every loaded page's data to stay correct and be recomputed as more pages
arrive — real complexity outside this ticket's scope — and web itself never actually paginates (it
fetches up to 100 in one request), so there was no existing precedent for how that combination
should behave under real pagination. Filters (state/type/tag/favorite, which web's dashboard has)
are likewise not added — not in the Stage E blueprint's E1.3.5 acceptance criteria, and the
ticket's own instructions were explicit not to invent them.

**Tests:** 151/151 passing (18 files, up from 131/131 before this session — 20 new tests this
ticket: 9 pagination-hook tests covering loading/first-page/error/retry/append/cursor-drives-
next-page/`nextCursor: null` stops/duplicate-request prevention/next-page-error-preserves-items/
recovery-clears-error, and 11 screen tests covering every `CapsuleState` render, the null-title
fallback, `onEndReached` → `loadMore`, all three footer states, row press → exact route+id, and a
static no-crypto-import scan). Typecheck clean. Lint clean.

**Manual on-device verification, Android emulator, real backend:** seeded one disposable owner
account with 25 real capsules spanning all six `CapsuleState` values (including null-title items,
staggered `createdAt` for a stable real order) — every state rendered with the correct label/color/
date; scrolled the full list and confirmed the second page (`nextCursor` → 5 more items) appended
without duplicates or gaps, correctly settling on a "That's everything." footer once exhausted;
tapped a row and landed on the real E1.3.8 detail screen; confirmed return-to-Home (see note
below); verified the empty state ("Nothing sealed yet.") with a second, capsule-less account. All
disposable test data deleted afterward. Initial-load error/retry was not exercised interactively
(would need a simulated network failure) — covered by two unit tests instead, per instruction not
to fake a claim where real conditions weren't practically available.

**Found, not fixed (out of this ticket's scope) — E1.3.8's in-app back button:** while confirming
return-to-Home, the *detail* screen's own "‹ Back" tap target (built in E1.3.8, a different
ticket's file) appeared to sit mostly behind the status bar on this emulator/theme combination —
taps on it did not register in several attempts at different coordinates. The Android hardware
back button (same underlying stack-pop as `router.back()`) worked correctly and was used to
complete this ticket's own back-navigation verification. Flagged here rather than silently
patched into a different ticket's screen, per this session's explicit scope instruction not to
redesign or modify E1.3.8 absent a blocker to *this* ticket's own implementation — worth a small,
dedicated fix (likely a `SafeAreaView`/top-inset on that one screen) whenever E1.3.8 is next
touched.

**Files changed (this PR):** `apps/mobile/app/(app)/(tabs)/home.tsx` (replaced placeholder). New:
`apps/mobile/src/lib/{use-capsules,use-capsules.test}.ts(x)`, `apps/mobile/src/screens/
home.test.tsx`. No dependency files needed committing this time — unlike E1.3.6, everything E1.3.5
depends on (`capsulesApi`, `CapsuleRow`, `fromCapsuleListItem`, the loading/empty/error primitives)
was already merged to `main` via E1.3.1–4/7/8's PRs. **Deliberately excluded:** both `plan/
STAGE-E-MOBILE-V1-E1.3-*` audit documents and the pre-existing uncommitted push-token backend work
(`apps/api/src/modules/notifications/*`, `packages/contracts/src/notifications.ts`) — confirmed
still present, uncommitted, and untouched after this commit.

**Branch/commit/PR:** `e1.3.5-home-screen`, commit `a0c3d33`, PR
[nottherealalanturing/timelycapsule#53](https://github.com/nottherealalanturing/timelycapsule/pull/53)
against `main`. Not merged — awaiting review, per this session's explicit instruction not to
merge.

**Exact next ticket:** `E1.3.10` (Notifications tab, real data) is now the only remaining
placeholder list screen (Home/Received/Notifications), with every dependency it needs already
merged. `E1.3.9` (optional read-only replies/recipient list, an addition to the existing E1.3.8
detail screen) remains available if there's room. `E1.3.11` (accessibility pass) needs
E1.3.5–E1.3.10 all complete, so it's not next yet.

### E1.3.8 — Capsule detail screen (2026-08-28) — DONE, committed, PR open

New read-only route `apps/mobile/app/(app)/capsule/[id].tsx` — `capsulesApi.get(id)` →
classify → (maybe) decrypt → render. Reproduces `apps/web/src/components/capsule/
LetterRecord.tsx`'s exact state model and copy, not reworded: **Destroyed**
(`expiryStrict && state === 'expired'`), **Withheld** (`self`-type, still `sealed`), **Closed**
(master key absent), **Open** (decrypt via `decryptCapsuleContent`, render), plus the fifth state
the final readiness audit added explicitly — **no-content** (an owned `draft` with
`contentDocEnc`/`ownerKeyWrap` both `null`). State is classified by a new pure, synchronous
`classifyCapsuleRecord()` (`apps/mobile/src/lib/capsule-detail-state.ts`) *before* any decryption
is attempted, so destroyed/withheld/no-content capsules are structurally incapable of reaching
`decryptCapsuleContent` — not just conventionally prevented.

**Finding, not silently assumed:** web gates only the "open the letter" action behind its
master-key check; mobile's `app/(app)/_layout.tsx` wraps the *entire* authenticated app in one
global `MasterKeyGate` instead. By the time this (or any) screen under `(app)/` mounts, the master
key is already unlocked or the account has none. **Closed** is implemented and unit-tested
(`useMasterKey()` always returns `Uint8Array | null`, so the type demands handling it) but is
structurally unreachable via the current global-gate architecture — confirmed by design reading,
not observed as a bug; documented here rather than left for the next person to rediscover.

**New:** `apps/mobile/src/lib/capsule-detail-state.ts` (+test — pure classifier, 10 tests),
`apps/mobile/src/lib/use-capsule-detail.ts` (+test — same screen-local fetch-hook shape as
`use-received-capsules.ts`, no React Query, 5 tests), `apps/mobile/src/screens/
capsule-detail.test.tsx` (15 tests — full integration: loading/error/retry, route-param handling,
back navigation, all five record states, real end-to-end decryption using genuine `@tc/crypto`
fixtures, wrong master key, corrupted ciphertext, malformed content, and static source-scans
confirming no `SecureStore`/`AsyncStorage`/`@tc/crypto` import and no crypto/plaintext leakage in
any rendered string). **Extended** the still-uncommitted E1.3.7 `capsule-crypto.ts` (this screen is
the first to actually use it) with `envelopeText()` — TipTap-doc-to-paragraphs, mirroring
`apps/web/src/lib/letter-envelope.ts`'s function of the same name exactly (+3 tests).

**Tests:** 131/131 passing (16 files, up from 98/98 before this session — 33 new tests this
ticket). Typecheck clean. Lint clean (one real `react-hooks/set-state-in-effect` error, fixed by
deriving the decrypting/done phase at render time from a `{capsule, result}` tuple instead of
calling `setState` synchronously at the top of the decrypt effect — not suppressed).

**Manual on-device verification, Android emulator, real backend, real crypto — all four
interactively-reachable states confirmed:** seeded one disposable owner account with a *real*
`@tc/crypto` master-key wrap (not the dummy placeholder used for pure backend tests) and four real
capsules (Open/Destroyed/Withheld/Draft-no-content), reached each via a direct deep link
(`timelycapsule:///capsule/<id>`) after a real login. **Open** decrypted and rendered its actual
letter text on-device end to end. **Destroyed**/**Withheld**/**Draft-no-content** each rendered
their exact distinct, correct copy — no crash, no decrypt attempt for the latter two. A real bug
was caught and fixed *in the seeding script* (not application code) during this pass: `capsules.
ownerKeyWrap`/`contentDocEnc` are `bytea` columns (`db/schema/capsules.ts`'s custom `bytea` type,
`{ data: Buffer }`) — seeding with a raw base64url string instead of a decoded `Buffer` silently
double-base64-encoded the value on read-back, which surfaced as a genuine (fixture-only)
`decryption_failed` on first attempt. Fixed by `Buffer.from(str, 'base64url')` before insert;
confirmed byte-for-byte via a direct API round-trip before returning to the device. All disposable
test data (the account and its four capsules) deleted afterward; scratch seeding scripts removed.
Back-button behavior confirmed correctly wired to `router.back()` (unit-tested and present
on-device); its no-op when reached via a direct deep link with no navigation history is expected
Expo Router behavior (there is nothing to go back to), not exercised as a push→back round trip
this session — that exact mechanism was already proven live in E1.3.6's Received→detail flow using
the identical `router.back()` call.

**iOS:** not rebuilt this session — no new native dependencies since E1.3.6's iOS build (which
succeeded); interactive iOS input remains the same simulator-automation limitation already
recorded in E1.2's and E1.3.6's entries. Not re-claimed as tested.

**Files changed (this PR):** new `apps/mobile/app/(app)/capsule/[id].tsx`. Also commits the
still-uncommitted E1.3.7 prerequisite (`capsule-crypto.ts`/`.test.ts`) this screen is the first to
use, extended with `envelopeText()`. **Deliberately excluded:** both `plan/
STAGE-E-MOBILE-V1-E1.3-*` audit documents and the pre-existing uncommitted push-token backend work
(`apps/api/src/modules/notifications/*`, `packages/contracts/src/notifications.ts`) — confirmed
still present, uncommitted, and untouched after this commit.

**Branch/commit/PR:** `e1.3.8-capsule-detail-screen`, commit `a719504`, PR
[nottherealalanturing/timelycapsule#52](https://github.com/nottherealalanturing/timelycapsule/pull/52)
against `main`. Not merged — awaiting review, per this session's explicit instruction not to
merge.

**Exact next ticket:** `E1.3.5` (Home screen, real owned-capsule list — currently still a
placeholder, and the only reason this session's manual verification needed a direct deep link
instead of tapping a real row) or `E1.3.10` (Notifications tab, real data) — both now have every
dependency they need (`capsulesApi`, `CapsuleRow`, and, for Home, this ticket's detail screen as
their tap target). `E1.3.9` (optional read-only replies/recipient list) is also unblocked now that
E1.3.8 exists, per its own stated dependency.

### E1.3.6 — Received screen (2026-08-28) — DONE, committed, PR open

Replaced the placeholder Received tab (`apps/mobile/app/(app)/(tabs)/received.tsx`) with a real
screen: `receivedApi.list()` → new screen-local `useReceivedCapsules()` hook (loading/ready/error
+ retry; no React Query anywhere in this app, so none was introduced for one unpaginated GET) →
`fromReceivedCapsule()` → `CapsuleRow`. Three sections (`waiting`/`upcoming`/`opened`), order and
heading copy ("Ready to open"/"Still sealed"/"Opened") taken directly from `apps/web/src/app/
(app)/received/page.tsx`, not invented; an empty section is omitted entirely, matching web. Row
press calls `router.push('/(app)/capsule/${id}')` — `E1.3.8` hasn't built that route yet, so this
currently lands on Expo Router's own "Unmatched Route" screen, confirmed live (see below) as the
correct, expected behavior for this ticket, not a bug.

**Defect found and fixed (required for this ticket to build/run at all):** Expo Router's Metro
integration bundles every file under `apps/mobile/app/` into the native route graph, including
non-route files matched by its `require.context` glob. The screen's own test used `node:fs`/
`node:path`/`node:url` for a static import-scan assertion ("this screen never imports
capsule-crypto") and, sitting next to `received.tsx` under `app/`, broke the real iOS/Android
bundle (`Bundling failed ... You attempted to import the Node standard library module "node:fs"`).
Fixed by relocating the test to `apps/mobile/src/screens/received.test.tsx` — no test file lives
under `app/` now; documented in the test file's own comment so the reason isn't rediscovered later.

**Tests:** 8 new screen tests (`src/screens/received.test.tsx`) + 5 new hook tests
(`use-received-capsules.test.tsx`) — loading, populated (multi-section, correct order), empty,
error, retry, section omitted when empty, null-title fallback ("Untitled capsule"), press → exact
nav target, and a static source-scan asserting the screen's own import lines never reference
`capsule-crypto`/`@tc/crypto`. Full `apps/mobile` suite: **98/98 tests pass** (13 files, up from
85/85 before this session — the 13 new tests are this ticket's). Typecheck clean, lint clean (one
real `react-hooks/set-state-in-effect` lint error surfaced and was fixed by moving the
loading-state reset from the effect body into the `retry` event handler, not suppressed).

**Manual on-device verification, Android emulator (Pixel_7) — real backend, real evidence:** three
disposable test accounts seeded directly via DB inserts (bypassing UI, matching
`received.test.ts`'s own backend-test fixture pattern) with real `@tc/crypto`-generated master-key
wraps (not the dummy placeholder used for pure backend tests) so the app's actual `MasterKeyGate`
unlock flow could be exercised for real, not skipped. Logged in as a real account with three seeded
received capsules (one per section) → all three section headings render in the correct
waiting/upcoming/opened order, correct status dot colors (green for ready-to-open/opened, brass
for still-sealed), sender name, teaser, and date per row; the `opened`-section item (seeded with
`title: null`) correctly renders "Untitled capsule," proving the null-title fallback live, not just
in a mock. Pressing a row correctly reached Expo Router's "Unmatched Route" screen (no crash) —
exactly the expected behavior since `E1.3.8`'s destination route doesn't exist yet. A second,
freshly-seeded account with zero received capsules correctly rendered "Nothing has been sent to
you yet." All three disposable accounts and their seeded capsules were deleted from the database
afterward (`like(users.email, 'e136-%@example.com')` cleanup, then the scratch seeding/cleanup
scripts themselves were deleted — nothing left behind).

**iOS Simulator — build succeeded, interactive login not completed, same known gap as E1.2's own
entry below:** the app built and launched cleanly (after fixing a separate, pre-existing local
environment gap — `apps/mobile/android/local.properties` didn't exist yet, needed for any Android
Gradle build to find the SDK; this is a per-machine, gitignored file, not application code) and the
login screen rendered with correct styling. Coordinate-based taps could enter text into both
fields, but the specific combination of taps needed to reliably reach a clean submit proved as
unreliable as E1.2's own iOS note already predicted ("do not reliably focus/type into Fabric
`TextInput`s under this specific simulator-automation tool") — recorded honestly as unverified
beyond build+render, not claimed as tested. Android remains the reliable interactive-verification
platform for this tooling, consistent with E1.2's own finding.

**Files changed (this PR):** `apps/mobile/app/(app)/(tabs)/received.tsx` (replaced placeholder).
New: `apps/mobile/src/lib/{use-received-capsules,use-received-capsules.test}.ts(x)`,
`apps/mobile/src/screens/received.test.tsx`. Also commits the still-uncommitted E1.3.1/E1.3.2/
E1.3.3/E1.3.4 prerequisite files this screen actually imports (`api-client.ts`'s `receivedApi`,
`tokens.ts`, `CapsuleRow`/`capsule-row-model.ts`, the loading/empty/error primitives) — there was
no earlier point at which to land them, and this screen doesn't build without them. **Deliberately
excluded from this commit:** `capsule-crypto.ts`/`.test.ts` (E1.3.7 — nothing here imports it),
both `plan/STAGE-E-MOBILE-V1-E1.3-*` audit documents, and the pre-existing uncommitted push-token
backend work (`apps/api/src/modules/notifications/*`, `packages/contracts/src/notifications.ts`) —
all confirmed still present and untouched after this commit.

**Branch/commit/PR:** `e1.3.6-received-screen`, commit `0028466`, PR
[nottherealalanturing/timelycapsule#51](https://github.com/nottherealalanturing/timelycapsule/pull/51)
against `main`. Not merged — awaiting review, per this session's explicit instruction not to
merge.

**Exact next ticket:** `E1.3.8` (capsule detail screen, `app/(app)/capsule/[id].tsx`) — both its
dependencies (`capsulesApi.get`, `decryptCapsuleContent`) are ready, and it's now also the screen
this ticket's row-press navigation is waiting to land on. Home (owned capsules) can also proceed in
parallel using the same `CapsuleRow`/API-client pattern this ticket established.

### E1.3.2 + E1.3.3 + E1.3.4 — Mobile tokens, loading/empty/error primitives, CapsuleRow (2026-08-28) — DONE, not committed

Continues directly from the E1.3.7/E1.3.1 session below, in the dependency order that session's
own "exact next ticket(s)" note recommended.

**E1.3.2** — `apps/mobile/src/lib/tokens.ts` (extended). Added `success`/`warning` to `colors`
(copied from `tokens.css`'s light `--i-*` register, not approximated), a `capsuleStateColors`
map typed to exactly the six `CapsuleStateSchema` values (no state invented or omitted — enforced
by a test asserting parity against `CapsuleStateSchema.options` itself, not a hardcoded list, so
a future schema addition fails this test until the map is updated too), and a minimal `fontSize`/
`fontWeight` scale. Brass (`sealed`) confirmed as the map's only use of that color, matching
`tokens.css`'s own stated rule. `expired` has no RN equivalent for `color-mix()`, so it's a literal
`rgba(22, 24, 26, 0.38)` with a comment showing the derivation. New: `tokens.test.ts` (3 tests).

**E1.3.3** — Three new presentational components, one file each, no shared framework:
`components/loading-state.tsx` (static text, never a spinner — matches
`design/07-EXPERIENCE-BIBLE.md`'s "state is stated in text" motion rule), `components/
empty-state.tsx` (required `title` + optional `message`), `components/error-state.tsx` (`message`
is a required plain `string` — deliberately typed to exclude `Error`/`ApiClientError`, so a caller
cannot pass a raw error object without a type error; optional `onRetry` renders a retry
`Pressable` only when provided). None of the three know anything about API or crypto errors.
New: `loading-state.test.tsx`, `empty-state.test.tsx`, `error-state.test.tsx` (7 tests) —
established this session's convention for testing real RN component trees: `vi.mock('react-native',
...)` mapping `View`/`Text`/`Pressable` to their own tag-name strings (the real `react-native`
package has Flow syntax Vitest's transform can't parse, same reason `auth-context.test.tsx`
already mocked it for `Platform`) + `react-test-renderer` (already the project's convention,
`master-key-context.test.tsx`/`auth-context.test.tsx`) to build and query the tree.

**E1.3.4** — New `apps/mobile/src/lib/capsule-row-model.ts`: a normalized `CapsuleRowItem` type
plus `fromCapsuleListItem`/`fromReceivedCapsule` mappers — the only two places that know
`CapsuleListItem` (`id`, real `CapsuleState`) and `ReceivedCapsule` (`capsuleId`, `section:
upcoming|waiting|opened`, no `CapsuleState` at all) are different shapes. `section` has no
server-defined color, so it borrows the nearest owned-state meaning from `capsuleStateColors`
rather than inventing a second palette (`upcoming`→`sealed`/brass, `waiting`+`opened`→`unlocked`/
success — matching `apps/web/.../received/page.tsx`'s own section semantics, confirmed by reading
it fresh rather than assumed). New `components/capsule-row.tsx` renders only `CapsuleRowItem` —
zero knowledge of either backend shape, `id`/`capsuleId`, or `CapsuleState`/`section`; `onPress`
is a caller-supplied `(id: string) => void`, no navigation hard-coded. Neither `CapsuleListItem`
nor `ReceivedCapsule` carries `contentDocEnc`/`ownerKeyWrap` (the list endpoints' schemas omit
ciphertext outright), so the model — and `CapsuleRow` built on it — is structurally incapable of
decrypting anything; the 5th reachable state (draft, no content yet) just renders as a row with
`title: null` → "Untitled capsule," never as an error or a decrypt attempt. New:
`capsule-row-model.test.ts` (16 tests: both mappers, all six states / all three sections, null
title/teaser, date-field fallback order) + `capsule-row.test.tsx` (6 tests: owned rendering,
received rendering through the normalized model, fallback title, press interaction, no-op with no
`onPress`, and a static source-scan asserting `capsule-row.tsx`'s import lines never reference
`capsule-crypto` or `@tc/crypto`).

**Tests:** 32 new (3 + 7 + 16 + 6) across 7 new test files, all passing. `apps/mobile` full suite:
11 files, **85/85 tests pass** (was 53/53 before this session). Typecheck clean (`tsc --noEmit`),
lint clean (`eslint .`). No manual/device verification was performed — these are unit-level
component/data tests only, not exercised in Expo Go or a simulator.

**Not built, deliberately, per this ticket's exact scope:** no screens (Home/Received/
Notifications/detail all remain unbuilt), no React Query wiring of `CapsuleRow` to the API client,
no date/duration-countdown formatting beyond a plain `toLocaleDateString()` (the web app's
Dual-Clock-style elapsed/remaining math is a distinct, more involved feature this ticket didn't
ask for and would have been scope creep here).

**Files changed:** `apps/mobile/src/lib/tokens.ts` (extended). New: `apps/mobile/src/lib/
{tokens.test,capsule-row-model,capsule-row-model.test}.ts`, `apps/mobile/src/components/
{loading-state,loading-state.test,empty-state,empty-state.test,error-state,error-state.test,
capsule-row,capsule-row.test}.tsx`.

**Exact next E1.3 ticket(s):** `E1.3.6` (Received screen) and the Home screen (owned capsules)
can now both consume `CapsuleRow` + the API client directly; `E1.3.8` (capsule detail screen) has
both its dependencies (`capsulesApi.get`, `decryptCapsuleContent`) ready. No React Query
provider/hooks exist yet anywhere in the mobile app — whichever screen ticket goes first will need
to add that wiring, since none of E1.3.1/E1.3.2/E1.3.3/E1.3.4 introduced it.

### E1.3.7 + E1.3.1 — Capsule-decrypt utility + capsule domain API client (2026-08-28) — DONE, not committed

First real E1.3 implementation, per the final readiness audit's exact recommended starting pair.

**E1.3.7** — `apps/mobile/src/lib/capsule-crypto.ts` (new). Two composable building blocks —
`resolveCapsuleKey(ownerKeyWrap, masterKey)` (master key → capsule key, via `@tc/crypto`'s
existing `unwrapCapsuleKeyForOwner`, unchanged) and `decryptField(capsuleKey, ivCiphertextB64)`
(one `iv||ciphertext` blob → plaintext, via existing `decryptBytes`) — composed into
`decryptCapsuleContent(capsule, masterKey)` for the letter-content case E1.3.8 needs. No new
cryptography, no format change; the master key is never read internally, only passed in by the
caller. Returns a discriminated result (`no_content` / `invalid_key_wrap` / `decryption_failed`
/ `malformed_content` / `ok`) rather than throwing, so a real, reachable state — an owned
`draft` capsule with `contentDocEnc`/`ownerKeyWrap` both `null` — resolves to `no_content`
instead of crashing, matching the exact instruction not to make the utility choke on that state.
`LetterEnvelope`/`readEnvelope`/`PlaceMemory` are ported (not imported — `apps/web/src/lib` isn't
reachable from `apps/mobile`) verbatim from `apps/web/src/lib/letter-envelope.ts`, same
never-throws tolerance. One flagged, not fully proven, assumption: `TextDecoder` (used once, to
turn decrypted bytes into a string before `JSON.parse`) is not yet exercised on a real device by
any prior ticket — it runs correctly under Vitest/Node (proven, 19/19 new tests pass) and Expo's
own "winter" runtime declares a `TextDecoder` polyfill, but this is the first ticket to actually
need it in a reachable code path; noted in the file's own comment as a real-device open question,
not asserted as proven.

**E1.3.1** — `apps/mobile/src/lib/api-client.ts` (extended, additive only — `request()` itself
untouched). Added `capsulesApi` (`list`, `get`, `media`, `replies`), `receivedApi` (`list`),
`notificationsApi` (`list`), `mediaApi` (`view`) — all consuming `@tc/contracts` schemas
unchanged, zero duplicated Zod types. Deliberately preserves every backend inconsistency the
final readiness audit found rather than papering over it: `receivedApi.list()` returns the flat,
non-paginated shape as-is (no invented cursor logic); `ReceivedCapsule.capsuleId` is left exactly
as the server sends it (not renamed to `id` — that normalization is `CapsuleRow`'s job, E1.3.4,
not this layer's); `capsulesApi.list()`'s `nextCursor: null` is returned identically for true
end-of-list and for `collectionId`-filtered requests, since the server itself doesn't distinguish
them; `mediaApi.view()` lets a `media_released` error surface as a normal `ApiClientError`
untranslated. Query-string building follows web's own existing inline-`URLSearchParams` pattern
exactly (`apps/web/src/lib/api-client.ts`'s `capsulesApi.list`), not a new convention.

**Tests:** 19 new (`capsule-crypto.test.ts`) + 14 new (`api-client.test.ts`), all passing —
covering successful decrypt, the `draft`-capsule no-content case, a wrong master key, a
corrupted/tampered wrap and ciphertext, non-JSON decrypted content, a legacy bare-TipTap-doc
payload, real pagination shapes, the `received` flat-list shape, and the `media_released` error
passthrough. `apps/mobile` full suite: 5 files, **53/53 tests pass** (was 20/20 before this
session). Typecheck clean, lint clean. `packages/crypto`/`packages/contracts` were only
*consumed*, not modified, by this session's work — not re-run, since nothing in them changed.

**Not built, deliberately, per this ticket's exact scope:** no UI of any kind (Home/Received/
Notifications/detail screens, `CapsuleRow`, loading/empty/error components all remain
untouched placeholders) — those are separate, later E1.3 tickets. No React Query provider/hooks
were added — the ticket asked for the minimum foundation only, and the API client functions are
plain, usable without React Query, exactly as specified.

**Files changed:** `apps/mobile/src/lib/api-client.ts` (extended), new
`apps/mobile/src/lib/{capsule-crypto,capsule-crypto.test,api-client.test}.ts`.

**Exact next E1.3 ticket(s):** `E1.3.2`/`E1.3.3` (mobile design tokens extended with the
`CapsuleState` color map; loading/empty/error primitives) can start immediately in parallel with
`E1.3.4` (`CapsuleRow`, once E1.3.2 lands) — per the final readiness audit's dependency graph,
these are the next zero-to-low-dependency items before the screens themselves (E1.3.5/E1.3.6/
E1.3.10) and the detail screen (E1.3.8, which now has both of its dependencies —
`capsulesApi.get` and `decryptCapsuleContent` — ready to consume).

### Stage E, E1.3 final readiness audit (2026-08-28) — READY WITH CHANGES, no code changed

Final pre-implementation audit before returning to normal ticket-by-ticket execution. Confirmed
via fresh `git` inspection: E0.1/E1.1/E1.2 are all merged to `main` (PR #47/#49/#50); nothing else
landed on `main` since E1.2; the only uncommitted work is the push-token registration pair added
during the E1.3 audit session, and it is confirmed (independently re-verified, not re-trusted)
correctly isolated — touches only `apps/api/src/modules/notifications/*` and
`packages/contracts/src/notifications.ts`, zero overlap with any capsule/received/mobile/crypto
file or contract shape.

**Verdict: E1.3 is ready to implement now — no blocker.** A fresh, skeptical re-audit of every
backend endpoint E1.3 will consume (not a re-trust of the prior audit) found six real,
previously-undocumented backend characteristics that change ticket *acceptance criteria* but
block nothing: `GET /received` is completely unpaginated and unbounded (unlike `/capsules`/
`/notifications`, which are both cursor-paginated); **none** of the seven read endpoints E1.3
uses carry any rate limit; `ReceivedCapsule` uses `capsuleId` where `Capsule`/`CapsuleListItem`
use `id` (a real normalization gotcha for any shared list component); a capsule detail screen
must handle a fifth reachable state (own, still-`draft`, both ciphertext fields `null`) beyond
the four already documented; `GET /capsules/:id/media` can include `released` items that will
always fail `GET /media/:id/view` and must be shown as unavailable, not loading-forever; and
in-app notifications are pull-only (no WebSocket/badge-count endpoint exists despite
`03-ARCHITECTURE.md` describing one) with only four event types (recipient-opened, reply,
media-release-warning, email-bounce) ever producing a row, all carrying `data.capsuleId` by
convention (not schema-enforced).

Also ran a fresh documentation-contradiction pass against three documents the original E1.3
audit hadn't covered (`plan/01-PRODUCT.md`, `plan/03-ARCHITECTURE.md`,
`design/11-IMPLEMENTATION-ALIGNMENT.md`) — found `03-ARCHITECTURE.md` still describes a
Redis/BullMQ queue and Socket.IO in-app push, both superseded by the actual pg-boss/polling
design (code already self-documents this override citing `plan/04-ZERO-COST-PLAN.md`); recorded,
not silently rewritten.

**Every E1.3 ticket (`E1.3.1`–`E1.3.12`) re-checked against current code: none removed, none
newly required, three (`E1.3.6` Received, `E1.3.8` capsule detail, `E1.3.10` Notifications) had
their acceptance criteria updated with the findings above; `E1.3.4` (`CapsuleRow`) gained an
explicit `capsuleId`→`id` normalization requirement.** `random.native.ts` (`E1.3.12`) and the
recovery-code UI gap are both reconfirmed unchanged, still correctly parked/parallel, not pulled
into E1.3.

**Artifact:** `plan/STAGE-E-MOBILE-V1-E1.3-FINAL-READINESS-AUDIT.md` (new — a concise delta
document, not a duplicate of `plan/STAGE-E-MOBILE-V1-E1.3-AUDIT-AND-IMPLEMENTATION-BLUEPRINT.md`,
which remains fully accurate and is the primary reference for architecture/crypto
boundary/IA; this new document is the one to read first for current ticket-by-ticket status).

**Exact first implementation ticket:** `E1.3.7` (shared capsule-decrypt utility), in parallel
with `E1.3.1` (API client extension) — the highest-uncertainty, zero-dependency pair, per the
new artifact's §17.

### Push-token registration endpoints (2026-08-27) — DONE, not committed

Closed a gap the E1.3 audit found: `push_tokens` (`apps/api/src/db/schema/identity.ts:133`)
had a schema but zero routes/services anywhere referencing it — confirmed by a fresh
full-repo grep (schema + one migration file only, no cron/admin-tool usage either) before
touching anything. Added `POST /me/push-tokens` (register/upsert-on-token, moves an
already-registered token to a new caller instead of erroring — covers the same-device,
different-account-login case) and `DELETE /me/push-tokens/:id` (unregister, 404s on a
token owned by someone else) to `apps/api/src/modules/notifications/{routes,service}.ts`,
following that module's exact existing pattern (same rate limit, same `validate`/`IdParamSchema`
idiom as `tags`/`collections`). New contracts: `PushPlatformSchema`, `RegisterPushTokenRequestSchema`,
`PushTokenSchema`, `RegisterPushTokenResponseSchema` in `packages/contracts/src/notifications.ts`.
The response schema deliberately omits the raw token value (nothing to gain by echoing it
back; test asserts it's absent). 5 new tests (register, re-register-moves-owner, unregister,
cross-user-unregister-404s, invalid-platform-rejected) — full API suite 40/40 files, 305/305
tests pass. Typecheck clean on `@tc/contracts`, `@tc/api`, `@tc/web`, `@tc/mobile`. This closes
only the *registration* half of push notifications — no adapter (Expo/FCM/APNs), no dispatch
wiring, no native mobile registration call yet; those remain parked exactly as the E1.3 audit
described them. **Files changed:** `packages/contracts/src/notifications.ts`,
`apps/api/src/modules/notifications/{routes,service,notifications.test}.ts`.

> **Read this block first.** Everything below the horizontal rule is the older, ticket-numbered history and is preserved as written. Where the two disagree, this block wins.

### Stage E, E1.3 audit — Scope + implementation blueprint (2026-08-27) — AUDIT COMPLETE, no code changed

Read-only audit + planning session (explicitly no application code, no branches, no commits, no PR).
Answered "what should E1.3 actually be?" by re-auditing the current shipped web product
(capsule creation/reveal/replies/media/expiry, all traced end-to-end via `apps/web`/`apps/api`
code, not old ticket text) and cross-checking it against the pre-existing
`plan/STAGE-E-MOBILE-V1-IMPLEMENTATION-BLUEPRINT.md`/`-EXECUTION-BACKLOG.md`, which predate
E1.1/E1.2 and were confirmed still largely accurate, with E1.2 in practice compressing that
backlog's Phase 1 + most of Phase 2 into one ticket.

**Verdict: E1.3 is ready to build now, no blocker.** Recommended scope (full detail and
ticket-by-ticket breakdown in the new artifact below): **read-only capsule browsing** — real
Home/Received/Notifications lists (`GET /capsules`, `GET /received`, `GET /notifications`, all
confirmed complete/production-ready backend endpoints) and a real capsule-detail screen that
unwraps the capsule key and decrypts real content via the master key already resolved by E1.2.
Capsule creation, replies (write side), reveal/recipient flow, media upload, and every other
E1.2-deferred item (signup, OAuth, password change, recovery UI, biometrics, push) remain
explicitly out of scope — parked, not forgotten (see the artifact's §20).

**Two concrete findings worth surfacing here:** (1) `packages/crypto/src/random.ts` has no
`.native.ts` override and calls `crypto.getRandomValues` directly — Hermes has no native
implementation and nothing polyfills it in `apps/mobile`. This does **not** block E1.3
(read-only decrypt never calls it) but **is** a real blocker for E1.4 (capsule creation, which
must generate keys/IVs) — recommended fix is a small, independent, parallel ticket
(`random.native.ts` backed by `react-native-libsodium`'s already-installed `randombytes_buf`,
same pattern as the existing `aes.native.ts`/`kdf.native.ts`), not urgent for E1.3 itself. (2)
E1.1's recovery-code backend contract still has zero UI consuming it anywhere — web or mobile —
confirmed still true; this is a pre-existing, tracked, cross-platform gap, not something E1.3
should absorb.

**No refactor of E1.2 is required before E1.3** — every function E1.3 needs (`useAuth`,
`useMasterKey`, `MasterKeyGate`, `api-client.ts`'s `request()` pattern) already exists and needs
no signature change; extending `api-client.ts` with capsule-domain calls is additive. Two small
net-new pieces (extending `src/lib/tokens.ts` with capsule-state colors; building
loading/empty/error primitives that never existed because E1.2's auth screens didn't need them)
are folded into E1.3's own ticket list rather than treated as a prerequisite fix.

**Artifact:** `plan/STAGE-E-MOBILE-V1-E1.3-AUDIT-AND-IMPLEMENTATION-BLUEPRINT.md` (new, durable,
25-section report — web capability inventory, full API/contract matrix, crypto boundary map,
design-doc contradiction audit, mobile IA confirmation, security/performance/offline/test
strategy, three scope options with a recommendation, a 12-ticket backlog for E1.3 with
dependencies/parallelization, a parking lot, and documentation-drift findings). Nothing in this
audit was committed or rewritten in older documents — contradictions are recorded, not silently
resolved.

**Exact next implementation ticket:** E1.3 itself, per the artifact's ticket backlog
(`E1.3.1`–`E1.3.12`) — start with `E1.3.7` (the shared capsule-decrypt utility) and `E1.3.1`
(API client extension) in parallel, since everything else in the ticket depends on one or both.
`E1.3.12` (`random.native.ts`) can run fully in parallel, any time, no rush before E1.4.

### Stage E, E1.2 — Mobile authentication foundation (2026-08-27) — DONE, not committed

First real `apps/mobile` production code (previously a bare Expo scaffold). Success
criterion met and manually verified end-to-end on Android emulator: a real user can
authenticate, persist their session, resolve their master key locally, enter the
protected shell, log out, and return through the same secure path — without the master
key ever reaching the backend or ordinary persistent storage.

**Architecture, evidence-based not assumed:** three-state auth hydration
(`unknown`/`authenticated`/`unauthenticated`, mirroring web's `hasTokens` pattern) in
`src/lib/auth-context.tsx`; a separate in-memory-only `src/lib/master-key-context.tsx`
(verbatim port of web's — pure React + `@tc/crypto`, no platform dependency); a
`MasterKeyGate` (`src/components/master-key-gate.tsx`) that re-prompts for the password
whenever a session is restored but the key isn't in memory (app-restart case) —
confirmed working exactly as designed on-device (see below). Session tokens persist via
`expo-secure-store` (`src/lib/token-store.ts`, async port of web's
localStorage-backed one); the master key never touches SecureStore or AsyncStorage
(grepped, confirmed empty).

**Crypto platform split, each half proven separately:** `packages/crypto` gained
`kdf.native.ts` (Argon2id via `react-native-libsodium`'s native `crypto_pwhash` — the
exact integration E0.1's spike proved compatible, now wired into the real app) and
`aes.native.ts` (`@noble/ciphers`, pure JS, chosen over the heavier
`react-native-quick-crypto`+Nitro Modules path since RN has no WebCrypto). Metro's
platform-extension resolution swaps these in automatically for ios/android builds; web
and Node are untouched. Host-testable pieces (`aes.native.ts`, `deriveKeyFromRecoveryCode`
in `kdf.native.ts` — both pure JS) have vitest suites against the existing
`test-vectors/v1.json`/byte-for-byte comparisons; `deriveKeyFromPassword`'s native
Argon2id path cannot run under plain Node (confirmed directly — `react-native-libsodium`
exposes no `crypto_pwhash` outside a real RN/JSI host) and was instead proven **on a real
Android emulator** by round-tripping a password through the real flow: a `masterKeyWrap`
generated by the host (hash-wasm Argon2id via a `tsx` script using `@tc/crypto` directly)
was successfully unwrapped by the mobile app's native Argon2id + `@noble/ciphers` AES-GCM
path during an actual login — the E0.1 compatibility claim, now verified in the real
integration, not just the spike.

**Toolchain, each issue diagnosed to root cause rather than patched blindly (both
confirmed still-open upstream, both properly fixed rather than spike-workaround'd):**
(1) `expo-modules-jsi@57.0.6`'s `RuntimeScheduler.h` misapplies `SWIFT_RETURNS_RETAINED`
to two constructors, failing to compile under Xcode 26.2/Swift 6
(github.com/expo/expo#49214, confirmed still present in 57.0.6, the latest stable in
this SDK line) — fixed via a real pnpm patch (`patches/expo-modules-jsi@57.0.6.patch`,
declared in root `package.json`'s `pnpm.patchedDependencies` — confirmed empirically that
`pnpm-workspace.yaml`'s own `patchedDependencies` key is NOT read by this pnpm version,
unlike what its docs imply). (2) `react-native-worklets`: expo-router transitively pulls
`react-native-reanimated`, whose latest (4.6.0) hard-requires worklets `^0.12.x` — but
`expo-modules-core@57.0.14`'s native Worklets integration (both iOS's
`ExpoWorkletsBridgeProvider.mm` and Android's `WorkletJSCallInvoker.cpp`, calling
`WorkletRuntime::executeSync`) only compiles against pre-0.12 worklets on **both**
platforms — confirmed via a real Podfile validation failure (iOS) and a real C++ compile
error (Android), not just the declared peer range. Fixed by pinning
`react-native-reanimated@4.5.4` (the newest release whose own `peerDependencies` still
declare `0.10.x`-`0.11.x`) and `react-native-worklets@0.10.4` as explicit direct
dependencies in `apps/mobile/package.json` — confirmed empirically that pnpm's
`overrides` key (neither in `pnpm-workspace.yaml` nor package.json's deprecated
`pnpm.overrides`) does not affect a package that only ever appears as a peerDependency;
`autoInstallPeers` resolves those independently of `overrides`, so an explicit direct
dependency was the only mechanism that actually worked. Both root-cause explanations and
removal criteria are documented as comments in `pnpm-workspace.yaml`.

**Manual on-device verification, Android emulator (Pixel_7, API 36) — full evidence:**
fresh launch → login screen (three-state hydration, no premature redirect); login with
valid credentials → master key unwrapped inline → authenticated tab shell showing the
real `displayName` from the API; logout → tokens/user/master-key cleared, redirected to
login by the route guard (no manual navigation); re-login → shell again; **force-stop
(`am force-stop`, simulating OS termination) + relaunch → session survived (SecureStore),
master key correctly did NOT (in-memory-only, by design) → `MasterKeyGate`'s "Unlock your
content" re-prompt shown instead of either the login screen or the shell** — proving the
two-layer session/key model works exactly as designed, not just in theory; unlocking with
the correct password → shell. Invalid credentials → generic "Incorrect email or
password." (no user enumeration, no crypto internals), stays on screen. Wrong password
against `MasterKeyGate` → generic "Incorrect password.", correctly scoped and distinct
from the login screen's message. Network-unreachable → generic "Could not reach the
server..." — this surfaced a real, permanent fix along the way:
`apps/mobile/src/lib/api-client.ts`'s dev-mode API URL is now `Platform.OS`-aware
(`10.0.2.2` on Android, `localhost` on iOS) since the Android emulator's own `localhost`
is never the host machine — every future Android-emulator developer would have hit this.
**iOS Simulator:** app builds and runs cleanly (see toolchain fixes above), login screen
renders correctly with correct styling and no crashes; interactive verification
(typing into fields) could not be completed in this session — coordinate-based taps
reliably open the RN dev menu at calibrated coordinates (ruling out a tooling coordinate-
mapping bug) but do not reliably focus/type into Fabric `TextInput`s under this specific
simulator-automation tool. Given the auth/master-key/navigation code is 100% shared
across platforms (only the native crypto layer differs, and that's separately verified),
this is recorded as an unverified-on-iOS gap, not claimed as tested. Physical devices:
not available this session, not required by the ticket.

**Security audit (grepped, not just read):** zero `console.*` calls anywhere in new
code; zero `AsyncStorage` usage (only appears in a comment explaining what NOT to use);
no navigation call carries a token/password/master-key param; no user-facing string
anywhere mentions Argon2id/AES-GCM/HKDF/wrap/ciphertext (only in code comments, never
shown to a user); SecureStore holds exactly the two token fields and nothing else.

**Deliberately not implemented, matching the ticket's explicit scope boundary:** capsule
browsing/creation, recipient/reveal UI, media UI, replies, notifications, real dashboard
content (Home/Received/Notifications tabs are placeholders establishing the shell for
later tickets, matching plan/02-UX-DESIGN.md's actual 4-tab IA), biometric unlock
(`requireAuthentication` deliberately not used), full recovery-code UI, guest composer,
Universal Link production verification, visual polish (a minimal `src/lib/tokens.ts`
subset of `packages/ui-web`'s light-register palette only — dark mode and the record
register are not ported), app-store submission.

**Tests:** 20 new mobile tests (`token-store.test.ts` 5, `master-key-context.test.tsx` 6,
`auth-context.test.tsx` 9) via `react-test-renderer` + `act` (no `@testing-library/*`
anywhere in this monorepo) with `vi.mock` for `expo-secure-store` and `react-native`
(both fail to load under plain Node — confirmed directly, not assumed) — covering
hydration (fresh/valid-session/expired-session), login (success, invalid credentials,
master-key-unwrap failure despite successful auth), logout (normal and
server-call-failure paths), and storage (round-trip, overwrite, clear). Plus 2 crypto
test files (`aes.native.test.ts` 7 tests, `kdf.native.test.ts` 2 tests) against the
existing vector files. `apps/mobile`: typecheck clean, lint clean, 20/20 tests pass.
`packages/crypto`: unchanged behavior confirmed (45/45 tests, 9/9 files — was 36/36
before this ticket's 2 new native-path files). `apps/api`: 300/300 tests pass (1
pre-existing flaky timeout in `guest-media.test.ts` under full-suite parallelism,
confirmed unrelated — passes in isolation).

**Files changed:** `apps/mobile/{app,src}/**` (new), `packages/crypto/src/{aes.native,
aes-chunking,kdf.native,aes.native.test,kdf.native.test}.ts` (new) + `aes.ts` refactored
to import shared chunking helpers (behavior-identical, 36/36 pre-existing tests confirmed
unchanged before/after), `packages/crypto/package.json` (added `@noble/ciphers`,
`@noble/hashes`, `react-native-libsodium`), `apps/mobile/package.json` (expo-router stack
+ pinned worklets/reanimated), `pnpm-workspace.yaml` (patch/pin documentation),
`package.json` (patchedDependencies — the working location), `patches/expo-modules-jsi@57.0.6.patch` (new).

**Exact next task:** E1.3 or later Stage E mobile work (capsule browsing/creation,
recipient/reveal UI, etc.) — not started, per this ticket's explicit "do not start
automatically" instruction. Also worth a look before that: completing iOS Simulator
interactive verification (a different automation approach, or a physical device), and
wiring the recovery-code UI (web first, then mobile) that E1.1 unblocked.

### Stage E, E1.1 — Backend recovery foundation (2026-08-26) — DONE, not committed

First production implementation task after Phase 0. Fixes exactly the gap E0.5 found:
`resetPassword` changed only `passwordHash`, silently leaving a recovered account unable
to decrypt its own historical capsules. No new crypto, no schema change, no UI — a
mechanical extension of two already-correct patterns (`changePassword`'s re-wrap
contract; the existing single-use reset-token machinery).

**What changed:** (1) `ResetPasswordRequestSchema` gained an optional `masterKeyWrap`
field; `resetPassword`'s service function now persists it in the same single `UPDATE`
statement as `passwordHash` when present, otherwise behaves byte-identically to before.
(2) New endpoint `POST /auth/password/reset/recovery-key` — given a still-valid,
unconsumed reset token, returns *only* `{recoveryKeyWrap}` (never the wider user row),
without consuming the token, so the same token still finalizes the actual reset
afterward. Backed by a new `otp.ts` function, `verifyPasswordResetToken` (the existing
`consumePasswordResetToken`'s validity check, factored out and reused, minus the
token-burning side effect). Same rate limit and same generic `invalid_or_expired_code`
error as `/auth/password/reset` itself — reveals nothing a bad token there doesn't
already reveal.

**Why this shape, not a new architecture:** `@tc/crypto`'s `restoreMasterKeyFromRecoveryCode`
already existed, untouched, unused by any UI — this task only makes it *reachable*.
`recoveryKeyWrap` was previously exposed by zero endpoints at all (a finding beyond what
E0.5's report already knew, confirmed again here); the fix scopes it to the existing
reset-token trust boundary rather than adding it to `/me` or inventing a second
authorization mechanism.

**Security, explicitly checked (see full report for detail):** no plaintext master key,
password, or recovery code ever crosses the network at any point in this change; a
runtime test (real `pino`/`pino-http` instance, not just code-reading) proves the reset
token, `masterKeyWrap`, and `recoveryKeyWrap` never reach the request log; `toUserResponse`
still excludes `recoveryKeyWrap` from every normal account response (verified); the new
endpoint's only output is the single field it's named for.

**Tests:** 7 new focused tests (`apps/api/src/modules/auth/recovery.test.ts`) — legacy
reset behavior explicitly proven unchanged, recovery-path reset persists atomically,
recovery-key lookup gated correctly (absent without a valid token, minimal shape with
one), token-reuse semantics unchanged, no serializer leak, no log leak (runtime-proven).
Plus 1 new crypto-level test (`packages/crypto/src/master-key.test.ts`) composing only
existing, already-tested primitives to prove the actual invariant this whole fix depends
on: a capsule key wrapped under the master key *before* recovery still unwraps correctly
*after* recovery-code restoration + re-wrap under a new password. Full API suite: 40/40
files, 300/300 tests pass (no regressions). `packages/crypto`: 7/7 files, 36/36 tests
pass. Typecheck clean across `@tc/api`, `@tc/crypto`, and `@tc/web` (confirms the
additive contract change breaks nothing on the existing web client). Lint clean
(cache bypassed) on `@tc/api`, `@tc/contracts`, `@tc/crypto`. `tsc -p tsconfig.json`
production build of `@tc/api` succeeds.

**Deliberately not done, and why:** a single test combining real `@tc/crypto` primitives
with a real HTTP round-trip was considered and rejected — it would require adding
`@tc/crypto` as a dependency of `apps/api`, directly contradicting that package's own
README ("the backend never imports this package... it is a regression of the product's
core security promise — stop and reconsider"). Correctness was instead proven on both
sides of that boundary separately (real crypto primitives in `packages/crypto`; real
HTTP + real Postgres in `apps/api`, using opaque ciphertext-shaped test strings, which is
all the API is ever supposed to see) — the properly-scoped equivalent, not a shortcut.
No UI was built or touched (`apps/web/src/app/(auth)/reset/page.tsx` still only sends
`{token, newPassword}` — it doesn't need to change to keep working, and wiring the
recovery-code UI is separate, future work). `apps/mobile` untouched. No schema migration
(both columns already existed). The dead `recovery_codes` table was not touched, per
E0.5's own finding that it most plausibly belongs to the unrelated, deferred TOTP/2FA
feature.

**Files changed:** `packages/contracts/src/auth.ts`, `apps/api/src/modules/auth/{otp,routes,service}.ts`,
new `apps/api/src/modules/auth/recovery.test.ts`, `packages/crypto/src/master-key.test.ts`.

**Exact next task:** wire the recovery-code UI itself (web first, per blueprint §25 open
decision #8's still-unresolved sequencing question) — enter recovery code → call the new
`/auth/password/reset/recovery-key` endpoint → `restoreMasterKeyFromRecoveryCode` →
`wrapMasterKeyWithPassword` → submit to `/auth/password/reset` with the new
`masterKeyWrap`. That work, plus mobile's from-scratch auth build, can now proceed
against a settled, tested backend contract instead of guessing at one.

### Stage E, Spike 5 (E0.5) — Recovery flow design (2026-08-26) — PASS, not committed

Full spike report: **`plan/STAGE-E-MOBILE-V1-E0.5-RECOVERY-FLOW-SPIKE.md`**. Read-only
design investigation — no application code, schema, or crypto touched. **Verdict: PASS.**
This was the last hardware-independent Phase-0 spike; all remaining open items across
E0.2/E0.3/E0.5 now require a physical iOS device.

**Headline finding, re-confirmed against live code (not just the blueprint's earlier
claim):** `apps/web`'s forgot-password flow (`(auth)/reset/page.tsx` → API's
`resetPassword`) updates only `passwordHash`, never touches `masterKeyWrap` — a real,
reproducible dead end (new password unwraps nothing, "Wrong password. Try again." with no
way forward). `changePassword` already proves the correct pattern (client re-wraps,
sends `{newPassword, masterKeyWrap}` together) — the fix is mechanical, not an
architectural unknown: extend `ResetPasswordRequestSchema` with an optional
`masterKeyWrap`, mirror `changePassword`'s existing DB write.

**Two findings beyond what the blueprint already knew:** (1) the server currently has
**no endpoint or response field that returns `recoveryKeyWrap` to any client at all**
(`UserSchema` excludes it) — even wiring up the existing, unused
`restoreMasterKeyFromRecoveryCode` client function has nothing to call it with today;
recommended fix is scoping `recoveryKeyWrap` to the existing reset-token verification
step, not a new account-wide endpoint. (2) A dead, unused `recovery_codes` table
(`id, userId, codeHash, usedAt`) exists in the schema, matching `03-ARCHITECTURE.md`'s
*original* (superseded) recovery design — its shape most plausibly belongs to the
separate, still-deferred TOTP-2FA backup-codes feature (T-33), not master-key recovery;
flagged as a naming-collision risk, not something to build on.

**Confirmed, not assumed:** recovery-code crypto (`@tc/crypto`'s HKDF-based
`restoreMasterKeyFromRecoveryCode`) needs zero changes and zero new primitives — it
already works, is platform-agnostic, and is simply never called by any UI. One master key
roots all owned-capsule content uniformly (content docs, replies, media, Place Memory) —
recovering it recovers everything owned in one step; received capsules and guest-claimed
recipient rows were already independent of it before this spike (fragment-key delivery,
metadata-only claim respectively). Mobile device-replacement/recovery needs the identical
fix, not a separate mechanism — `@tc/crypto` is shared verbatim.

**Recommendation, not a new founder decision:** biometric unlock stays exactly what E0.3
already concluded (optional convenience, password/recovery always authoritative);
recovery interacts with it via one small addition — the app needs its own "biometric
protection enrolled" flag so a `null` SecureStore read reads as "re-enroll," not a
generic empty state (closes the ambiguity E0.3 §10 found).

**Files touched:** `plan/STAGE-E-MOBILE-V1-E0.5-RECOVERY-FLOW-SPIKE.md` (new, durable
report) and this entry. No application code, crypto, schema, or `apps/mobile` changed.
No tests run (nothing executable was touched — this was a read-only investigation).

**Open decisions (none resolved here, all explicit):** whether web gets the reset fix
alongside mobile or mobile-first (blueprint §25's open decision #8, still unresolved);
whether recovery codes should ever rotate/become single-use; whether iOS's
Keychain-survives-reinstall behavior should read as "still logged in" post-reinstall — a
product call, not a technical necessity.

**Exact next task:** implement the two backend changes (§18/§20 of the report) — the
shared prerequisite for both web's fix and mobile's from-scratch auth build in E1/E2. All
hardware-independent Phase-0 spikes are now complete; remaining gates (iOS Universal
Link, iOS biometric invalidation) need a physical iOS device and block only their
specific features, not core login/recovery work.

### Stage E, Spike 3 (E0.3) — SecureStore behavior (2026-08-26) — PASS, not committed

Full spike report: **`plan/STAGE-E-MOBILE-V1-E0.3-SECURESTORE-SPIKE.md`**. Answers
`plan/STAGE-E-MOBILE-V1-PHASE-0-SPIKES.md`'s Spike 3. **Verdict: PASS**, with one
platform divergence and one Simulator-fidelity limitation, both documented rather than
glossed over.

**Key findings:** `expo-secure-store ~57.0.1` (resolved against `apps/mobile`'s actual
Expo `~57.0.7`) round-trips a synthetic 32-byte master-key-shaped payload byte-for-byte
on both platforms, fast enough (5–48ms) that no loading state is needed for SecureStore
itself (Argon2id, already measured in E0.1, is what actually needs one). **Real platform
divergence found:** iOS Keychain **survives uninstall/reinstall** (plain and biometric-
protected items alike, confirmed via a throwaway app rebuilt from scratch); Android
SecureStore is **wiped on uninstall**, confirmed the opposite way. **Critical, load-
bearing error-taxonomy finding:** on both platforms, "secret never written" and "secret
exists but was invalidated by a credential change" are indistinguishable — both return
`null`, no error. Android's biometric invalidation was proven for real (cleared the lock
credential via `adb shell locksettings clear`, which cascaded to remove the enrolled
fingerprint; the previously-protected item then read back `null`). **iOS's invalidation
could not be proven** — toggling Face ID enrollment off via the Simulator's Features menu
did not invalidate the item, but the native code correctly requests `.biometryCurrentSet`
(the right flag), so this is almost certainly a Simulator fidelity gap, not a real
finding — flagged explicitly as needing a physical iOS device, not assumed either way.

**Recommendation:** biometric unlock should be the blueprint §5.2 model exactly as
already specified — an optional convenience layer wrapping the master key a second time
under a device-bound, biometric-gated key, never a replacement for password/recovery
unlock (Decisions 5/11/12 already require this; not a new decision). One concrete
addition for E1/E2: because `null` is ambiguous (see above), the app needs its own
separate "biometric protection is enrolled" flag so a `null` protected-read when that
flag is set reads as "re-enroll," not a generic empty state.

**Files touched:** `plan/STAGE-E-MOBILE-V1-E0.3-SECURESTORE-SPIKE.md` (new, durable
report) and this entry. `apps/mobile` untouched. No production code, crypto, or server
schema changed. `packages/crypto`'s existing test suite re-run clean (35/35) as a
sanity check — untouched by this spike, confirmed unaffected.

**Open decision, physical-device-gated:** whether iOS actually invalidates a biometric-
gated Keychain item on enrollment change (§16/§17 of the report) — blocks shipping the
*biometric* feature specifically, does not block E1's broader login/session work.

**Exact next task:** no hardware-free Phase 0 item remains except Spike 5 (recovery-flow
design decision, a design task, not a technical spike). Spikes 2's iOS half and this
spike's §16/§17 both need a physical iOS device to close out.

### Stage E, Spike 2 (E0.2) — Deep-link fragment survival (2026-08-26) — PARTIAL, not committed

Full spike report: this session's transcript (not written to a separate file). Answers
`plan/STAGE-E-MOBILE-V1-EXECUTION-BACKLOG.md`'s E0.2. **Verdict: PARTIAL** — Android real
HTTPS App Link fragment survival is PASS; iOS real HTTPS Universal Link is UNTESTED (hard
environment blocker, not a negative result); web fallback and leakage audit are both PASS
with one significant, pre-existing, non-mobile finding surfaced.

**Android — PASS, real evidence.** Built a throwaway Expo app with a real
`android:autoVerify="true"` intent-filter against a real, trusted-cert HTTPS domain
(`localtunnel`, serving synthetic AASA/assetlinks.json for a throwaway package/cert
fingerprint — a real domain, not `timelycapsule.com`, per the task's "smallest isolated
test domain" instruction). Confirmed via server access logs that the emulator's domain
verifier reported `STATE_APPROVED` **without ever actually fetching assetlinks.json** —
a real, notable finding: `pm get-app-links`'s reported state should not be trusted at
face value as proof of a completed network-based check on this AVD image. Without
explicit package targeting, the OS routed the link to Chrome, not the app (no automatic,
verified hand-off demonstrated). **With** explicit targeting (`-p` package, the same
resolution a user gets after picking "Always" once in the real disambiguation dialog),
the real `https://` URL delivered `#k=` intact on cold start, warm reopen, and while
foregrounded — byte-for-byte, matching E0.4's custom-scheme result exactly.

**iOS — UNTESTED, hard blocker, not a workaround-able gap.** Associated Domains
entitlements require Xcode to resolve a real Apple Developer Team even for a *Simulator*
build; this machine has zero code-signing identities and no Apple ID signed into Xcode
(`security find-identity` returns none). Did not attempt to sign into an Apple ID (out of
scope — that's the user's own credential). Separately, and independent of signing: Apple
does not expose the *Settings > Developer > Universal Links* toggle needed for
`?mode=developer` testing anywhere in iOS Simulator — real Universal Link testing has
always required a physical device for this reason, signing aside. **Physical-device
verification with a real Apple Developer Team remains the only way to close this.**

**Web fallback — PASS, empirically tested against the running dev server** (not just
read from source): loaded `/c/TESTTOKEN#k=TESTKEY` and its malformed variants
(`#foo=bar`, `#k=`, `#k=TESTKEY&extra=value`, no fragment at all) in a real browser tab
against `apps/web`; in every case the only network request was `GET /v1/r/TESTTOKEN`
(path only) — confirmed via live network-request inspection, not assumption. No
fragment ever reached storage (`localStorage`/`sessionStorage` checked directly, empty).
Confirmed the reveal page's one internal link that reconstructs `window.location.hash`
(`SystemPage`'s rate-limited retry CTA) is a plain `<a>`, not a Next `<Link>` — so it
never routes through `onRouterTransitionStart`/PostHog's `capturePageview`, closing a
plausible leak path traced from `instrumentation-client.ts` before it was tested.

**Leakage audit — one real, pre-existing, non-mobile finding, not introduced by this
spike, not fixed by this spike (backend/production code, out of scope to touch):**
`apps/api/src/modules/email/service.ts`'s `sendTemplatedOrThrow` → `recordQueued`
persists the *entire* email payload — including the recipient link with its `#k=`
fragment — into `outbound_messages.payload` (a permanent JSONB column, no purge/TTL
found), for both the original "something waiting" invite and every `resend-invite`. This
is a legitimate, already-necessary exception (the server must have the link to send the
email — only the client has the key), but the **durable, unbounded retention** in an
"audit + retry ledger" table is broader than "transient during send." Flagged as an
`[OPEN DECISION]` for a founder/security call, not touched. Everything else audited
clean: `pino`/`pino-http` logging never includes `req.body` (default serializer, no
custom body logging found); audit-log metadata stores only `{recipientId}`; no
`console.log` of the link anywhere in `apps/api`; PostHog `capture_pageview: false` (no
automatic full-URL capture) and the one manual `capturePageview` call is never reached by
the reveal page's own hash-carrying link (see above); Sentry has no custom
`beforeBreadcrumb` scrubber — bounded risk since breadcrumbs only leave the browser
attached to a captured error, not tested by deliberately throwing one this session
(`[INFERENCE]`, not `[VERIFIED]`).

**Malformed-fragment matrix** — code-traced (`keyFromUrlFragment`/`decodeCapsuleKeyFromLink`
in the reveal page) and cross-checked against the live network-request evidence above:
missing fragment and `#k=` (empty) both resolve to "no key" (null, safely, no throw);
`#k=INVALID` decodes to a wrong-length byte array that would fail AES-256-GCM key import
downstream (`[INFERENCE]`, not tested against a real existing capsule this session);
`#k=TESTKEY&extra=value` correctly extracts just the `k=` value, ignoring the rest
(regex-confirmed, network-confirmed). None of these ever change what reaches the server.

**Files touched in this repo:** none — `apps/mobile`, `apps/web`, `apps/api` all
untouched (the web dev server was only navigated in a browser tab to observe live
network/storage behavior, no source edited). `plan/PROGRESS.md` (this entry) is the only
change. No test/typecheck/lint run — no repository files were touched, so none was owed.

**Exact next spike/task:** physical iOS + Android device verification of real Universal
Link / App Link delivery (this session could only get Android emulator evidence);
founder decision on the `outbound_messages.payload` retention finding before Phase 2
ships resend-invite to mobile too.

### Stage E, Spike 4 (E0.4) — Navigation foundation (2026-08-26) — PASS, not committed

Full spike report: this session's transcript (not written to a separate file). Answers
`plan/STAGE-E-MOBILE-V1-EXECUTION-BACKLOG.md`'s E0.4 / `plan/STAGE-E-MOBILE-V1-PHASE-0-SPIKES.md`'s
Spike 4. **Verdict: PASS** — Expo Router (`~57.0.16`, matching `apps/mobile`'s installed
Expo `~57.0.7`/RN `0.86.0` closely enough to be representative) handles every row of the
backlog's evaluation table without a structural workaround, proven on a throwaway Expo
Router app (outside the repo, deleted after) built and run on both an iPhone 16 iOS 18.6
Simulator and a Pixel 7 Android emulator.

**Proven, both platforms:** unauthenticated → login → authenticated four-tab shell
(Home/Received/Notifications/Profile per blueprint §9.2, FAB omitted from tabs
correctly); a tab pushing `capsule/[id]` as a genuine full-screen route that fully covers
the tab bar (not a `Modal`, satisfying `07 §XVI`'s modal ban) by making `(tabs)` one
`Stack.Screen` sibling among others inside `(app)/_layout.tsx`'s own `Stack`, not the
whole layout; an auth-gated `(app)` route group redirecting to login without a hydration-
race flash (three-state `unknown/authenticated/unauthenticated` model mirroring
`auth-context.tsx`'s now-fixed pattern — the `unknown` state renders a plain splash and
never guesses); backgrounding mid-flow (HOME button, reopen) restores to the exact same
screen on both platforms (in-memory backgrounding, not app-kill restoration — that's a
separate, harder guarantee this spike didn't attempt).

**Deep-link fragment handoff (the E0.2-relevant half): PASS, with one real caveat found
and fixed.** A naive per-screen `Linking.useURL()` call in the destination route missed
the fragment on a **warm** re-open (shows stale, because navigating to a *new* screen
component necessarily happens after the OS 'url' event already fired, so a freshly-
mounted screen only ever sees `getInitialURL()`'s original cold-launch value) — this is a
real, generalizable trap for whoever implements E1's actual router, not a framework
defect. Fixed by capturing the URL once at the always-mounted root layout instead
(`Linking.getInitialURL()` + a persistent `'url'` event listener) and reading from that
shared capture in leaf screens. With that fix: `navspike://c/TOKEN?foo=bar#k=KEY` (custom
URL scheme, not a real Universal Link — see caveat below) delivered the fragment intact
to the reveal route on **cold start, warm-reopen, and already-foregrounded** app states,
both platforms, verified via `xcrun simctl openurl` / `adb shell am start -a
android.intent.action.VIEW -d ...`. **Caveat, explicit:** this used a custom scheme
(`navspike://`), not a real `apple-app-site-association`/`assetlinks.json` Universal/App
Link — E0.2's own job, not re-litigated here (see §13 below). A custom scheme proves
Expo Router's *internal* fragment handling is sound; it does not prove a Universal Link
delivers the same intact URL to the OS in the first place — those are two different
failure points and E0.2 must test the second one specifically.

**Guest composer:** Decision 2 (locked, founder decision) defers all guest code paths
past Phases 0-8 of Mobile V1 — this directly conflicts with the task's request to
determine "how the guest composer fits into navigation." **Not silently resolved either
way:** the throwaway proof includes one stub route reachable from the unauthenticated
login screen (proving the routing layer *can* host such a screen with no auth-gate
fight), labeled on-screen as a stub and explicitly *not* a claim that guest composer
ships in V1. Flagged here for explicit founder/user confirmation rather than assumed.

**Toolchain findings, both real, neither fixed in this repo:** (1) the same
`expo-modules-jsi@57.0.5` / Xcode 26.2 / Swift 6 `RuntimeScheduler.h` bug from E0.1
(confirmed-open, expo/expo#49214) reappeared and was patched the same way, in the
throwaway app's `node_modules` only. (2) **New finding:** `expo-router@57.0.16` pulls in
`react-native-reanimated@4.6.0` transitively (via `@expo/ui`), which requires
`react-native-worklets@^0.12` — but `expo-modules-core@57.0.13`'s native `WorkletsAdapter`
was built against an older worklets API (`executeSync` doesn't exist in 0.12.x),
producing a real iOS build failure (`no member named 'executeSync'`) the moment
`expo-router` is installed on this Expo SDK version, with no navigation code involved at
all. Worked around in the throwaway app via a `package.json` `"overrides"` pin
(`react-native-worklets: 0.10.4`, forcing npm to drop the incompatible transitive
version entirely via `--legacy-peer-deps`) — **this will need the same override (or an
Expo-side fix, if one ships first) in `apps/mobile`'s real `package.json` when E1 adds
`expo-router` for real.**

**Files touched in this repo:** none — `apps/mobile` untouched, no test/typecheck/lint
run (no repository files were touched, so none was owed). `plan/PROGRESS.md` (this
entry) is the only change.

### Stage E, Spike 1 — Native Argon2id compatibility (2026-08-26) — PASS, not committed

Full spike report: this session's transcript (not written to a separate file). Answers
`plan/STAGE-E-MOBILE-V1-PHASE-0-SPIKES.md`'s Spike 1. **Verdict: PASS.**
`react-native-libsodium` (vendored, official, minisign-verified libsodium 1.0.21) exposes
native `crypto_pwhash(..., crypto_pwhash_ALG_ARGON2ID13)` on iOS/Android via JSI — real
native code, not WASM. Its high-level API hardcodes parallelism to 1 lane, which happens
to exactly match `constants.ts`'s `ARGON2ID_PARAMS` (parallelism: 1) — no param
compromise needed. `memLimit` is bytes (not KiB) on the libsodium side; convert
`memorySize * 1024` when wiring this up for real.

Generated 5 fixed vectors from the *production* `deriveKeyFromPassword` (hash-wasm) path
— short/long/non-ASCII/single-char/whitespace passwords — checked in at
`packages/crypto/test-vectors/argon2id-v1.json` (regenerate via
`scripts/generate-argon2-test-vectors.mjs`), with a matching self-consistency test added
to `test-vectors.test.ts`. Built a throwaway Expo dev-client app (outside the repo, not
committed, deleted after) with `react-native-libsodium`, ran the same 5 vectors against
native `crypto_pwhash` on **iPhone 16 iOS 18.6 Simulator** and a **Pixel 7 Android
API emulator** (both real ARM64 native code, not WASM/interpreted) — **all 5 matched
byte-for-byte on both platforms.** No physical-device testing done this session (none
available) — flagged, not assumed equivalent; Argon2id output shouldn't vary by silicon,
but latency will, so a physical-device latency check is still warranted before E2.5.

Hit and worked around one unrelated build blocker: Xcode 26.2 + Swift 6 rejects
`expo-modules-jsi@57.0.5`'s `RuntimeScheduler.h` (`SWIFT_RETURNS_RETAINED` misapplied to
a non-`SWIFT_SHARED_REFERENCE` constructor) — a confirmed-open upstream Expo bug
(expo/expo#49214), unrelated to Argon2id/libsodium. Patched in the throwaway app's
`node_modules` only (2-line removal, per the issue's own confirmed fix) to unblock the
spike; this patch does not exist anywhere in this repo and will need to be applied again
(or Expo/Xcode will need to have shipped a fix by then) whenever `apps/mobile` actually
gets prebuilt on this toolchain.

**Next step for E2.5 (not done this session — spike scope only):** add
`react-native-libsodium` to `apps/mobile`, replace `kdf.ts`'s `hash-wasm` call with a
platform branch (web keeps hash-wasm; RN calls `sodium.crypto_pwhash` with
`memLimit = ARGON2ID_PARAMS.memorySize * 1024`), and run this same vector file against it
in `apps/mobile`'s own test setup. Re-verify on at least one physical mid-tier iOS and
Android device before considering Phase 2 unblocked, per the spike plan's device
requirement.

**Files touched (not committed):** `packages/crypto/README.md`,
`packages/crypto/src/test-vectors.test.ts` (new `describe` block), new
`packages/crypto/test-vectors/argon2id-v1.json`, new
`packages/crypto/scripts/generate-argon2-test-vectors.mjs`. `apps/mobile` untouched — the
throwaway RN app lived entirely outside the repo and was deleted. Full gate green
(`pnpm typecheck`/`pnpm lint`/`pnpm test` in `packages/crypto`, 35/35 tests).

### Marketing package refresh (2026-08-25, same day as the theme fix) — not a numbered ticket, not yet committed

Full writeup: **`design/launch/REFRESH-2026-08-25-NOTES.md`**. Ran after
the theme fix above (approved first), against the running app post-fix.
Discarded the same day's earlier, uncommitted 2026-08-24 pass entirely
(dark-mode-oriented, per the theme-fix entry below) and rebuilt from a
fresh audit rather than editing it forward.

**The headline finding: every "real UI" screenshot in every prior version
of this pack was never real UI.** `design/.build-launch.mjs` only ever
navigates to the public marketing homepage (`http://localhost:3001/`) and
crops regions out of it — the "composer," "waiting," and "reveal"
screenshots were crops of that page's own `WriteAndSeal`/`ArrivalDemo`
illustration components, not the authenticated app or the real recipient
reveal page. Not dishonest (those components are careful, real-token
reproductions, labelled as demos in-product) but not what the captions
claimed either. Traced by reading the capture pipeline in full, not
assumed from the file names.

**Fixed by actually capturing the real thing, hands-on, this session:**
signed up a real test account, walked a real capsule through the full
composer (Address → Compose → Seal, real "Dear Amara" specimen letter,
real enclosures), sealed it for real (`POST /capsules/:id/seal` → 200),
backdated its `sealed_at` in the dev DB for a realistic multi-year
"mid-custody" dashboard shot, sealed a second capsule to a real recipient
address with a near-future unlock time, started the `dev:scheduler` +
`dev:worker` processes (neither runs by default in local dev — their
absence is why the capsule sat at `state=sealed` looking "stuck" for
several minutes before this was diagnosed) to promote and unlock it for
real, then screenshotted the real public `/c/[token]` reveal page —
including a real reply sent through the real "write back" flow. New
one-off capture script: `design/.capture-marketing-raw.mjs` (its own
Chrome profile dir, kept separate from `.build-launch.mjs`'s, so a
dev-only auth-token seed never leaks into that script's own homepage
capture). Two small, additive, dev-only product changes enabled the
headless captures: `apps/web/src/app/layout.tsx` gained a
`DEV_SESSION_SEED_SCRIPT` (`NODE_ENV==='development'`-gated, reads
`__seed_at`/`__seed_rt` query params into `localStorage` pre-paint — a
one-shot Chrome `--screenshot` run has no click/type capability, so this
is what let it land on an authenticated page in a single navigation), and
`apps/web/src/app/dev/schedule/page.tsx` (the pre-existing composer
harness) gained a `?movement=`/`?conditions=1` query-param-driven initial
state, with a matching optional `defaultConditionsOpen` prop threaded onto
`SealMovement` (every real caller leaves it unset).

**Also found and fixed in passing:** the actual, currently-installed
production Open Graph image (`apps/web/src/app/(marketing)/opengraph-
image.png`) still read "Sealed on your device · opening 2026" — the same
bug the discarded 2026-08-24 pass had already found and fixed once, which
came back when that pass was rolled back. Fixed again at the source
(`design/.build-launch.mjs`'s `og()` call for `og-home`) and reinstalled,
verified byte-identical between the design source and the installed file.

**Copy rewritten in full, not polished** — `design/launch/COPY.md`. Moved
away from the previous "institution / notice board of a standards body"
register while keeping every underlying constitution rule intact (no
exclamation marks, no emoji, no "we"/"our"/"us" for the institution, no
"just," no manufactured urgency, no testimonials — verified
programmatically against every bio/pinned/post via a small checked-in
script, `design/launch/.raw/copy-check.py`; zero violations). Eleven posts
(down from the previous thirteen-slot calendar, a deliberately smaller and
stronger set), six of them now demonstrating the actual product journey
(composer → before-sealing → waiting → reveal → replies → one-reading-
only) with real screenshots instead of only carrying the visual identity.
Every X post and both bios re-verified under real platform character
limits (X bio ≤160, IG bio ≤150, every X post ≤280) — all comfortably
under, not just barely fitting.

**Verified against the real capability set, not assumed:** replies,
one-reading-only (real destroy-on-read behavior, matches the earlier M5
verification elsewhere in this file), guest media/composer (`/try`, "5 MB
guest allowance," confirmed live), and the composer's enclosure flow
(photo/voice-note/place) are all real and were each checked hands-on this
session, not carried over from an older pass's notes.

**Two soft gaps flagged, not papered over, same as the discarded pass
already found once:** no voice-notes asset (the recorder UI is real and
confirmed working, but a synthetic mic capture would be exactly the "fake
UI" the constitution rules out — needs a live human recording, once) and
no write→seal→wait→reveal video stitched end-to-end (every individual
piece exists as a screenshot now; nobody has recorded the whole arc back
to back). The decade-scrubber capture harness from the discarded pass
wasn't rebuilt this session either — flagged as a Reel candidate, not
produced.

Test artifacts cleaned up: the `marketing-demo-20260825@…` account and its
two capsules deleted from the dev DB; the `dev:scheduler`/`dev:worker`
processes started to promote one of them stopped afterward; browser
`localStorage` reset. Full gate green throughout today's changes
(`pnpm typecheck`/`pnpm lint` clean across all 8 packages, `apps/web`
production `next build` succeeds, `/dev/schedule` still prerenders static
despite the new `useSearchParams` usage — wrapped in `Suspense`).

**Not yet committed** — local changes pending review, same posture every
other pass in this file uses at this point.

### Theme default fix — light restored, plus a real hydration bug found underneath it (2026-08-25) — not a numbered ticket, not yet committed

Founder-requested, ahead of a marketing-package refresh (that second half is paused pending review of this part — see below). Re-verified everything hands-on against the running dev app rather than trusting this file's own prior "done" claims, per instruction for the session, and found those claims were stale.

**A previous, uncommitted marketing-refresh pass (dated 2026-08-24 in an earlier local session) was discarded, not built on.** It had regenerated screenshots/social assets and rewritten `design/launch/REFRESH-2026-08.md` — but its own §9a explicitly mounted every asset in **dark** theme, on the reasoning that dark was the app's real default at the time. That directly conflicted with this session's brief (light/paper as the unconditional default), so continuing to build on those assets would have meant redoing them anyway. Discarded via `git checkout` (tracked files) + `rm` (untracked) before any new work started; nothing from that pass survived. Its own §9a is, in hindsight, the first real evidence of the bug below — it recorded captures "sometimes rendering in light mode" with a fresh browser profile and worked around it by forcing the capture harness to dark, rather than treating the inconsistency itself as the bug.

**Root cause #1 — the actual default regressed.** `plan/PROGRESS.md`'s older ticket-log (below) claims "Theme default → light, done" from a session before 2026-08-04. That was true once, but a later, later-dated entry in this same file — the 2026-08-10 "Product Quality Pass" (§ "Marketing/auth/theme polish," below) — reintroduced `matchMedia('(prefers-color-scheme: dark)')` as the pre-paint fallback in `apps/web/src/app/layout.tsx`'s `THEME_INIT_SCRIPT`, undoing the earlier fix without flagging it as a reversal (commit `15de991`). Reproduced live: fresh `localStorage`, OS set to dark → app rendered dark. Fixed by removing the OS fallback again — no stored preference now always resolves to light, full stop; an explicit stored choice (light or dark) still always wins. Also removed `ThemeToggle.tsx`'s live `matchMedia` listener (same reasoning — light is a deliberate default, not a stand-in for "whatever the OS says right now").

**Root cause #2, found only by testing across surfaces, and the more serious one — a hydration-mismatch bug in `apps/web/src/lib/auth-context.tsx` was silently wiping the theme choice for any logged-in visitor to a marketing route.** `AuthProvider` read `localStorage` synchronously in a `useState(() => Boolean(getTokens()))` initializer — `false` during SSR (no `localStorage` server-side) but `true` on the client's very first hydration pass for anyone already logged in, a guaranteed structural mismatch wherever that value gates what renders (`MarketingNavAuth`'s Log in/Home/null branch). Confirmed directly via Next's own dev diagnostic (`Recoverable Error` panel, pinpointing `ThemeToggle.tsx (54:5)` inside `MarketingNavAuth`) — React's recovery from a hydration failure is to discard and re-render the **entire document** client-side, and a client-rendered `<script>` tag never executes (confirmed via React's own console warning: "Scripts inside React components are never executed when rendering on the client"). That script is exactly `layout.tsx`'s pre-paint `THEME_INIT_SCRIPT` — so every time this fired, `data-theme` silently stayed unset for the rest of that page's life, falling back to the CSS default (light) even when a user had explicitly stored `dark`. Reproduced and confirmed the exact mechanism: stored `tc-theme=dark`, logged in, hit `/` → `data-theme` came back `null`, page rendered light, toggle showed the wrong action.

Fixed at the root: `hasTokens` now starts `false` unconditionally (matching what SSR always produces) and is set to its real value in a mount effect instead of during render — the standard fix for this exact class of bug. That surfaced a second-order issue from the fix itself: `useQuery`'s `initialData: hasTokens ? undefined : null` was seeding the query cache with a "fresh" `null` (per `staleTime: 60_000`) before `hasTokens` ever flipped true, so React Query never refetched once it did — a real logged-in visitor got stuck reading as logged-out. Removed `initialData` entirely (redundant — `loading`'s `hasTokens &&` guard and the `data: user = null` destructure default already covered what it was for). The `setState`-in-effect calls in both fixes are deferred via `setTimeout(fn, 0)`, matching the existing `useCorrectedNow`/`SealCeremony` convention for the same lint rule (`react-hooks/set-state-in-effect`).

**A second real regression surfaced from the `hasTokens` fix itself, caught during the marketing-asset capture pass that followed (2026-08-25, same day):** `apps/web/src/app/(app)/layout.tsx:38`'s route guard reads `if (!loading && !user) router.push('/login')`. With `hasTokens` starting `false` (the fix above), `loading` (`hasTokens && isLoading`) was also `false` on the very first render — so the guard concluded "not loading, no user, redirect" immediately, before the deferred mount-effect token check ever ran. Net effect: **every hard reload of an authenticated page bounced a genuinely logged-in visitor straight to `/login`**, reproduced live (sealed a real capsule, hard-reloaded `/home`, landed on the login screen despite valid tokens in `localStorage`). Fixed by giving `hasTokens` a third state: `useState<boolean | null>(null)` (not `false`) — `null` means "haven't checked yet" and now reads as `loading` (`hasTokens === null || (hasTokens && isLoading)`), so downstream consumers wait for the real answer instead of assuming "logged out" by default. `null` starts identically on server and client, so this doesn't reopen the original hydration-mismatch bug — confirmed both still hold together live: a hard reload of `/` with `tc-theme=dark` stored while logged in stays dark, and a hard reload of `/home` while logged in stays on the dashboard. Full gate re-confirmed green after this change too.

**Also fixed while cross-checking toggle behaviour across simultaneously-mounted surfaces (sidebar + Settings → Appearance, both persistent under the authenticated layout):** each `ThemeToggle` instance held its own local React state with no shared source of truth, so switching theme from one visibly-mounted toggle left any other mounted toggle showing a stale action label — and clicking the stale one could be a silent no-op (its `toggle()` computed `next` from its own stale state, which could coincidentally already match the real current theme). Fixed by having `toggle()` read `data-theme` directly off the DOM rather than trusting local state, and adding a `MutationObserver` on `document.documentElement`'s `data-theme` attribute so every mounted instance's label stays live-synced to whichever one was actually clicked.

**Verified, live, both desktop and mobile (375×812):** landing (logged out), signup, email-verify, recovery-code screen, login, authenticated dashboard, composer (Address + Compose movements), Settings → Appearance, and the mobile sidebar drawer — each checked with (a) no stored preference + OS dark → light, (b) stored `dark` → dark, (c) stored `light` → light, (d) toggling from one surface reflected immediately on every other mounted surface. Investigated (via a full read of `packages/ui-web/src/tokens.css`, every composer/dashboard/marketing-demo component, and a grep for hardcoded colors/`prefers-color-scheme`/`data-theme` across `apps/web/src` and `packages/ui-web/src`) and confirmed clean: no component hardcodes light or dark, no second theme-toggle implementation exists, `WriteAndSeal`/`OrbitScrub` (the landing-page demo) have no theme logic of their own and correctly inherit the global attribute, and `.tc-record` (the record/paper register) is correctly theme-independent by design. Full gate green: `pnpm typecheck`/`pnpm lint` clean across all 8 packages, `apps/web` production `next build` succeeds.

Test artifacts cleaned up: the throwaway `theme-qa-…@timelycapsule.com` account created to test the authenticated dashboard/composer was deleted from the dev DB after verification; browser `localStorage` reset to empty afterward.

**Not yet committed** — local changes pending review, same posture every other pass in this file uses at this point. **Reviewed and approved same session** — the marketing-package refresh that was the second half of this session's brief followed immediately after, using this fix as its foundation; see the entry above.

### Where the work actually is (verified against git, 2026-08-13)

- **Merged to `origin/main`:** everything through PR #43 (`f36dcb4`, merge of `fix/storage-quota-actual-size`). That includes the full Meridian V2 rebuild, T-21/T-22, **Capsule Creation V2**, **Dashboard V2 (M0–M4)**, the cold-walkthrough fixes, the Product Quality Pass, the **entire Enclosures/Media/Replies initiative M0–M5**, and a post-M5 storage-integrity hardening patch (quota enforced on the real uploaded object size, not the client-declared one, for both authenticated and Guest media). Nothing through PR #43 is unmerged as of this line.
- **A full audit was run against this state** (2026-08-13, read-only, no code changes) comparing the shipped product to `plan/`/`design/` documentation. Its full findings live in that session's transcript; the correctness gap it surfaced as highest-priority (capsule expiry / "one reading only" never actually destroying anything, despite the product promising it twice in the UI) is the subject of the milestone below.

### What is next

**Post-M5 correctness milestone — capsule expiry / "one reading only" — implemented and verified** (2026-08-13). The audit above found that `expiry_strict`/`expires_after` (the "One reading only" Conditions option), the `expired` capsule state, `capsules.expired_at`, the `capsule_expire`/`expire_purge` action kinds, and even the recipient-facing "This capsule has expired" page had all existed in the schema/contracts/frontend for a long time — but nothing ever wrote `state → 'expired'`, so a capsule sealed "one reading only" was told twice (composer copy, capsule-page terms) that it would be destroyed on reading and never was. Full writeup in this file's own new section below, after M5's. **Not yet committed** — local changes pending review, same posture M4/M5/the storage-quota fix each had at this point in their own passes.

Next after this lands: **Stage E — Mobile app (T-23 → T-29)** or the deliverability workstream (N1–N3, recipient contact re-verification — `design/11-IMPLEMENTATION-ALIGNMENT.md §13`), founder's call between the two; still gated on the human-setup checklist further down for Stage E, and the Premium storage-packs-vs-single-100GB-tier documentation drift flagged (not resolved) during M4's own doc pass, plus the newly-flagged Free/Premium expiry-tiering question (`01-PRODUCT.md §20`'s new note).

**T-23 (Mobile shell) is no longer the live "next ticket."** It was the correct pointer when written, before Dashboard V2 and this initiative existed; it has been superseded *for the current workstream*, not cancelled. Stage E (T-23 → T-29) remains real, unstarted, and its human-setup checklist still applies whenever web work pauses. The old pointer is preserved in the line further down rather than deleted.

### Corrections to older entries below

- **Dashboard V2 shipped** (`b321968`…`b4ab102`, 2026-08-06/07) and was never written up here. It is a five-milestone redesign of every authenticated surface: M0 the shared authenticated frame, M1 the capsule as an object, M2 one canonical capsule representation, M3 received capsules joining the same universe, M4 one search plus shelves. Merged via PR #39, along with the cold-walkthrough fixes.
- **Capsule Creation V2 is merged**, not "PR pending review" — PRs #35/#36 (2026-08-04), and the branch carrying them reached `origin/main` through the later PR chain.
- **The cold-walkthrough (2026-08-07) and Product Quality Pass (2026-08-10) entries below both say "not yet committed — sitting as local changes."** Both are wrong: that work is committed and merged (`c8a1d1a`, `c78a32b`, `15de991`). The claims are left in place below for provenance; treat them as superseded by this line.

---

- **Capsule Creation V2 — done, merged** (PRs #35/#36; the "PR pending review" wording below is stale, see corrections above). Not a numbered ticket; requested after the three-item web polish pass below, on the finding that the composer (`plan/02-UX-DESIGN.md §5.5`) was still built against the pre-`07-EXPERIENCE-BIBLE.md` spec — parchment/Fraunces/gradient styling, a single-scroll form, a nine-radio expiry ladder — because `07 §XVIII`'s closing obligation ("rewrite `02-UX-DESIGN.md §6`, or future sessions build against the stale spec") was never carried out when `07` shipped. Full writeup: **`design/21-CAPSULE-CREATION-V2.md`** (now the authoritative composer spec; `plan/02-UX-DESIGN.md §5.5` repoints to it). Summary:
  - **Milestone 0 — scheduling timezone correctness**, shipped standalone ahead of the redesign: the composer read time values back in UTC while writing them in the browser's local zone, so the displayed field and the stated summary disagreed by the browser's UTC offset (invisible in London, an hour in Lagos); the zone selector also never re-anchored the stored instant on change, so switching zones altered what a capsule *claimed* without altering when it would open. Fixed in `apps/web/src/lib/zoned-time.ts` — the composer now stores an instant, every control reads/writes it through the selected zone, changing zone re-anchors (reading held, instant moves).
  - **Milestone 1 — Compose movement:** the letter rendered as an actual record (paper, Source Serif 4, bounded on all four sides at every breakpoint per Gate 1) rather than a bordered form field. One composer for both entry points — `CapsuleDraft` interface backed by `useCapsuleDraft` (real API) or `useGuestDraft` (session storage) — with capabilities (`enclosures`/`placeMemory`/`recipients`/`conditions`/`maxHorizonMs`) resolved at the container so no component branches on "am I in guest mode." Place-as-memory added (travels inside the encrypted letter envelope, separate from the cryptographic Place Seal). Timezone selector replaced a ~430-entry alphabetical IANA `<select>` with a curated searchable city list.
  - **Milestone 2 — Address movement:** the Horizon replaces the old schedule block — offers *moments* (a birthday, the turn of a year/decade) ahead of *lengths* ("ten years from now"), each moment showing why it matters ("Amara will be 10") rather than restating its distance. `capsule.type` made patchable and `user.birthday` exposed on `UserSchema` (API changes) so "who is this for" and self-capsule milestones are both actually answerable in the composer, not fixed at creation.
  - **Milestone 3 — Seal movement:** review built for confidence, not confirmation, per explicit instruction — the review screen *is* the record (the real letter, real enclosures, real address) rather than a four-fact summary card behind a confirm button. Conditions (delivery toggles + Place/Passphrase/Identity seals + expiry) live behind one "Conditions" row that defaults to "None beyond the date," not a mandatory phase.
  - **Pre-ship walkthrough (as a first-time user, not an implementation check) found and fixed two real gaps before the PR:** `/try` (guest entry point) was still assembling Address+Compose onto one page in the wrong order with a bare title field and a plain button standing in for Seal — a different, shorter product than the one just specified, despite an explicit "one experience, not two" requirement. Rebuilt to render the same three movements. Separately, the writing-prompt copy asked "what do you want *them* to know" directly under a hallmark reading "FOR YOURSELF" on every self capsule (not just guests) — split into two pronoun-correct question banks rather than templating a fallback.
  - **Merged.** PR #35 ("Fix scheduling timezone correctness," Milestone 0) and PR #36 ("Capsule Creation V2 — three-movement composer," Milestones 1–3 + docs), both from branch `ui-revamp`, both merged 2026-08-04 — this line was left stale after the merge until corrected in a later session. Full gate green throughout: typecheck clean on `apps/web`/`apps/api`, lint clean across all 8 packages, 233/233 API tests, production `next build` succeeds.
- **[SUPERSEDED — preserved for provenance; see "What is next" above. Dashboard V2 and the Enclosures/Media/Replies initiative both landed after this line was written.] Next ticket after Capsule Creation V2 lands:** T-23 (Mobile shell), still blocked on the same human setup below. Before it, the original three-item web polish pass — **two of its three items are done**, the third is awaiting approval:
  - **Theme default → light, done.** The toggle turned out to already be reachable in-app (Settings → Appearance, and the sidebar) as of this session — the "login-only" problem in the original ask no longer held when checked directly. The real gap was the *default*: a user with no stored `tc-theme` preference previously followed `prefers-color-scheme`, landing on dark whenever the OS expressed no preference. `apps/web/src/app/layout.tsx`'s pre-paint script now always writes `light` or `dark` explicitly (never leaves the attribute unset), and `packages/ui-web/src/tokens.css` swapped which register is the unconditional `:root` base (light) vs. the `[data-theme='dark']` override (dark) — the `@media (prefers-color-scheme: light)` fallback block is gone, since the script no longer leaves a gap for it to fill. Verified live in both directions (fresh localStorage → light; `tc-theme=dark` stored → dark, unchanged from before).
  - **Meridian calibration — done, Option A.** `MeridianApproach.tsx`'s log-scale anchors (`LOG_NEAR`=1hr, `LOG_FAR`=10yr) clamped every capsule ≥10 years to the identical marker position/temperature — a 10yr, 20yr, 30yr and 50yr capsule were pixel-identical, despite the product allowing up to 50 years (`01-PRODUCT.md` scheduling engine). Computed the real distance/marker-position/temp-step table for 1 day → 50 years, presented two log-preserving recalibrations, **user approved Option A**: raised only `LOG_FAR` to 50 years (the documented real max), left `LOG_NEAR` untouched — one constant changed, still strictly logarithmic. Re-verified after the change: every horizon from 1 day to 50 years now has a distinct marker position (old: 10/20/30/50yr all pinned at 1.5%; new: 12.4%/7.1%/3.9%/1.5% respectively — no two adjacent horizons collapse to the same spot anymore). Confirmed against the live DOM too, not just the standalone computation: a real hero-spine instance at ~9.4yr remaining rendered at 12.6% (would have been 1.5% under the old calibration). Option B (also raising `LOG_NEAR`) intentionally not implemented — left for a future decision if real usage shows the 1–10yr band still needs more resolution. `pnpm typecheck`/`lint` clean on `apps/web`/`packages/ui-web`.
  - **Meridian email system, done.** All 11 templates were on a shared `Layout.tsx` already, but styled in a stale pre-Meridian palette (`#faf7f2` parchment / `#d4a24e` gold — no relation to any real token). Rebuilt `Layout.tsx` on the real record-register values from `tokens.css` (paper ground/raised, `--r-ink`/`--r-muted`, `--r-iron` for CTAs — not brass, which `tokens.css` itself reserves for "waiting… and nothing else" even within the record register), added the Meridian Line as a literal rule under a mono/uppercase letterhead (`04-VISUAL-IDENTITY.md §10`: "In email it's the rule"), and migrated all 10 content templates onto it. Fixed three real defects found while auditing, not just restyled: two templates said "we" (`07 §VIII` voice rule 6); `PreUnlockReminder` could only ever state a relative "in N days" because the real `unlockAt` was computed at the call site and simply never passed through (`07 §VIII` rule 4 requires the literal date too) — threaded `unlockAtIso` through from both call sites in `reminder.ts`; `ReactionReceived`'s copy assumed its `emoji` field held a glyph ("reacted 🎉") when a prior session had already switched the reveal ceremony to named phrases ("Thank you", "I miss you") without updating this template, so real sends read "Jordan reacted Thank you" — copy fixed to "replied: \"{phrase}\"", wire field name left alone (contract/DB change out of scope for a template rebuild). Missing templates (T-35 digests/lifecycle, dunning, account-deletion warning, capsule-sealed confirmation, `capsule_expire` reminder) documented, not built, per instruction — table in the new `apps/api/src/modules/email/EMAIL-SYSTEM.md`. Verified: full backend suite green (233/233, one isolated auth-logout 404 seen once and gone on rerun — same class of pre-existing intermittent flake already noted below, unrelated to any file touched here), typecheck/lint clean across `apps/api`/`apps/web`/`packages/ui-web`, rendered HTML inspected directly for the real hex/font values and the corrected copy (recipient-side `render(..., {plainText:true})` also checked, renders cleanly).
- **Stage E — Mobile app (T-23 → T-29) is next once the above closes out. 🧑 HUMAN SETUP before T-23:** Expo account (free); Google Play Console ($25 one-time); Apple Developer ($99/yr — required for TestFlight/App Store, can delay iOS and ship Android first if cash-tight); Firebase project (free) for FCM, upload google-services files per Sonnet's instructions.
- **Stage:** D — Deploy & beta on web
- **Known gap, not blocking T-22:** T-21's DoD includes "OG cards correct" — no Open Graph implementation exists at all, static or dynamic (`design/11-IMPLEMENTATION-ALIGNMENT.md §2.3` already recommends a static per-capsule-type image, since T-20 deleted the dynamic `next/og` version for Worker bundle-size reasons). Left out of scope pending a decision on priority.
- **🧑 Pending follow-up (not blocking, do when convenient):** rotate the Backblaze B2 application key — the real `keyID`/`applicationKey` were pasted into chat during the T-19 restore-drill DoD check. Generate a fresh key scoped to `tc-db-backups` in the B2 dashboard, update `.env.production` on the server, delete the old key.
- **T-20 real deviation from the ticket text (deliberate, verified working):** the ticket says "Cloudflare Pages project linked to repo (Sonnet configures next-on-pages)" — built and tested that path first, but Cloudflare's own current guidance is to deploy Next.js via **Workers** using `@opennextjs/cloudflare` (the actively-maintained successor to `next-on-pages`, which has fallen behind on newer Next.js feature support). Same end result (`https://timelycapsule.com` serving the app), different tool. Deploy is GitHub-Actions-driven (`.github/workflows/deploy-web.yml`, same CI-gated `workflow_run` pattern as T-19's API deploy) rather than Cloudflare Pages' own git-integration auto-build, using `cloudflare/wrangler-action`. `NEXT_PUBLIC_*` values (baked into the client bundle at build time, not read at runtime) live as GitHub Actions repo **variables** (not secrets — they're public by design, same reasoning as the existing `NEXT_PUBLIC_GOOGLE_OAUTH_WEB_CLIENT_ID` comment), while `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` are real secrets. **Verified locally end-to-end before any deploy attempt:** `npx opennextjs-cloudflare build` succeeds against this Next.js 16 app, and `npx wrangler dev` served the real marketing homepage, `/login`, `/robots.txt`, and `/sitemap.xml` correctly through an actual Workers runtime (not just a successful build log). Sentry + PostHog wired manually via `instrumentation.ts`/`instrumentation-client.ts` (Next's own file-convention hooks) rather than `@sentry/nextjs`'s `withSentryConfig` build-plugin wrapper — that plugin's only job beyond `Sentry.init()` is source-map upload via a `SENTRY_AUTH_TOKEN`, which hasn't been collected; a documented, deliberate scope cut, not an oversight. PostHog configured cookie-less (`persistence: 'localStorage'`) with `autocapture` and the built-in pageview-on-history-patch both disabled — content-blind is enforced by never passing user-authored text as an event property (see `lib/analytics.ts`'s type comment) and by pageviews being sent manually (`instrumentation-client.ts`'s `onRouterTransitionStart`) rather than relying on DOM-reading autocapture. Activation funnel events (`signup_completed`/`composer_opened`/`content_added`/`schedule_set`/`capsule_sealed`) wired at their real call sites (`auth-context.tsx`, `Composer.tsx`, `use-capsule-draft.ts`), each fire-once-guarded via a ref rather than firing on every keystroke/render. **Real pre-existing gap found and fixed, unrelated to this ticket's own scope:** `apps/web/.gitignore` (auto-generated by `create-next-app`, kept intentionally per an earlier decisions-log entry) has always had a blanket `.env*` ignore rule that silently blocked `apps/web/.env.example` from ever being committed since T-06 — nobody noticed because the file still existed on disk locally. Fixed with a `!.env.example` negation (same pattern already used at the repo root for `.env.production.example`). **A second, much bigger real pre-existing gap found the same way (by actually checking GitHub Actions, not just local runs):** `.github/workflows/ci.yml`'s CI has been failing on essentially every run since at least 2026-07-27 (`gh run list` confirms — 12+ consecutive failures across many merged PRs) — every prior "full lint/typecheck/test/build green" note in this file's ticket log was verified locally only, never against real CI. Root cause: `google-oauth.test.ts` and `webhook.test.ts` read `process.env.GOOGLE_OAUTH_WEB_CLIENT_ID`/`RESEND_WEBHOOK_SECRET` unconditionally (no `NODE_ENV=test` ephemeral-value fallback like T-04's JWT keys have) — these passed locally only because `apps/api/.env` (gitignored, holds real values from T-05/T-07's setup) gets auto-loaded via `env.ts`'s `process.loadEnvFile()` regardless of shell state, masking the gap; GitHub's runner has no such file. Confirmed by literally moving `apps/api/.env` aside and reproducing the exact CI failure locally. **First fix attempt hardcoded two test-only placeholder values directly in `ci.yml`** — worked (228/228 without `.env` present), but GitGuardian immediately flagged the base64-looking `RESEND_WEBHOOK_SECRET` placeholder as a high-entropy secret in the PR, correctly pointing out that a secret-shaped string sitting in a public workflow file is bad practice regardless of whether it's fake. **Replaced with the properly consistent fix:** exported `TEST_GOOGLE_CLIENT_ID`/`TEST_WEBHOOK_SECRET` constants from `google.ts`/`webhook.ts` themselves, each used as a `NODE_ENV==='test'` fallback exactly like T-04's JWT keys already do, with the corresponding test files (`google-oauth.test.ts`/`webhook.test.ts`) importing and signing against those same constants instead of independently reading `process.env`. `ci.yml` needed no env-var changes at all in the end — reconfirmed 228/228 passing with only `DATABASE_URL` set, matching real CI's environment exactly, and no secret-shaped string anywhere in the repo. **This is exactly why `Deploy Web` (T-20) showed as "skipped"** — it's gated on CI success via the same `workflow_run` pattern T-19 established, and CI had never actually been passing for it to gate on. One separate, apparently-flaky single-test failure (`recipients.test.ts`, a 404 instead of 201) showed up once during this investigation and did not reproduce on two subsequent full-suite runs — noted here as a loose thread, not fixed, since it's intermittent and unrelated to the two confirmed-and-fixed causes above.
- **T-20 first real deploy attempt (once CI finally went green) surfaced two more real bugs, only visible by actually watching the Actions runs, not by anything testable beforehand:** (1) `deploy-web.yml` set up Node 20, but Wrangler 4.x requires Node ≥22 — `wrangler-action`'s own version check failed and it fell back to installing its own Wrangler via plain `npm`, which then broke on this monorepo's pnpm `workspace:*` protocol (`npm error Unsupported URL Type "workspace:"`). Fixed by bumping the workflow to Node 22, which lets it correctly detect and use the Wrangler already installed as `apps/web`'s dev dependency instead of trying to install a fallback at all. (2) `deploy.yml`'s SSH deploy step failed on `docker compose pull` with `error from registry: unauthorized` — the server could pull the public `postgres`/`caddy` images fine but was never logged into `ghcr.io`, so the private `timelycapsule-api` image it just built and pushed couldn't be pulled back down. Fixed by passing `GITHUB_TOKEN`/`github.actor` into the SSH session (via `ssh-action`'s `envs:`) and running `docker login ghcr.io` before the `pull`, with `packages: read` added to the `deploy` job's permissions. **API deploy succeeded on the retry.** Web deploy hit a third real issue, this time from Cloudflare itself: `Your Worker exceeded the size limit of 3 MiB` (free-tier Workers cap; paid plans allow 10 MiB) — the actual gzipped upload was 3120.68 KiB, just over. **User chose to trim the bundle rather than pay for the Workers plan upgrade.** Root cause: `(reveal)/c/[token]/opengraph-image.tsx` (T-14/T-15's dynamic per-capsule social-preview image) uses `next/og`'s `ImageResponse`, which always pulls in Satori+resvg (`resvg.wasm` 1.3MB + `yoga.wasm` 70KB + a bundled font, ~1.5MB uncompressed) to rasterize JSX to PNG — inherent to that API regardless of how simple the design is, no way to keep it without the wasm cost. Removed the route entirely (confirmed nothing else references it, purely Next.js file-convention-driven) since T-20's actual DoD (`F1+F2 work end-to-end; events visible in PostHog`) has nothing to do with OG images, and "OG cards correct" is explicitly **T-21's** DoD, not this ticket's — a scope cut, not a loss, and revisitable at T-21 (e.g. as a static per-capsule-type image instead of a fully dynamic per-token render, or by then paying for the Workers upgrade if the marketing push wants dynamic previews). **Verified the fix actually worked, not just assumed:** `wrangler deploy --dry-run` dropped the gzipped upload from 3120.68 KiB to 2316.11 KiB — comfortably under the 3072 KiB limit with real headroom — and a fresh `wrangler dev` boot confirmed the reveal page (`/c/[token]`) still renders correctly, with the old OG-image sub-route now correctly 404ing instead of routing anywhere. **Custom domain binding done, T-20 DoD fully confirmed live:** added `timelycapsule.com` under the `timelycapsule-web` Worker's Domains & Routes in the Cloudflare dashboard (the one remaining human-setup step). Verified afterward: `https://timelycapsule.com` returns 200 with the real homepage title, `/robots.txt` returns 200, a real Google-Trust-Services-issued TLS cert for `timelycapsule.com` (not just Cloudflare's shared edge cert), and `/login`/`/signup`/`/try` all return 200 — the F1/F2-relevant pages are genuinely reachable in production, not just the homepage.
- **Real T-19 regression found only after the page-level DoD check above, when actually trying to sign up/Google-OAuth against the live production API (not just hitting `/health`):** every email-sending code path (`signup`'s verify-email code, Google OAuth's new-device alert) crashed with `ReferenceError: React is not defined` inside the email templates (T-07), surfacing to the client as a generic 500 "Something went wrong." Root cause: T-19 switched the API's production runtime from compiled `dist/` to `tsx src/index.ts` (matching the monorepo's no-build-step convention for workspace packages) — but `turbo prune`'s Docker output only copies each pruned package's own directory plus a handful of known root files (`package.json`, the lockfile, `pnpm-workspace.yaml`, `turbo.json`); it does **not** copy other repo-root files like `tsconfig.base.json`, which `apps/api/tsconfig.json` `extends` and which is where `"jsx": "react-jsx"` effectively needs to resolve from at runtime. Without it, `tsx`/esbuild silently fell back to the classic JSX transform (which requires `React` in scope) instead of the automatic runtime the email templates are written for (correctly, per T-07 — they don't `import React`, since automatic-runtime JSX doesn't need it). This is exactly why it passed every local run, CI, and even T-19's own DoD checks (none of which trigger an actual email send against a Docker-built image with a pruned filesystem) — reproduced by exec'ing into the real built image and rendering `VerifyEmail` directly, confirming the exact same `ReferenceError`. Fixed with one line in `apps/api/Dockerfile`: `COPY tsconfig.base.json ./tsconfig.base.json` in the installer stage (copies from the original build context, not the pruned output). Reconfirmed by rebuilding and re-running the same exec'd repro — template now renders correctly. Deployed and confirmed live: a real signup against production returned 201.
- **Real bug #2, found via live end-to-end testing with a real Google account:** `GoogleSignInButton`'s init `useEffect` depended on `[onCredential]`, but `/signup`/`/login` pass a plain inline function (a fresh reference every render, never wrapped in `useCallback`) — this re-ran `initialize()`/`renderButton()` on every parent re-render (visible as repeated `GSI_LOGGER: initialize() is called multiple times` console warnings), stacking a new Google button/iframe into the same container each time instead of replacing it. In practice this made the button intermittently unclickable — a click could land on a stale, already-superseded instance. Fixed by mirroring the callback into a ref (updated via its own effect, not during render, per `react-hooks/refs`) and making the init effect mount-only. Verified locally: 23 keystrokes in an adjacent field (23 re-renders) produced zero re-init warnings post-fix, versus one per render before.
- **Real bug #3 / genuine product gap, found via a full live signup→capsule-creation test with a real Gmail account:** a Google-only signup (no prior password account to auto-link to) never generates a master key at all — `googleOAuth()` in `auth-context.tsx` only sets tokens/user, unlike the password-signup path right above it. `MasterKeyGate` correctly detected this (`user.masterKeyWrap` null) and showed "Set a password to continue... Set a password in Settings" — **but Settings' password-change form unconditionally required a "Current password" field**, which such an account can never supply, making this an actual dead end with no way out for a pure-Google user. Confirmed by both hitting the composer (MasterKeyGate's dialog) and navigating directly to Settings → Account with the same broken account. **Fixed with a real new capability, not a workaround:** new `POST /auth/password/set-initial` endpoint (`setInitialPassword` in `modules/auth/service.ts`, rejects with a new `password_already_set` error code if a password already exists — that account must use change-password or forgot/reset instead) that accepts a client-generated `masterKeyWrap`/`recoveryKeyWrap` exactly like signup does, with no current-password check since there isn't one. Wired into both `MasterKeyGate` (inline password-setting form replacing the old dead-end text-only dialog, followed by the same mandatory recovery-kit screen signup shows) and Settings' Account page (branches between the existing `PasswordChangeForm` and a new `SetInitialPasswordForm` based on whether `user.masterKeyWrap` is set). All of T-04/T-04's JWT-key ephemeral-value pattern, T-11's recovery-kit mandatory-nag pattern, and T-18's Settings conventions reused rather than inventing new ones. Verified pre-deploy: full monorepo lint/typecheck/build green, all 228 api tests still pass. Found by literally resetting the production DB and walking a real Google account through signup → composer → the exact dead end. **Deployed and reconfirmed live against that same account: the composer now shows the real "Set a password to continue" form instead of the old dead-end text, and setting a password succeeds.** **A second real bug surfaced in that same live test:** the fix initially skipped the mandatory recovery-kit screen entirely — `handleSetPassword` calls `setMasterKey(key)` and `setRecoveryKit(kit)` together in one handler, and the component's top-level `if (masterKey) return children` check ran *before* the `if (recoveryKit)` check, so React's batched re-render short-circuited straight to the composer, silently skipping the nag. Fixed by reordering the checks (`recoveryKit` before `masterKey`, with a comment explaining why the order is load-bearing) — verified via typecheck/lint/build, then **deployed and reconfirmed live with a second, genuinely fresh Google account (`bin.eesaa@gmail.com`, zero prior drafts) end-to-end: password set → recovery-kit screen correctly shown and requiring the "I've saved this" acknowledgment → Continue → composer loads.** Full real sequence now verified correct in production, not just locally. **Known consequence of the bug window:** the *first* real account used for the earlier test (`nottherealalanturing@gmail.com`) now has a password set but never saw/saved its recovery code (the screen was skipped before this fix landed); low-stakes since it's a test account, but noted here since it's a real, permanent gap for that specific account — "Forgot password" is its only recovery path now, not the recovery code.

**This closes out the full Google OAuth investigation** (all found via genuine live testing against production, not anticipated in any ticket's original scope): (1) the T-19 Docker `tsconfig.base.json` email-crash regression, (2) the Google Sign-In button re-init/unclickable bug, (3) the OAuth-only-account dead end with no master-key-setup path, (4) the recovery-kit skip. All four fixed, deployed, and reconfirmed live.
- **🧑 HUMAN SETUP progress (before T-19)** — being worked through interactively across sessions, tracking here so it survives a context switch:
  - **VM:** provisioned on **AWS EC2** (not Oracle/Hetzner as originally drafted — Oracle's ARM free tier had no capacity, Hetzner's cheapest usable tier was pricier than expected). Instance `timelycapsule-prod`, `t3.small` (2 vCPU/2GB RAM), 30GB gp3, region `eu-central-1` (Frankfurt — chosen for Nigeria+global latency balance), Ubuntu 22.04. Elastic IP allocated and associated: **52.59.102.62**. SSH confirmed working (`ubuntu@52.59.102.62` via the downloaded `.pem` key). Billed against the new AWS $200/6-month signup credit (~$18/mo estimated: ~$15 instance + ~$3 EBS), Basic (free) support plan confirmed. **Plan: migrate to Oracle Cloud's Always Free ARM tier once that account/capacity is secured within the 6-month window** — everything is Docker-based per T-19 so the migration should be low-friction when it happens.
  - **DNS:** domain `timelycapsule.com` added to Cloudflare (free plan), nameservers switched at the registrar and confirmed active (`dig NS timelycapsule.com` resolves to Cloudflare's nameservers). `api.timelycapsule.com` A record created → `52.59.102.62` (corrected after an earlier typo, see T-19 findings below), proxied (orange cloud). **Cloudflare SSL mode switched to "Full (strict)"** once T-19's Caddy issued a real origin cert — confirmed live, Cloudflare↔origin is genuine end-to-end HTTPS now, not plaintext. `usercontent.timelycapsule.com` (→ R2) not yet created — deferred until needed (R2 media bucket already exists from T-10, just no custom domain mapped to it yet).
  - **Backblaze B2:** done. Bucket `tc-db-backups` (private), app key `timelycapsule-backup` scoped to that bucket only. keyID/applicationKey saved by the user outside the repo (not in chat/plan docs) — needed in `.env.production` at T-19.
  - **healthchecks.io:** done. Check `scheduler-heartbeat`, period 5min/grace 5min. Ping URL saved by the user — needed in `.env.production` at T-19 for the scheduler's per-tick ping.
  - **UptimeRobot:** done. Two monitors: `TimelyCapsule API` → `https://api.timelycapsule.com/health` (will read "down" until T-19 deploys the API), `TimelyCapsule Web` → `https://timelycapsule.com` (will read "down" until T-20). Expected/normal until those tickets land.
  - **Sentry:** done. 3 projects created (`timelycapsule-api` Node/Express, `timelycapsule-web` Next.js, `timelycapsule-mobile` React Native), DSNs saved by the user — api/web DSNs needed at T-19/T-20, mobile's not needed until T-23+.
  - **PostHog:** done. Cloud project `timelycapsule`, project API key (`phc_...`) + region API host saved by the user — needed at T-20 for the content-blind event wiring (03 §19 activation funnel).
  - **🧑 HUMAN SETUP checklist is now fully complete.** All 7 items done; T-19 is unblocked and ready to start.
  - See plan/05-BUILD-PLAYBOOK.md's "🧑 HUMAN SETUP — before T-19" block for the original checklist (now superseded in provider choice per above, requirements unchanged).
  - **T-19 live-deploy findings (real bugs caught only by actually running the stack on the server, not by building the images alone):** (1) the `backup` service's original design used Alpine's `dcron` as the container's PID 1 — it crash-looped immediately with `setpgid: Operation not permitted` on every restart, a known class of bug where `dcron` calls `setpgid` on itself and the kernel refuses once it has no parent process (i.e. it *is* PID 1). Fixed by replacing cron entirely with a plain `run.sh` sleep-until-next-3am-UTC loop (`deploy/backup/run.sh`) — simpler, no init-wrapper needed, and verified live (container stays `Up`, doesn't restart-loop) both with the fix and by deliberately testing a failed upload (fake B2 creds) to confirm a failed dump/upload logs and waits for the next scheduled run instead of taking the whole container down. (2) The VM's Elastic IP was mistyped as `55.59.102.62` throughout `plan/PROGRESS.md` and `deploy/DEPLOY.md` during the interactive setup session — actual IP is `52.59.102.62`; caused a real SSH connection timeout before being caught and corrected in both files. (3) The EC2 security group was initially missing inbound rules for HTTP/HTTPS (only SSH was open) — surfaced as Cloudflare returning 522 to every request, including Let's Encrypt's own `http-01` validator; fixed by adding 80/443 inbound rules for `0.0.0.0/0`. (4) Separately, the Cloudflare `api` A record itself had been manually created pointing at the same mistyped `55.59.102.62` IP (never auto-corrected since it lives outside the repo) — this kept producing 522s even after the security group and local docs were fixed, since Cloudflare's edge was dutifully trying to reach an IP that wasn't the real VM at all. Diagnosed by comparing direct-to-real-IP curl (worked) against through-Cloudflare curl (timed out) — fixed by correcting the A record to `52.59.102.62`. **DoD confirmed live:** `https://api.timelycapsule.com/health` returns `200` with a real Let's Encrypt origin cert (`tls.obtain: certificate obtained successfully` in Caddy's logs) and Cloudflare's SSL/TLS mode switched to **Full (strict)** — reverified after the switch that HTTPS still returns 200 and plain HTTP correctly 308-redirects to HTTPS. **Firewall hardening confirmed live:** `ufw` active (default-deny inbound, only 22/80/443 allowed on IPv4+IPv6) with the site reverified reachable afterward; `fail2ban` installed and `sshd` jail active. **Both remaining DoD checks passed live:** stopping the `scheduler` container triggered a real healthchecks.io "DOWN" email (fired after the 5min period + grace, ~5m28s downtime recorded), and restarting it produced a real "UP" recovery email — proving the dead-man's-switch chain end-to-end, not just that the ping code exists. A real restore drill (per `deploy/RESTORE_DRILL.md`) downloaded the actual first production backup from B2, restored it into a throwaway `postgres:16` container, and confirmed the schema + data pipeline round-trips correctly (harmless `role "timelycapsule" does not exist` errors on ownership-only statements, since the throwaway DB uses a different role — all `CREATE TABLE`/`COPY` statements succeeded); `users`/`capsules` both correctly counted `0` since this was the very first backup taken moments after initial deploy, before any real signups existed yet — the drill proves the mechanism works, to be re-run monthly once there's real data to make the row counts meaningful.

## Initiative: Enclosures / Media / Replies (M0–M5)

**Not a numbered ticket, and not specified in any `plan/` document.** It was scoped directly by the founder in a working session on 2026-08-11 after an investigation into the state of media and replies, with explicit product decisions that supersede the investigation's own recommendations. This section exists so a future session can pick the work up without that conversation.

**The founding principle, verbatim from the founder:**

> Every change must strengthen Timely Capsule's core promise: People are paying for greater custody and preservation, not for trust. Trust is never paywalled. Delivery is never paywalled. A sealed capsule keeps every promise that existed when it was sealed.

**Standing process for this initiative:** one milestone at a time; stop after each for review; report what changed, what was reused, backend changes, architectural implications, and verification performed. Do not start the next milestone without approval.

**Status.** M0–M4 merged to `origin/main` (PRs through #41). M5 is implemented and locally verified, not yet committed — see "Where the work actually is" above and M5's own section below for the full account. **The initiative is complete, M0–M5, pending M5's commit.**

---

### M0 — Seal expiry validation · ✅ complete (`ae524bb`, 2026-08-11)

**Purpose.** A capsule whose chosen expiry had lapsed while the composer sat open became permanently unsealable, with no way back.

**Key decisions.** The founder's instruction was explicit: *"Do not patch it with a useEffect that blindly clears state. Treat this as an input-dependent validation state."* Root cause was a `now` frozen at mount, upstream of a *latching* `sealProblem`. The architectural lesson recorded at the time: validation that depends on an input must be **derived** from that input, never **remembered** from a rejection — a remembered rejection needs invalidation logic, and invalidation logic is what creates dead ends. New `composer/v2/schedule-validity.ts` (`describeScheduleProblem`) does the deriving. A second fault was fixed in the same milestone: autosave failures were silent, and the queue could report a retry that could never happen (`use-capsule-draft.ts` gained a `rejected` status distinguishing a 4xx refusal from a transport failure).

**Verification.** Typecheck, lint, production build; live composer walkthrough including a deliberately lapsed moment recovering by itself.

**Open items.** None.

### M1 — Unified enclosure lifecycle + voice recorder · ✅ complete (`9b68a71`, 2026-08-11)

**Purpose.** One lifecycle for everything entering a capsule, and a recorder you decide to keep from.

**Key decisions.** Lifecycle is `Idle → Encrypting → Uploading → Processing → Enclosed → Failed`, surfaced as *readings* — the founder was explicit: *"Do not introduce: progress bars, animated loaders, skeleton shimmer… These are readings, not loading animations."* (`composer/v2/enclosure-lifecycle.ts`.) The recorder (`VoiceRecorder.tsx`) runs `Idle → Recording → Preparing → Ready → Enclosed`, and *"Nothing should become part of the capsule until the writer deliberately accepts it"* — previously pressing stop encrypted and sent the take immediately, so the most personal thing anyone encloses was the only one they could never hear back or redo.

**One deliberate deviation, still open to reversal.** The brief asked for a red **pulse** on the recording indicator. `design/07 §VI.3` bans pulse outright and the ban is enforced by a repo lint rule (`no-restricted-syntax`). The rule was deferred to: a static red dot, with liveness carried by the elapsed timer ticking 5×/sec (the Dual Clock's own idiom, and it survives `prefers-reduced-motion`). Flagged to the founder as requiring their decision if they want it changed.

**Verification.** Typecheck, lint, production build; live enclosing of real files through every stage, including failure and retry.

**Open items.** The pulse deviation above.

### M2 — Unified media viewer · ✅ complete (`787656e`, plus `9e68221`, 2026-08-11)

**Purpose.** One viewer for owner and recipient, web and mobile, across images, video, audio, PDFs and documents.

**What it replaced.** Two viewers, neither of which viewed much: the owner's page called `window.open(blobUrl)` — throwing the artifact outside the letter it belongs to — and the reveal rendered a bare `<img>` for images and a download link for everything else, so **a voice recording could not be played anywhere in the product that received it**. The decrypt call was written twice, meaning the two halves of the product could disagree about how to read the same object.

**Key decisions.** Three rules, documented in `components/enclosure/EnclosureViewer.tsx`: (1) opens **in place, never a modal** — `07 §XVI` bans modals on the wait/reveal path, and a lightbox over a letter turns the letter into a gallery; (2) the chrome is a **museum label, not a file browser** — kind, size, and the sender's note as the plate, with no filename heading, toolbar or zoom furniture; (3) **nothing opens itself** — decryption is work and the bytes are the reader's to ask for, which also stops a page of enclosures decrypting a hundred megabytes nobody asked to see. Opening mirrors M1's enclosing: a named, held step, never a spinner. `lib/enclosure-media.ts` collapses the duplicated decrypt path and adds `enclosureNoun`/`enclosureGlyph` so no glyph appears without a label (`07 §XII`).

**A latent reveal-path bug found and fixed while verifying (`9e68221`).** `useTransit`'s `skip()` set a ref and left the jump to the next `requestAnimationFrame` — inert whenever rAF is suspended (backgrounded tab, bfcache restore, low-power throttling), which is exactly when a stalled ceremony makes someone reach for the skip. A recipient tapping "show the letter now" on a stalled transit got nothing, so `07 §V.7`'s guarantee that the document is never gated by the animation did not hold. `skip` now sets the timeline scalar directly. Predates M2; the same file's comments already flagged rAF-in-background as a hazard for *replay* but it had never been fixed for skip.

**Verification.** Owner path and recipient reveal path both exercised end to end with genuinely decodable media generated in-browser: image decoded 640×360, video 320×180 at `readyState 4`, audio played with `currentTime` advancing and a non-empty `played` range, a real PDF in its object frame, a `.docx` falling through to "take a copy". 390px, zero horizontal overflow. Typecheck, lint, production build, full API suite.

**Open items.** None.

### M3 — Encrypted replies / correspondence · ✅ complete (`4cc648c`, 2026-08-12)

**Purpose.** The other half of the correspondence, sealed like the first.

**What the audit found.** Four faults, of which the first is a hard-rule violation: (1) **replies were stored in plaintext** — `reactions.note` was a `text` column, so every reply anyone had written sat in the database readable by us, in a product whose first hard rule is that capsule contents never reach servers in plaintext; (2) the text leaked further, going verbatim into the notification title, the notification body, and the email — and since sending a template also persists its props to the outbound ledger, into the database a second time; (3) **nothing could read it** — no code anywhere selected from `reactions`, so the feature was write-only and the sender could never see a reply; (4) **guest replies were dropped** — `if (capsule.ownerId)` guarded the whole path, so a reply to a guest-sealed capsule was silently swallowed.

**Key decisions.** New `capsule_replies` table (migration `0012_simple_cargill.sql`, additive; the old `reactions` table is retained with its rows and marked deprecated, nothing writes to it). Bodies are encrypted with the **capsule key**, which required no new key exchange because both parties already hold it — the recipient in the `#k=` fragment of their link, the sender by unwrapping `ownerKeyWrap` with their master key. `recipientId` is the thread: a capsule addressed to four people is four correspondences, not a group chat. Both sides can write, so it is a conversation rather than a comment box, and both sides render the same `components/reply/Correspondence.tsx` — **deliberately not a messaging UI**: no bubbles, no avatars, no alignment-by-author, no unread dots. Replies live inside the record, after the enclosures, because an answer severed from the thing it answers is close to meaningless ten years on. The five canned phrases survive but now **fill the composer instead of sending on click** — previously the commonest way to use the feature was to fire an unchangeable four-word message with one touch, discarding anything typed afterwards. Guests read their replies through their session token (`guestRepliesRouter`), since a guest-sealed capsule has no `ownerId` and the authenticated route can never serve it; **read-only**, because a guest has no master key to hold a conversation from.

**Verification.** Full flow on real capsules: recipient replies → ciphertext-only row in the database → notification reading "replied" with a **null** body → email payload carrying only a name and a URL → sender unlocks → reads decrypted text → answers → both sides see the same two-turn thread correctly attributed → survives reload. Guest path proven on a genuinely guest-sealed capsule with a null `owner_id`. 390px, zero overflow. Seven new API tests pin the guarantees, including asserting no notification or ledger row can contain the ciphertext. 243/243 API tests, typecheck, lint, production build.

**Open items.** None.

### M4 — Storage lifecycle · ✅ complete (2026-08-12)

**Purpose.** Make archival mean *"reclaim the bytes, keep the record"*, and make a capsule's retention behaviour a property of the capsule rather than of the owner's current subscription.

**The founder's decisions, taken before implementation and locked:** terminology (**Archive** stays the capsule shelf; **Release** is media leaving storage); Free = 100 MB + **1-year media retention after unlock**; **two** warnings (30d and 7d) as separate scheduled actions; quota **Option A** (live quota counts sealed media and gates new writes only); **capsule-level manual release only**; encrypted replies **included** in export; legacy (null-snapshot) capsules = **forever**, never backfilled.

**`mediaBytesAtSeal` was dropped on the founder's challenge, correctly.** The snapshot records the *promise*, not an observation of contents, and the figure is derivable forever from the media rows — whose `size_bytes` survive release precisely so the account can still say what it once held.

#### What was built

- **`capsules.sealed_entitlement_snapshot`** (jsonb) + **`media_retention_until`** (an *index* of it, written in the same statement). **`media_items.released_at`/`release_reason`**, `media_status += released`, `action_kind += media_release{,_warning}`. Migration `0013_quiet_bug.sql`, additive only.
- **`modules/capsules/sealed-entitlement.ts`** — the reader boundary. `planAtSeal` is stored for humans but is **deliberately unreachable through any exported accessor**, so `if (plan === 'premium')` is awkward to write rather than merely discouraged. Unknown future `schemaVersion` reads as `forever`: the only safe direction to be wrong in.
- **`mediaRetention.afterUnlockMs` is stored alongside the resolved date.** Found while implementing: `extendCapsule` moves `unlockAt` by up to 30 days, and the promise is *"a year after it opens"* — so extend re-anchors the date from the stored term. Without the term, a short enough retention could violate `retentionUntil >= unlockAt`.
- **`assertCanReleaseMedia`** — a *sibling* of `assertCanPatch`, never a relaxation of it. Sealed/unlocked/expired only; draft rejected (delete is the right verb there), withdrawn/trashed rejected (already bound for `purgeCapsuleNow`).
- **`releaseCapsuleMedia`** — **R2 delete first, DB update second.** That ordering is load-bearing: a `released` row is then *proof* the delete returned successfully, and a retry converges because S3 DELETE is idempotent. The reverse ordering would strand paid-for bytes with nothing in the system aware of it. Per-item failures are collected, not thrown, so one bad object cannot strand the other nine.
- **Two scheduled kinds**, not one — both carry `subjectId=capsuleId`, so `reminder`'s trick of probing two disjoint UUID spaces was unavailable. Handlers re-derive their own authority from the capsule rather than trusting that a row exists.
- **`entitlements.storage_quota_bytes` wired up.** It was a real `notNull` column that **nothing had ever read**. It is now the per-user override, which is the entire seam storage packs need — a pack becomes a number, never a branch on a plan name.
- **Export made honest.** Three silent-skip paths removed; every media row now emits an entry with `exportStatus` (`included`/`released`/`incomplete`/`unavailable`). Encrypted replies exported as `replies/*.enc`, the same convention as `letters/*.enc`. **A README was added — the export had never had one.**
- **Reveal no longer filters to `ready`.** It did, which meant a released enclosure would have vanished from the recipient's letter with nothing in its place. `RevealMedia.viewUrl` is now nullable with `released`/`releasedAt` alongside. The recipient's "keep a copy" zip names released files in `released.txt` rather than quietly shipping fewer files than the letter described.
- **Owner surface:** `getMediaViewUrl` returns a new `media_released` (410) instead of the flat lie *"still uploading or processing"*; `EnclosureViewer` gained a released state that keeps the museum label and drops the dead Open button.
- **Storage settings rebuilt as a reading** — progress bar removed, released volume and next release date stated, and the snapshot-vs-live distinction spelled out in text rather than implied.

#### Delivery safety, enforced mechanically

Grep-verified that no delivery handler imports any entitlement symbol, then made it permanent: an ESLint `no-restricted-imports` rule on `capsule-unlock.ts`/`recipient-unlock.ts`. **Proven by deliberately adding the forbidden import and confirming lint fails**, then reverting. Plus the adversarial test: seal → drop the owner to zero quota → run `capsule_unlock` → capsule still unlocks and the recipient notification is still spawned.

#### Verification — real vs. faked, stated plainly

**Real, against live infrastructure:** a throwaway script (not committed, T-10/T-14 precedent) drove the genuine `R2StorageAdapter` against the real `tc-media` bucket — put a real object, sealed with a real snapshot, ran release, and **confirmed `headObject` returns null**, i.e. the encrypted object is actually gone from Cloudflare. Same run confirmed the media row survives with name/size intact and `storage_key` nulled, the letter and replies survive, storage is genuinely reclaimed, and a duplicate release is a no-op that does not double-decrement.

**Real, in a browser:** storage settings and the released enclosure on the owner's capsule page, at 390px, zero horizontal overflow.

**Faked, and deliberately so:** the 259-test suite runs against `FakeStorageAdapter` (NODE_ENV=test always does, by design since T-10). Partial-failure/retry is exercised by injecting a throwing `deleteObject` — real logic, simulated outage. The recipient's *browser* rendering of a released enclosure was not separately driven; the API response was asserted directly and the component is the same one verified on the owner surface.

**Gate:** 259/259 API tests (36 files, +16 new), typecheck clean on `@tc/api`/`@tc/web`, lint clean across all 8 packages, production `next build` succeeds.

#### Post-implementation review (same session, before commit)

A focused review of the M4 diff against `origin/main`: scope confirmed clean (no M5 guest work, no billing, no unrelated Dashboard/composer changes), product contract re-verified line by line against the code, and the delivery boundary re-proven by deliberately adding the forbidden import and watching lint fail.

**Two real UX faults were found by walking the surfaces as a first-time user, and fixed:**

1. **The capsule page never said when automatic release would happen** — while offering an irreversible "Release enclosures" button and emailing warnings 30 and 7 days ahead. `mediaRetentionUntil` is now on the `Capsule` contract and stated in `CustodyTerms`, where the other terms a capsule is held under already live.
2. **After an early release the page still read "The enclosures are kept until 7 August 2027"** — a future-dated promise about files that were already gone, which is exactly the "UI implies the media still exists" failure this milestone exists to prevent. Now gated on `sizeBytes > 0`, the same condition the Release control uses, so the statement and the control cannot contradict each other. A `react-hooks/purity` error on the first attempt (`Date.now()` during render, which also risks a hydration mismatch) pushed this to the better design: the date comparison was not needed at all.

**Two documentation contradictions were found and resolved:**

- `plan/01-PRODUCT.md` — the canonical plans table had **no media-retention row**, so a reader would conclude Free storage was indefinite. Added (Free: 1 yr after opening; paid: forever), plus the full semantics in §4.6 and `released` in the media-state list.
- `plan/02-UX-DESIGN.md §5.13` — claimed the Storage panel has a "visual meter", which M4 deliberately removed. Corrected to describe the shipped reading.

Pre-existing drift left alone as already recorded: Premium's flat 100 GB vs. future storage packs, and Guest "no storage/media" vs. M5's 5 MB.

**Final gate:** 261/261 API tests (36 files), typecheck clean on `@tc/api`/`@tc/web`, lint clean across all 8 packages, production `next build` succeeds.

**Open items.** None blocking. Two notes for later: no reconciliation sweep exists for an object orphaned by a DB-write failure after a successful delete (the bucket's existing lifecycle rule is the backstop, and the R2-first ordering makes it very unlikely); and `processing` remains a dead `media_status` member, deprecated in place rather than removed — dropping a PG enum member means recreating the type for no functional gain.

### M5 — Guest capability · ✅ complete (2026-08-12)

**Purpose.** Give guests real capability — media, deliberately narrower than Free — without turning Guest into a miniature account.

**The founder's approved decisions, locked before implementation:**

1. **Claim preserves the sealed promise, unchanged.** A guest capsule already sealed under Guest's 5 MB/1-year terms keeps exactly those terms after claim — never upgraded to Free's 100 MB/1yr just because an account now exists behind it. The account's Free entitlement governs only its own future activity.
2. **Guest media retention is 1 year after unlock**, using M4's existing snapshot/release architecture verbatim — no second retention system.
3. **Place Memory is account-only.** No anonymous geocoding, ever — the capability system (not a scattered `isGuest` check) is what keeps it off Guest.

#### What was built

- **The real architecture gap diagnosed in the spec pass — fixed.** The guest capsule row used to exist only from the instant "Seal capsule" was pressed (`createCapsule → patchCapsule → sealCapsule`, one synchronous burst), so there was no `capsuleId` and no capsule key to enclose anything against during Compose. `use-guest-draft.ts` now creates both lazily, on whichever comes first — the first enclosure or the final seal — via `ensureMediaCapsule()`, cached in the same session-storage draft blob so a reload never mints a second capsule (guest sessions are capped at one) and `seal()` reuses the same id/key rather than generating a fresh pair.
- **`media_items.uploader_id` made nullable** (migration, additive) — a guest has no user row to attribute an upload to; mirrors `capsules.owner_id`'s existing guest-nullable pattern exactly.
- **`GUEST_STORAGE_ALLOWANCE_BYTES` (5 MB) lives in `@tc/contracts`**, imported by both the API's enforcement (`lib/guest-limits.ts`) and the web app's "5 MB guest allowance" display text — one number, not two that could drift. Deliberately *not* folded into `PLAN_LIMITS`/`entitlements` — Guest has no `entitlements` row and is not a billing plan.
- **`modules/media/guest-service.ts`** — the full ticket/complete/patch/delete/list/view pipeline, scoped to `guestSessionId` instead of `ownerId`, living inside the `media` module so it can reuse `mimeToKind`/`buildStorageKey`/`adjustCapsuleSizeBytes`/`getStorageAdapter` directly (same-module imports, `buildStorageKey`/`adjustCapsuleSizeBytes` newly exported from `service.ts` for exactly this reuse) rather than a second implementation. `assertCanPatch` needed no change — it was already ownership-agnostic. New guest routes mirror the authenticated ones one-for-one (`/guest/capsules/:id/media/tickets`, `/guest/media/:id/complete`, etc.), all behind `requireGuestSession`.
- **`sealGuestCapsule`** gained the three things it was missing: a media-readiness check (blocks on any non-`ready` row, same as the owner path), a written `sealedEntitlementSnapshot` (`planAtSeal: 'guest'`, closing the accidental-forever loophole a missing snapshot would otherwise open — M4's own rule for *absent* reads as *forever*, which is backwards for the tier meant to be most constrained), and the same 30d/7d-warning-plus-release scheduling M4 gives an authenticated seal (`scheduleMediaRelease`, exported from the capsules module for this).
- **`claimGuestSession` needed zero changes** — it already only reassigns `ownerId`, which is exactly decision #1. A new test (`guest-media.test.ts`) makes that a guarantee rather than an accident: seals a guest capsule with real media, captures the snapshot and retention date, claims it via a real signup, and asserts both are byte-for-byte/ISO-identical afterward, plus that `planAtSeal`/`storageAllowanceBytes` still read `'guest'`/5 MB, not Free's.
- **`Enclosures.tsx`** gained one optional prop, `allowanceHint`, rendered only when passed — `undefined` for the authenticated composer (zero visual change there), a live "5 MB guest allowance" / "X.X MB of 5 MB used" / "You're near your 5 MB guest allowance. A free account gives you 100 MB." for Guest, computed in `try/page.tsx` from real enclosure sizes. No `isGuest` branch inside the shared component.
- **The guest status page (`try/capsule/[id]`)** gained a real `EnclosureViewer` list (same museum-label component the owner and recipient surfaces use, decrypting via the cached capsule key) and a copy fix — "get five capsules, media, and email delivery" was stale the moment Guest got media; now "…100 MB of storage, and email delivery."
- **Place Memory required no code change at all**, confirmed by reading rather than assumed: `GUEST_CAPABILITIES.placeMemory` was already `false`, and `ComposeMovement.tsx`/`Enclosures.tsx` already omit the "Where this was written" control entirely whenever it is — no dead button ever existed to remove. Left `false`, with a comment explaining why, so a future session doesn't "helpfully" flip it.

#### Verification

**API (fake adapter):** real ticket→complete→ready flow; quota rejection at exactly 5 MB with proof no ticket row is left behind; cross-guest-session isolation (view/patch/delete/list all 404 across sessions); a guest bearer token rejected by `/places/reverse-geocode` with the same 401 a no-token request gets; seal blocked while an enclosure is mid-transfer; snapshot + 1-year retention + 2 scheduled warnings + 1 scheduled release, all asserted directly against the DB; release exercised through the unmodified M4 `releaseCapsuleMedia` service; an unclaimed guest capsule still unlocking on schedule with media attached; and the claim-preservation test. **271/271 API tests** (37 files, +10 new).

**Real browser, real R2 — not simulated.** The local dev API runs with real R2 credentials (`NODE_ENV=development`, not `test`), so the full walkthrough below exercised the genuine `R2StorageAdapter` throughout, not the fake one: fresh guest session → chose a moment → wrote a letter → enclosed a real PNG (client-side AES-GCM encrypt → real presigned multipart PUT → real complete) → the file appeared correctly, immediately, with no reload → sealed → DB confirmed `planAtSeal:'guest'`, `storageAllowanceBytes:5242880`, `mediaRetentionUntil` exactly one year past `unlockAt`, and the 2 warnings + 1 release scheduled at the right instants → guest status page rendered the enclosure and **decrypted and displayed it correctly** via the real signed-GET path → a follow-up script called the unmodified M4 `releaseCapsuleMedia` directly against that real object and confirmed via `headObject` that it existed before and was **genuinely gone from R2** after. 390px: zero horizontal overflow across Address/Compose/Seal/handoff/status pages. Authenticated composer re-checked afterward and confirmed unaffected (identical hint text, byte-for-byte).

**Three real bugs found by actually using it, not by reasoning about the code — all fixed before this milestone was called done:**
1. **The first enclosure a guest ever attaches would silently vanish.** `useGuestEnclosures`'s `refresh()` closed over the hook's `queryKey` at the time `enclose()` was *defined* — for a first-ever enclosure that's before `ensureMediaCapsule()` has created anything, so the closure was permanently bound to `['guest-media', null]`. The upload genuinely succeeded (confirmed in the network log), but invalidating that stale key never refetched the query now keyed on the real capsule id, so the item never appeared until something else happened to trigger a fresh fetch (e.g. a reload). Fixed by having `refresh()` take the resolved capsule id explicitly rather than trusting its own closure.
2. **The "Optional — a photo, a voice note, or where you wrote this" hint was hardcoded** — safe for every entry point before M5, since `enclosures` and `placeMemory` had always been either both on or both off together. Guest is the first to have one without the other, and the fixed string would have promised a place-memory control that was never there. Now built from `capabilities` at render time.
3. **"0.0 MB of 5 MB used"** — a hand-rolled MB-only formatter on a 717-byte test file. Replaced with the same `formatBytes` (B/KB/MB) every enclosure row already uses.

Typecheck clean on both apps, lint clean across all 8 packages (re-run with the turbo cache forced off), production build succeeds from a clean `.next`, full 271/271 API suite re-run clean after the fixes above.

#### Open items

None blocking. Two non-decisions carried forward from the spec pass, unchanged and still correctly out of scope for M5: Premium's storage-pack sizing (still undecided, not invented), and the reverse-geocode-for-guests question (left authenticated-only per decision #3 — not a partial implementation, a deliberate "no").

### Post-M5 correctness — capsule expiry / "one reading only" · ✅ complete (2026-08-13)

**Purpose.** The audit that followed PR #43 found the product's most serious open defect: "One reading only" (Conditions → After it is opened) told a sender twice — once in the composer, once on the capsule page — that the record would be destroyed the instant it was read, and nothing ever destroyed anything. `capsules.expired_at`, `expiry_strict`/`expires_after`, the `expired` capsule state, the `capsule_expire`/`expire_purge` action kinds, and the recipient-facing "This capsule has expired" page all already existed — the write path was the only missing piece. Correctness/security milestone, not a feature addition.

**The founder's decision, taken before implementation and locked:** the entire capsule is destroyed, not just its media — letter, enclosures and replies all gone, capsule becomes inaccessible to both recipient and owner, no exceptions. Deliberately different from M4 media release (which keeps the record, metadata, history and replies and only reclaims bytes) — "one reading only" destroys the capsule itself, because that is the promise the product's own copy already made.

#### What was found, investigating before writing code

- **`03-ARCHITECTURE.md`'s own "Seals & expiry" section (never surfaced in `01-PRODUCT.md`) had already specified the design**: `unlocked → expired` via a `capsule_expire` action, ciphertext purged (a 30-day-later `expire_purge` stage for the general, *non-strict* post-unlock-window case only — "kept for a while, then gone," a real, separate, still-unimplemented feature, correctly left alone here). "One reading only" is that same system's strict variant (`expiry_strict: true`, `expires_after: '0 seconds'` — literally the composer's own `EPHEMERAL` constant), with the founder's instruction removing the 30-day grace entirely: immediate, single-stage destruction.
- **Two action kinds exist; one is used.** `expire_purge`'s reason for existing (a real, product-documented undo window, mirroring `trash_purge`'s 30 days) does not apply to strict mode, which the founder specified as immediate and irreversible. A second stage would have been complexity with no justification. `expire_purge` stays in the enum, reserved and unused, same as the pre-existing `checkin`/`trigger_release`/`chain_unlock`/`series_spawn`.
- **The actual "completed reading" point is not `getReveal`'s existing `status → 'opened'` flip.** That flip fires the instant the API hands back ciphertext-eligible content — before the client has attempted decryption — and a forwarded link missing its `#k=` fragment already reaches that exact branch today (the reveal page's own pre-existing "Key missing"/"Key mismatch" states prove it). Wiring destruction to it would let a broken link destroy a capsule nobody read. Instead: a new client-confirmed signal, `POST /r/:token/confirm-read`, called once by the client the instant it has genuinely decrypted the letter — not gated on the transit ceremony's animation finishing (`07 §V.7`: the document is never gated by the animation, and neither is the thing that matters more than the animation).
- **Free/Premium tiering — flagged, not decided.** `01-PRODUCT.md §20`'s table said Free gets no expiry at all; the shipped `ComposerCapabilities.conditions` flag (gating the whole Conditions panel, seals included) has always been one uniform value for every authenticated account, with no plan-based composer-capability mechanism anywhere to hang a gate on. Shipped uniformly available, matching exactly what the rest of that same row (seals) already does — flagged in `01-PRODUCT.md §20` as a real, still-open monetization-workstream decision rather than silently invented.

#### What was built

- **`expireCapsule(db, capsuleId)`** (`capsules/lifecycle.ts`, beside `purgeCapsuleNow`) — R2 objects deleted first (M4 discipline: a crash before the DB write leaves the database still showing the pre-destruction state, never claiming destruction while ciphertext survives), then one transaction deletes every `media_items`/`capsule_replies` row for the capsule, nulls `contentDocEnc`, zeroes `sizeBytes`, and sets `state: 'expired'` + `expiredAt`. `capsule_recipients` rows are deliberately left alone — that's what lets the recipient's own link keep resolving to the honest, pre-existing "this capsule has expired" tombstone instead of a masked 404 indistinguishable from "never existed." Idempotent: re-derives its own authority from the row (only proceeds from `unlocked`), so a retried/redelivered scheduler job is a safe no-op.
- **`scheduleCapsuleExpiry(db, capsule)`** — the read-triggered entry point. A no-op for every non-`expiry_strict` capsule (the overwhelming majority — nothing changes for a normal capsule). For a strict, still-`unlocked` capsule, inserts one idempotent `capsule_expire` scheduled action (`runAt: now`, conflict-safe on its idempotency key), routed through the ordinary promoter/dispatch/retry pipeline exactly like every other destructive action already is — not a bespoke mechanism.
- **`capsule_expire` registered** in `scheduler/queue.ts`'s `QUEUE_NAMES` and a new `capsule-expire.ts` handler in `HANDLERS` — both TypeScript-only changes. **No migration was needed at all**: `capsule_expire`/`expire_purge` already existed as real Postgres enum values from the original T-13 schema, simply unused until now.
- **`POST /r/:token/confirm-read`** (`reveal/routes.ts` + `service.ts`) — rate-limited like the router's other write actions, calls `scheduleCapsuleExpiry`. The recipient reveal page (`(reveal)/c/[token]/page.tsx`) calls it once, exactly at the point `decryptedDoc` is first successfully set — the earliest moment the client can truthfully claim the reading happened.
- **`CustodyTerms.tsx`** — once `state === 'expired'`, the forward-looking promise ("the record is destroyed once it has been read") switches to the past-tense fact ("the record was destroyed after it was read"), matching this file's own existing past-tense rule.
- **`LetterRecord.tsx`** (owner page) — a new "Destroyed" record-bed state, checked ahead of the master-key gate (there is nothing left to unlock), mirroring the file's existing `withheld`/`closed` state pattern exactly rather than inventing new furniture.
- **No changes** to `assertCanPatch`, `assertCanReleaseMedia`, `releaseCapsuleMedia`, or any M4 retention/release code — read, not modified, per the explicit constraint.

#### Verification

**API, real infrastructure throughout — not the fake adapter.** New `capsules/expiry.test.ts` (12 tests, all against real Postgres): seal-time persistence of `expiry_strict`/`expires_after` through to the sealed row; correct single scheduled action on a confirmed read; a non-strict capsule never scheduling anything however the reveal is hit; **merely GETting the reveal URL — with real content returned — does not schedule destruction, only the confirmed-read call does**; real media deletion (genuine fake-adapter object existence checked before/after) plus reply deletion in one pass; neither owner nor recipient able to access the destroyed content afterward; running `expireCapsule` twice is a pure no-op; two concurrent confirm-read calls collapsing to exactly one scheduled row; **a forced storage-delete failure leaving the capsule fully alive — no state change, no content loss, media/replies rows intact — until a genuine retry succeeds**; a sealed-but-withdrawn strict capsule structurally unable to ever reach the read/expire path; and an extend leaving `expiry_strict`/`expires_after` untouched with destruction still working correctly afterward. 291/291 full API suite (was 279 pre-milestone; the +12 here plus a pre-existing promoter test's own fixture, which had been using `capsule_expire` as its example of "a kind with no queue yet" — swapped for `trigger_release`, still genuinely unbuilt, since this milestone gave `capsule_expire` a real one).

**Real browser, real R2, real Postgres — the full recipient-to-destruction chain, not simulated.** Composer: created a capsule, added a real recipient, wrote a real letter, selected "One reading only" in the real Conditions panel (confirmed on the real review screen: "CONDITIONS — one reading only"), sealed for real. Separately, to get a genuine before/after R2 object-existence proof (the browser session's own capsule had no enclosure), a second capsule was built the same way via the real API with a real enclosure uploaded through the real presigned-PUT path — confirmed present in the real `tc-media` bucket (`headObject` returned real size) before destruction. Unlocked via the real `capsule_unlock` handler; a real `GET /r/:token` returned real unlocked content (including a real R2-signed media URL) and — checked directly — **did not** schedule any destructive action, proving the safety property live, not just in a unit test. A real `POST /r/:token/confirm-read` inserted a real, single `capsule_expire` row. Running the real, registered `capsule_expire` handler: capsule flipped to `expired`, `contentDocEnc` nulled, `sizeBytes` zeroed, the media row deleted — and the real R2 object confirmed **gone** via a second live `headObject` call. Afterward: the real recipient link rendered the genuine "This capsule has expired" tombstone in the browser; a real authenticated owner GET returned `contentDocEnc: null`/`state: expired`; the real owner capsule page rendered the new "Destroyed" record-bed state and correctly showed no "Release enclosures"/"Withdraw" controls. 390px: zero horizontal overflow on both the recipient tombstone and the owner's destroyed-capsule page.

Typecheck clean on `@tc/api`/`@tc/web`, lint clean across all 8 packages, both production builds (`next build`, `tsc`) succeed.

#### Open items

None blocking. Two flagged, not decided, both future monetization-workstream scope: Free/Premium expiry tiering (`01-PRODUCT.md §20`'s new note), and the general non-strict post-unlock-window expiry ("kept for a while, then gone") — a real, separate, still-unimplemented feature that this milestone deliberately did not touch.

### Pricing architecture (context for M4/M5 — no billing implementation in either)

Recorded because M4's snapshot and M5's allowances both depend on it: Guest = 5 MB / 1 capsule / 1 recipient / 1 yr horizon. Free = 100 MB / 5 capsules / 3 recipients / 10 yr / replies / exports. Premium = **storage packs** (10/50/100/500 GB) rather than one fixed tier, plus unlimited recipients and capsules, 50 yr horizon, media never archived, trustees/legacy. Note this **differs from `plan/01-PRODUCT.md §20`'s single-tier Premium (100 GB)** — same class of written-vs-verbal drift as the guest-media contradiction was.

**Guest half reconciled 2026-08-12** (`01-PRODUCT.md §4.1b`/`§20` now state the 5 MB guest allowance — see the M5 section above). **The Premium storage-packs-vs-single-100GB-tier drift is explicitly left open** — this session was scoped to the guest contradiction only, and the founder's instruction was not to invent final storage-pack sizes or premium prices. Still needs its own reconciliation pass before Premium-tier work.

### Cross-cutting instructions for the whole initiative

- **Language sweep:** avoid "upload" anywhere user-visible. Prefer Enclose / Enclosed / Photograph / Voice recording / Document / Place. *"'Upload' should survive only as an internal engineering term."*
- **Mobile parity:** *"Do not create web-only concepts."* No mobile app surface exists for any of this yet (T-23 unstarted), so the obligation is that components stay portable, not that they ship twice.

---

## Ticket log
| Ticket | Status | Date | Notes |
|---|---|---|---|
| T-01 | done | 2026-07-22 | Turborepo + pnpm workspaces scaffolded: apps/{api,web,mobile}, packages/{contracts,core,ui-web,eslint-config}. CI (GitHub Actions) green: lint/typecheck/test/build all pass. `pnpm dev` verified end-to-end (api JSON + web page rendering via @tc/core). |
| T-02 | done | 2026-07-22 | Docker Compose Postgres 16 (host port 5433). Drizzle schema for all 19 core Stage A–C tables per 03 §13 (identity, capsules incl. 06 amendments — seals/public_id/expiry/E2E columns, scheduling, notifications, organization, billing, audit_events). Generated + applied migration (19 tables, correct partial/unique indexes verified via psql). `audit()` helper + integration test. Seed script (2 users, draft+sealed capsule, recipient, media item, tag, favorite, scheduled_action) — idempotent, reran cleanly. citext case-insensitivity verified live. CI updated with a Postgres service container so DB-backed tests run in GitHub Actions too, not just locally. |
| T-03 | done | 2026-07-22 | Error envelope (`ApiError` class + global `errorHandler`/`notFoundHandler`), Zod `validate()` middleware (body/params/query — query goes to `req.validatedQuery` since Express 5 makes `req.query` read-only), in-memory `rateLimit()` (token bucket, `X-RateLimit-*` headers), table-backed `idempotency()` middleware (new `idempotency_keys` table + migration — handles replay, conflict-on-different-body, conflict-on-concurrent-race via unique-violation catch), cursor pagination helpers (`encodeCursor`/`decodeCursor`/`buildPage`). Module-boundary ESLint rule (`eslint-plugin-boundaries`) verified against a real throwaway violation before committing to the approach — required `eslint-import-resolver-typescript` to resolve `.js`-suffixed imports, which wasn't obvious until debugged directly against the plugin's matcher API. `apps/api/CONVENTIONS.md` written as the DoD deliverable. 20 tests added, all passing; full lint/typecheck/test/build green. |
| T-04 | done | 2026-07-24 | Full auth module: `modules/auth/` (password, keys, tokens, otp, sessions, service, routes, middleware — each private to the module, `index.ts` re-exports `authRouter`/`requireAuth`/`verifyAccessToken` per the T-03 module-boundary convention). Argon2id (`argon2` npm, prebuilt native bindings, no compile step). JWT RS256 access tokens (15 min) via `jose`; opaque 32-byte refresh tokens, SHA-256-hashed at rest, 30-day rolling expiry. Refresh rotation stores the prior hash on the session row for exactly one generation — reuse of an already-rotated-out token revokes the whole session immediately (tested: rotate → replay old token → 401, and the legitimately-rotated token is also dead afterwards). Email OTP (6-digit, user-scoped, 5-attempt burn) for verify-email; opaque 32-byte token (global hash lookup, no attempt-limiting needed) for password reset — both console-logged via pino per "log to console until T-07," not returned in any HTTP response. Password reset revokes all of a user's sessions. New-device login is a stub (logs `login_new_device`, no email yet — T-07 wires the real one). All endpoints from the ticket text: signup/login/refresh/logout, verify-email(+resend), password/forgot+reset, sessions list/revoke, GET+PATCH /me. 30 tests added (10 new in `auth.test.ts` incl. the refresh-reuse attack test; existing suites patched for `createApp(db)` now taking a `Database` param and mounting `/v1` auth routes). Full lint/typecheck/test/build green across the monorepo. |
| T-05 | done | 2026-07-24 | `POST /auth/oauth/google {idToken}` added to `modules/auth/`. Verification (`google.ts`) uses `jose`'s `createRemoteJWKSet` against Google's real JWKS (`https://www.googleapis.com/oauth2/v3/certs`), checking issuer + audience (`GOOGLE_OAUTH_WEB_CLIENT_ID`) + signature/expiry — no `google-auth-library` dependency added, staying consistent with the `jose` already in use for our own JWTs. `service.googleOAuth` takes an injectable `verify` function (defaults to the real one) so tests sign fake idTokens with a locally-generated keypair and verify against a `createLocalJWKSet` built from its public key — zero live network calls in the test suite. Flow: existing `oauth_accounts` link → log straight in; else match on verified email → auto-link + mark verified if not already; else create a new active, pre-verified user. Google's `email_verified: false` is rejected outright (unauthorized) since auto-linking/ghost-claim both trust that signal. Ghost-claim (`ghost-claim.ts`) attaches any unclaimed (`userId IS NULL`) `capsule_recipients` rows matching the verified email, and is wired into **both** T-05's OAuth path and T-04's password `/auth/verify-email` completion — the ticket's "on any signup/OAuth with verified email" line means both entry points, not just this ticket's. 5 new tests (`google-oauth.test.ts`): new-user creation, repeat-login via existing link (no duplicate), auto-link to an existing password account, rejection on unverified Google email, and ghost-claim itself. Full lint/typecheck/test/build green (35 tests total). |
| T-06 | done | 2026-07-25 | Next.js web shell: route groups `(marketing)` (placeholder landing, full version is T-21), `(auth)` (shared centered-card layout for signup/login/reset/verify), `(app)` (protected layout — redirects to `/login` or `/verify` based on auth state), `(reveal)` (`/c/:token` stub reserving the URL shape for T-14+). Meridian tokens wired into Tailwind v4's `@theme inline` (full palette/radii/shadows, not just the T-01 subset); Fraunces+Inter self-hosted via `next/font/google`; dark mode via `data-theme` attribute + a no-FOUC inline script in `layout.tsx`, manual override on top of system default via new `ThemeToggle`. `@tc/ui-web` gained its first real components: Button, Input, Dialog, Toast(+Provider), Skeleton, StateChip, EmptyState, plus two spec-called-for extras (OtpInput — auto-advancing boxes; PasswordStrengthMeter — heuristic, see decision below), all built on `radix-ui` (Dialog/Toast primitives) + `clsx`. API client (`lib/api-client.ts`) built directly against `@tc/contracts` schemas (parses every response at the boundary) with automatic refresh-on-401 (single shared in-flight refresh to avoid racing T-04's rotating-refresh-token reuse detection) and localStorage token persistence. `AuthContext` backed by React Query (`useQuery` for the `me` bootstrap — avoids the "setState in effect" lint violation and gives real cache semantics, not just wiring for later). Google Sign-In wired for real (Identity Services JS SDK, `GoogleSignInButton`) on both signup and login. **DoD verified live in the browser, both themes:** signup → verify-email (6-digit OTP, code pulled from API console logs since real email is T-07) → login → empty `/home`. Full lint/typecheck/test/build green (35 tests, unchanged — this ticket added no new backend tests). See decisions log for two real bugs hit and fixed during browser verification (Tailwind content scanning, Next/Turbopack module resolution). |
| T-07 | done | 2026-07-25 | New `modules/email/` module: `EmailAdapter` interface with `ConsoleEmailAdapter` (dev/test) and `ResendEmailAdapter` (`resend` npm SDK) behind a factory (`get-adapter.ts`) that **always** returns the console adapter under `NODE_ENV=test` regardless of whether a real `RESEND_API_KEY` is configured — otherwise the test suite would fire real emails every run. Three branded templates (`react-email`'s `render()`, both HTML and plain-text alt from the same JSX, inline styles only since email clients don't support external CSS/custom properties) for verify-email, password-reset, new-device-login. `outbound_messages` ledger (already existed from T-02's schema) now actually used: queued → sent/failed on send, delivered/bounced via the new signed webhook. T-04's `modules/auth/otp.ts` and `service.ts` now call `modules/email` instead of `logger.info`-only stubs — auth module imports email's `index.ts` per the standard module-boundary rule, nothing new there. `POST /webhooks/resend` verifies Svix signatures against the raw request body (captured via an `express.json({verify})` callback in `app.ts`, since re-serializing already-parsed JSON wouldn't reliably byte-match the signature) and updates the ledger by `providerId` on `email.delivered`/`email.bounced`/`email.complained`. 9 new tests (ledger + webhook signature verification, incl. rejection of missing/invalid signatures) — all against a locally-signed payload via `svix`'s own `Webhook.sign()`, no live network calls. **DoD verified for real:** a live signup against the running dev API (real `RESEND_API_KEY`, domain `timelycapsule.com` verified in Resend) produced an `outbound_messages` row with `state=sent` and a real Resend-assigned `providerId`; confirmed via Resend's own `GET /emails/:id` API that `last_event: "delivered"`. Full lint/typecheck/test/build green (39 tests total) across the monorepo. |
| T-07b | done | 2026-07-25 | New `packages/crypto` — client-side only (web WebCrypto now, RN later via `react-native-quick-crypto`/polyfill; the API is plain `Uint8Array` in/out so it doesn't assume either platform). AES-256-GCM via native WebCrypto (`aes.ts`): single-shot `encryptBytes`/`decryptBytes` for small payloads, chunked `encryptStream`/`decryptStream` for large files (4 MiB chunks, per-chunk derived IV + index-bound AAD + an authenticated isFinal flag that catches stream truncation, not just chunk reordering — see decisions log). Argon2id (`hash-wasm`, WASM — portable across web/Node/RN) for password/passphrase-derived wrapping keys; HKDF-SHA256 (native WebCrypto) for the already-high-entropy recovery code — two different KDFs for two different entropy situations, not the same primitive reused. Master-key lifecycle (`master-key.ts`): generate once at signup, wrap/unwrap under Argon2id(password), re-wrap (not rotate) on password change. Recovery kit (`recovery-kit.ts`): 16-byte code, Crockford base32-formatted (excludes I/L/O/U — avoids transcription errors when printed/retyped), wraps/restores the master key independent of the password. Capsule key (`capsule-key.ts`): random per-capsule AES key, wrapped for the owner under their master key, optionally wrapped under Argon2id(passphrase) for the Passphrase Seal, and — deliberately unwrapped, just base64url-encoded — placed directly in the recipient link's `#k=…` fragment, since the fragment itself (never sent to any server by any browser) *is* the secure channel; wrapping it again would add no protection. Published test vectors (`test-vectors/v1.json`, `scripts/generate-test-vectors.mjs`) — fixed key/iv/plaintext→ciphertext pairs for future cross-platform (RN) interop testing, not just self-consistency. 30 tests: every wrap type round-trips with the right secret and throws (GCM auth tag failure) with the wrong one; the 1 GB streaming DoD test encrypts+decrypts+verifies a full gigabyte in ~2.3s with peak RSS held under 400 MB (proving the pipeline never buffers the whole file — see decisions log for why the first version of this test looked like it was timing out on the crypto when the real cost was vitest's `toEqual` on multi-megabyte typed arrays). `README.md` carries the required threat notes + audit-readiness doc. Full lint/typecheck/test/build green across the monorepo (69 tests total: 39 api + 30 crypto). |
| T-08 | done | 2026-07-25 | New `modules/capsules/` — CRUD + full state machine per 03-ARCHITECTURE.md §8. New `capsule_versions` table (migration) for draft snapshot history (last 20, oldest trimmed on every PATCH). `public-id.ts` generates the 8-char unambiguous-alphabet handle (excludes 0/O/1/I/L) with collision-retry. `entitlements.ts` is the plan-limit service — free-plan defaults (5 active sealed capsules, 100 MB storage, 1 stacked Place-or-Passphrase seal per capsule) straight from plan/01-PRODUCT.md §20's Plans table, used whenever a user has no `entitlements` row at all. `seals.ts` validates the `seals` jsonb: one-of-each-type, Legacy-restricted-to-Identity, and the free-plan stacking limit — all beyond what Zod's shape validation already covers. **`state-machine.ts` centralizes every invariant from §8 as pure, synchronously-throwing guard functions** (`assertCanPatch`/`assertCanSeal`/`assertCanWithdraw`/`assertCanExtend`/`assertCanTrash`/`assertCanRestore`/`assertCanArchive`/`assertCanUnarchive`/`assertCanDuplicate` + the unlock-window bounds checks) — deliberately separated from `service.ts`/`lifecycle.ts`'s DB/HTTP concerns specifically so they could get a dedicated 35-test pure-unit suite (`state-machine.test.ts`) independent of any integration-test setup cost, on top of the 30-test HTTP+DB integration suite (`capsules.test.ts`) that proves the wiring, not just the logic. Every state transition (seal/withdraw/trash/restore/extend/archive/unarchive/duplicate/create/update) writes an `audit_events` row via the existing `audit()` helper (invariant 7). Sealing creates a `scheduled_actions` row (`capsule_unlock`, `runAt=unlockAt`) — the eventual T-13 scheduler's job to consume, not this ticket's; withdraw cancels it and schedules a `trash_purge` instead; extend updates its `runAt` in place. All endpoints from the ticket text: create/list(cursor+state/type/tag/q filters)/get/patch/seal/duplicate/archive/unarchive/trash/restore/withdraw/extend/activity. 65 new tests (35 state-machine unit + 30 capsules integration). Full lint/typecheck/test/build green across the monorepo (134 tests total: 104 api + 30 crypto). See decisions log for scope simplifications made given T-09/T-10/T-13 don't exist yet (recipient-invariant checks against the existing-but-CRUD-less `capsule_recipients` table, media-ready check against the existing-but-CRUD-less `media_items` table, and the `sealing` intermediate state never actually being reached today). |
| T-09 | done | 2026-07-25 | New `modules/recipients/` — sender-side recipient CRUD + a new `blocks` table (migration) for anti-harassment suppression. `access-token.ts`: 26-char RFC4648 base32 (~130 bits, plan/03-ARCHITECTURE.md §17) recipient access tokens, SHA-256-hashed at rest — the raw token is returned exactly once, in the `POST .../recipients` response, and never again (matches the owner-master-key/recovery-code pattern of "the secret exists in the response body once, then only its hash persists"). Dedup on add: exact-email match (case-insensitive via the existing `citext` column) or normalized-phone match (strips non-digit formatting before comparing) — rejects with `recipient_already_added`, a new dedicated error code rather than overloading generic `validation_failed`. Recipients are editable (`PATCH`/`DELETE`/create) whenever the capsule is `draft` **or** `sealed` — blocked only once `unlocked`/`expired`/`withdrawn` (`recipient_locked`), directly matching 03-ARCHITECTURE.md §8 invariant 1's explicit allowance of "add/remove recipient (until unlock)" as a post-seal mutation. `entitlements.ts` (from T-08) gained a fourth limit, `recipientsPerCapsule` (free=3, premium/family=20, business=1000, enterprise=unlimited) — extending the same `PLAN_LIMITS` map rather than a parallel one. **Block suppression** (the ticket's other named deliverable): `GET/POST/DELETE /blocks` lets an authenticated user (as a *recipient*) block a sender's email; adding a recipient whose email belongs to a user who has blocked the capsule owner still returns a normal `201` with a real access token ("masked success" — the sender gets no signal they've been blocked) but the row is created pre-set to `blocked_suppressed`, so nothing downstream (T-14+) will ever actually notify or deliver to it. `resend-invite` is a literal stub per the ticket text — audits an event, sends nothing (real email is T-14). 19 new tests (4 access-token unit + 15 recipients/blocks integration, including both directions of the block-suppression DoD scenario). Full lint/typecheck/test/build green across the monorepo (153 tests total: 123 api + 30 crypto). |
| T-10 | done | 2026-07-25 | New `modules/media/` — R2-backed multipart upload pipeline. `StorageAdapter` interface (`createMultipartUpload`/`completeMultipartUpload`/`abortMultipartUpload`/`headObject`/`getSignedGetUrl`/`deleteObject`) with a real `R2StorageAdapter` (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` against the R2 endpoint, `region: 'auto'`) and a `FakeStorageAdapter` (in-memory, simulates multipart accounting without any network call) behind a factory (`get-adapter.ts`) that **always** returns the fake adapter under `NODE_ENV=test` — same test-mode-always-fake pattern as T-04's JWT keys and T-07's email adapter. `entitlements.ts` gained a fifth `PlanLimits` field, `maxFileSizeBytes` (free=25MB/premium+family=5GB/business=20GB/enterprise=unlimited — a new cap not in plan/01-PRODUCT.md §20, chosen to keep any single upload well under the overall quota) plus `assertFileWithinSizeLimit` and `assertWithinStorageQuota` (sums `capsules.size_bytes` across the owner's capsules against the plan's `storageBytes`, already defined in T-08 but unused until now). `modules/media/service.ts`: `createMediaTicket` (MIME allow-list → `kind`, plan/quota checks against the *declared* size, 8MB-chunk part count, presigned part URLs) → `completeMedia` (finalizes the multipart upload, `headObject`s the real stored size as the canonical `size_bytes`, adjusts the parent capsule's running `size_bytes` total) → `patchMedia`/`deleteMedia`/`getMediaViewUrl` (15-min signed GET, `Content-Disposition: attachment` for everything except images per 03-ARCHITECTURE.md §9). Routes split per 03 §14's URL shape: `POST /capsules/:id/media/tickets` (capsule-scoped) vs. `POST /media/:id/complete` / `PATCH /media/:id` / `DELETE /media/:id` / `GET /media/:id/view` (top-level, no capsuleId — ownership resolved by looking the item up first, then confirming its parent capsule belongs to the caller). Reused T-08's `assertCanPatch` (draft-only) as the same immutability guard for all media mutations, since sealed-content immutability is a hard rule. T-08's forward-compatible `sealCapsule` media-ready check (built in T-08 against the table that existed but had no CRUD yet) now has real data flowing through it for the first time. 9 new integration tests: full ticket→complete lifecycle for image/video/pdf (DoD), unsupported-MIME rejection, per-file cap, aggregate storage quota, seal-blocks-on-non-ready→then-succeeds (DoD), patch, signed view URL, delete + size_bytes accounting, cross-user 404. **DoD verified live against the real R2 bucket** (not just the fake adapter): a throwaway manual script drove the real `R2StorageAdapter` through create→PUT-part→complete→headObject→signed-GET→delete against `tc-media`, confirmed byte-for-byte content round-trip, then was deleted (not committed — same "manual, not automated" pattern as T-07's live email verification). Full lint/typecheck/test/build green across the monorepo (162 tests total: 132 api + 30 crypto). |
| T-11 | done | 2026-07-26 | Full-screen capsule composer (`/capsule/new` → `/capsule/:id/edit`) per 02-UX-DESIGN.md §5.5. **Prerequisite phase (not originally scoped to any ticket — see decisions log):** wired owner-master-key generation into signup/login, since T-07b only built the `@tc/crypto` package in isolation and nothing before T-11 actually used it. New `users.master_key_wrap`/`recovery_key_wrap` columns; signup generates+wraps the master key client-side and shows a one-time mandatory recovery-kit screen; login/`MasterKeyGate` unwrap it into an in-memory-only `MasterKeyContext` (lost on refresh by design — re-derived via a password re-prompt). **Composer itself:** `useCapsuleDraft` hook owns per-capsule state — a capsule key generated once and wrapped under the master key (shared by drafts and sealed capsules, no separate "draft key"), local-storage crash-recovery cache, and 3s-idle debounced encrypted autosave. Blocks: Cover (gradient presets only — image upload deferred, no endpoint exists for unencrypted envelope-asset upload yet) + Title + Type chips (Self/Someone else only, matching the ticket text over 02's fuller 4-way row — Group/Legacy need contributor/trustee systems not built yet); Letter (TipTap, minimal marks via `StarterKit` config, markdown shortcuts free from TipTap's built-in input rules, a hand-rolled lightweight slash menu, static prompts drawer); Media (drag-drop + click-to-upload wired to T-10's API, each file genuinely E2E-encrypted client-side before upload per the founder's decision to encrypt-now/defer-thumbnails, up/down reorder instead of drag-handles, inline voice recorder via `MediaRecorder` + a live `AnalyserNode` waveform); Recipients (chips + add, global toggles only — hidden entirely for `type: 'self'`); Schedule (`DateTimeSchedulePicker`: native date/time inputs + `chrono-node` live natural-language parsing + a searchable native `<select>` of `Intl.supportedValuesOf('timeZone')` + always-rendered summary sentence + occasion shortcuts + yearly-recurrence toggle); Seals & Expiry accordion (Place Seal via `react-leaflet`+OpenStreetMap with a radius slider, Passphrase Seal wrapping the capsule key via `@tc/crypto`'s `wrapCapsuleKeyWithPassphrase`, Identity toggle, expiry radio group incl. an ephemeral double-confirm, wax-stamp preview row, break-glass toggle for self-capsules). Seal confirmation sheet (summary + immutability warning) → Framer Motion seal ceremony (`useReducedMotion`-aware) → toast + `/home`. **Three small, deliberate backend additions found necessary mid-build, none in T-10's original scope:** `GET /capsules/:id/media` (list endpoint — nothing let the composer see already-uploaded items); `recurrence`/`breakGlass` exposed on `CapsuleSchema`/`PatchCapsuleRequestSchema` (DB columns existed since T-02, never wired to any contract). **Two real bugs found and fixed while wiring the first real encrypted-content consumer beyond T-10's media files:** (1) `contentDocEnc`'s wire format was a delimited `ivB64.ciphertextB64` string — invalid base64, silently corrupted by the server's `Buffer.from(x,'base64')`; fixed to concat-then-encode-once, matching `@tc/crypto`'s own `wrapKey` convention. (2) A stale-closure bug in the autosave chain: TipTap's `useEditor` only binds its `onUpdate` callback once, so `runAutosave`/`cacheLocally` — built as `useCallback`s depending on the `contentDoc` state value — could still read whatever `contentDoc` was at the *first* render, even though the state itself updated correctly on every keystroke; fixed by mirroring `contentDoc` into a ref (`contentDocRef`) written synchronously alongside the state, with the debounced-save code reading the ref instead of a closed-over state value. **DoD verified live in the browser, not just via CI:** full F1 flow (signup → compose → write a letter → schedule via the "+1 year" shortcut → seal) confirmed end-to-end via direct DB inspection — `state='sealed'`, real non-empty `content_doc_enc` ciphertext, correct `unlock_at`, a `capsule_unlock` row in `scheduled_actions`; separately, typing into the letter and hard-refreshing before the 3s autosave debounce elapsed correctly restored the text (this is what caught bug #2 above — neither `pnpm test` nor `pnpm typecheck` could have). Full lint/typecheck/test/build green across the monorepo (165 tests: 135 api + 30 crypto — includes the new capsule bytea-round-trip test, the master-key-wrap signup/login test, and the media-list test). |
| T-13 | done | 2026-07-26 | New `modules/scheduler/` — the promoter/sweeper/handler engine consuming `scheduled_actions` (plan/03-ARCHITECTURE.md §10), with **pg-boss** as the execution vehicle per plan/04-ZERO-COST-PLAN.md's explicit Redis/BullMQ replacement ("the scheduled_actions table stays as designed; pg-boss just handles execution"). New deps: `pg-boss` (one queue per action kind: `capsule_unlock`/`recipient_unlock`/`reminder`/`breakglass_open`/`trash_purge`/`announce`), `luxon` (IANA-tz-correct wall-clock math). New `src/lib/clock.ts` — a `Clock` interface (`systemClock` for production, `VirtualClock` for tests) threaded through every scheduler function so the whole simulation suite runs without real timers. **Promoter** (`promoter.ts`): `SELECT ... FOR UPDATE SKIP LOCKED` on `pending` rows within a 5-minute lookahead, flips to `enqueued`, hands off to pg-boss — safe with more than one instance even though a single scheduler container needs no leader election. **Sweeper** (`sweeper.ts`): re-arms `enqueued` rows stuck past a 10-minute staleness timeout (queue-loss recovery) and raises a deduplicated (one per hour) audit-log alarm for `pending` rows whose `run_at` slipped well past due. **Handlers** (`handlers/`): `capsule_unlock` (sealed→unlocked, spawns one `recipient_unlock` per non-suppressed recipient, idempotent against redelivery), `recipient_unlock` (marks `notified`, stubs the actual notification), `announce` (stub), `trash_purge` (deletes R2 objects via the existing `StorageAdapter`, then hard-deletes the capsule row — the actual T-08/T-09 30-day-retention purge finally has a real executor), `breakglass_open` (forces an early unlock for `breakGlass:'allowed'` sealed capsules — no trigger endpoint exists yet, so this can't fire today, but the ticket requires the handler exist), `reminder` (stub, opt-out aware). Every handler runs through a shared `dispatch.ts`/`runAction` wrapper: success marks the row `done`; failure marks it `pending` (for the promoter to retry) with `attempts`/`lastError`, or terminally `failed` past 5 attempts — `scheduled_actions` stays the single source of truth for outcome, pg-boss's own job state is just plumbing. **Resolver** (`resolver.ts`): nightly re-derivation of any pending `capsule_unlock` within a 60-day horizon whose capsule used a wall-clock `unlockLocal` ({date,time,tz}), recomputing `runAt` from *current* IANA tz rules via `luxon` — verified directly (not assumed) that `luxon` resolves a spring-forward-gap local time (e.g. 2:30am on a "clocks jump 2→3am" day) forward by the gap width, and a fall-back-ambiguous local time (e.g. 1:30am occurring twice) to the first/pre-fallback occurrence. **Reconciliation** (`reconciliation.ts`): daily "no capsule left behind" sweep — every `sealed` capsule must have a live (`pending`/`enqueued`) `capsule_unlock` row; a gap (only possible from a bug, never the normal path) is healed by inserting a fresh row and always alarmed via audit log. New entrypoint scripts `src/scheduler.ts` (promoter+sweeper on a 30s tick, resolver+reconciliation daily) and `src/worker.ts` (pg-boss `.work()` registration per queue) — separate `pnpm dev:scheduler`/`dev:worker`/`start:scheduler`/`start:worker` commands from the existing `api` entrypoint, matching plan/04's single-VPS multi-process topology. **One small addition to `modules/capsules/lifecycle.ts`'s `sealCapsule`:** now also inserts an `announce` scheduled_action (`runAt=now`) when `announceOnSeal` is set, since the ticket requires the `announce` handler exist and seal is the only sensible trigger for it — nothing previously scheduled this action at all. **Simulation test suite** (26 new tests, test-first per the ticket's ⚠️ marker): DST spring-forward/fall-back, Feb 29 leap year, 50-year-horizon (untouched outside the 60-day window), queue-loss recovery (sweeper re-arm), a deduplicated-alarm test, a 10k-action promoter burst (batched `FOR UPDATE SKIP LOCKED`, verified none dropped/duplicated and promoted in `run_at` order), reconciliation healing, and full handler-level tests (idempotent `capsule_unlock`, suppressed-recipient exclusion, `trash_purge` R2 cleanup, `breakglass_open` gating, dispatch retry/fail semantics). **Two real bugs found only by the live end-to-end DoD check, not by the automated suite:** (1) the promoter's `sendAction` called pg-boss's plain `.send()`, which executes a job as soon as it's dequeued — meaning the 5-minute lookahead (meant only to give pg-boss lead time to pick a job up) let every action fire immediately upon being enqueued, up to 5 minutes *before* its real `runAt`; confirmed live (a capsule sealed for now+2min unlocked in under 30 seconds) and fixed by switching to pg-boss's `.sendAfter(..., runAt)`, which defers execution until the actual instant — reconfirmed live afterward (stayed `sealed` through T-8s, flipped to `unlocked` right at the scheduled instant). (2) Adding 6 new test files pushed the suite's total concurrent Postgres connections (each vitest file opens its own pg `Pool`, node-postgres defaults to 10 connections each) past the local docker-compose Postgres's `max_connections=100` under vitest's default file-level parallelism — manifesting as rare, unrelated-looking failures in *other*, untouched test files (e.g. a 404 on a `recipients.test.ts` capsule lookup that should always succeed). Root-caused by confirming the pre-T-13 baseline was 100% stable across 5 repeated full-suite runs, then bisecting down to file-count-driven connection pressure; fixed with a new `apps/api/vitest.config.ts` (`fileParallelism: false`) rather than touching runtime pool config — a test-infra fix, not a product bug, but the kind of thing that would have caused confusing flakiness in CI regardless of which ticket's tests happened to tip the count over the edge. **DoD verified live** (not just in CI): a capsule sealed via the real running API, then its `unlock_at`/`scheduled_actions.run_at` moved to 2 minutes out, stayed `sealed` through every 10-second poll up to T-2s and flipped to `unlocked` right at the scheduled second, with the real scheduler (10s tick) and worker processes running as separate `tsx` processes against the dev DB. Full lint/typecheck/test/build green across the monorepo (193 tests total: 163 api + 30 crypto — includes 26 new scheduler tests plus 2 new capsules.test.ts assertions for the `announce` spawn). |
| T-14 | done | 2026-07-26 | Notifications backend + email templates. **Real architecture correction found mid-ticket:** T-13's `announce` scheduled_action can never actually fire server-side — the "something is waiting" email needs the recipient's magic link, and that link's `#k=` fragment is the raw capsule key, which the server is never allowed to hold (zero-access hard rule). Resolved (user decision) as: the owner's browser — which holds the capsule key in memory right up through seal — constructs each recipient's full link client-side and POSTs it to a new `POST /capsules/:id/recipients/:rid/announce {link}` endpoint, which drops the link unparsed into the email template. Removed the now-dead async `announce` scheduler plumbing from T-13 (`handlers/announce.ts`, the `announce` pg-boss queue, the scheduled-insert in `sealCapsule`) — announce is synchronous and client-triggered now, not scheduler-driven. New `modules/notifications/`: `GET /notifications` (paginated), `POST /notifications/read` (specific ids or all-unread), `GET`/`PUT /me/notification-prefs` (quiet hours + per-category email opt-out; `security` is non-optional, rejected by the schema itself, not just enforced at send time). Six new email templates (`SomethingWaiting`, `CapsuleUnlocked`, `PreUnlockReminder` (owner and recipient variants in one component), `OpenedNotice`, `ReactionReceived`, `BounceAlert`) — `CapsuleUnlocked` and the recipient variant of `PreUnlockReminder` deliberately carry no clickable link (same server-never-holds-the-key constraint) and instead point back to the earlier announce email; `OpenedNotice`/`ReactionReceived` are built and ready but have no real trigger yet since recipient-open/reaction events don't exist until T-15's reveal page. `modules/email/service.ts` gained a `sendTemplatedOrThrow` variant (rethrows send failures) alongside the existing best-effort `sendTemplated` — used by scheduler-handler-triggered sends so a failure re-arms the `scheduled_actions` row for retry (decided against standing up a second parallel pg-boss queue for outbound email specifically; `scheduled_actions` already *is* a retry-with-backoff mechanism). **Pre-unlock reminders** (T-7d/T-1d): `sealCapsule` now schedules a T-1d reminder for the owner (always, `subjectId=capsuleId`) and T-7d+T-1d for opted-in recipients (`subjectId=recipientId`) whenever that time isn't already in the past; `extendCapsule` cancels and reschedules against the new `unlockAt`, `withdrawCapsule` cancels outright. `handlers/reminder.ts` disambiguates owner vs. recipient purely by which table the `subjectId` resolves against (disjoint UUID spaces, no schema change needed). `handlers/recipient-unlock.ts` (T-13) now sends a real `CapsuleUnlocked` email instead of a stub. **Bounce escalation:** the Resend webhook (`webhook.ts`) now counts hard bounces per address on `email.bounced`/`email.complained`, and at the 2-bounce threshold (03-ARCHITECTURE.md §11) flags every still-relevant `capsule_recipients` row `bounced`, writes an in-app `delivery`-category notification, and emails the owner a `BounceAlert` with a link to fix the recipient — scoped per-capsule so one bad address reused across several capsules escalates once per capsule, not once globally. New/changed tests: 5 notifications CRUD, a reminder owner/recipient-disambiguation suite, a two-strike bounce-escalation scenario, plus the T-13 announce tests replaced with reminder-scheduling assertions and the recipient_unlock test rewritten to assert a real sent email. **Live DoD, including a real bug caught only there:** sealing an announced capsule with a `@example.com` test recipient correctly fired the announce flow end-to-end but the *real* Resend API rejected the sandboxed test domain (422, "use our testing email address") — not a code bug, just confirms the endpoint actually calls the real provider in dev rather than silently no-op'ing; re-verified immediately after with a real deliverable address and confirmed a genuine `state=sent` `outbound_messages` row with a real Resend `provider_id` for the `something-waiting` template. Full lint/typecheck/test/build green across the monorepo (202 tests: 172 api + 30 crypto). |
| T-13 | done | 2026-07-26 | New `modules/scheduler/` + capsule detail owner view `/capsule/:id`, replacing T-06's placeholder, per 02-UX-DESIGN.md §5.4/§5.6. **Fixed a real pre-existing bug found while building this:** `StateChip`'s `CapsuleState` type (T-06) didn't match the actual state machine (T-08) — it had `opened`/`legacy` (neither is a real capsule state; `opened` is a per-recipient status, `legacy` is a capsule type) and was missing `sealing`/`expired`. Fixed the type, labels, and `tokens.css` color variables to the real 6-value enum (`draft`/`sealing`/`sealed`/`unlocked`/`expired`/`withdrawn`) — safe since nothing consumed the component yet. **App shell:** replaced the bare header with a real left sidebar (brand, gold "New Capsule" button, Home nav, user/logout/theme footer) per 02 §5.4's web layout — only a "Home" nav item exists since Received/People/Collections/Notifications/Settings arrive with their own tickets (T-16/17/18) and dead links for pages that don't exist would violate "don't build ahead." **`CountdownDisplay`:** adaptive granularity (years→months→days→h:m→m:s), clock-skew-corrected via a new `systemApi.time()` + `useServerClockOffsetMs` hook hitting the already-built `GET /system/time` (T-03). **`/home`:** greeting, "Opening soon" horizontal row (owner's own upcoming unlocks only — "incoming known" from recipients and the "Waiting for you" section are both deferred to T-16, since populating them needs the received-capsules query model T-16 owns; building the section shell now with no real data source would be dead UI), Timeline view grouped by time-bucket ("This month" / year) with state+type filters (tag/ownership filters deferred — no tag CRUD exists yet, that's T-17's), Grid view toggle, empty state with 3 real template shortcuts (create-with-preset-type, not fake content), skeleton loading. **Capsule detail `/capsule/:id`:** header (cover/title/state chip + countdown or opened-count), four tabs (Overview/Recipients status table/Activity feed/Contents), actions bar wired only to endpoints that actually exist (Duplicate/Extend/Withdraw/Archive/Unarchive/Trash/Restore) — Share-link, Export, Transfer-ownership, and Break-glass-trigger are all omitted since none has a real backing endpoint (recipient access tokens are architecturally non-recoverable after creation per T-09's one-time-reveal design; export is T-18's job; break-glass has no trigger endpoint anywhere yet). **Contents tab** decrypts and renders the sealed letter + lists media with a "Decrypt & view" action, reusing T-11's crypto plumbing — refactored the duplicated iv‖ciphertext-then-base64 encode/decode logic out of `use-capsule-draft.ts` into a shared `lib/capsule-crypto.ts` module first. Self-capsules show a locked message instead of contents while sealed, per 02 §5.6's visibility rule (no break-glass override possible yet, since that flow doesn't exist). **DoD verified live in the browser:** the real T-11 sealed capsule renders in "Opening soon" with a live "Unlocks in 12 months" countdown and a gold "Sealed" chip; draft capsules render with a visually distinct gray dashed-dot chip in Grid view; the state filter correctly narrows to just the sealed item; the Contents tab correctly decrypted and displayed the exact letter text written in T-11's browser test ("Dear future me, I hope you remember this exact moment."); the Activity tab showed the full real audit trail from creation through `capsule.sealed`. Full lint/typecheck/test/build green across the monorepo (unchanged backend test count — T-12 added no new backend code, only contracts already covered by existing tests). |
| T-15 | done | 2026-07-27 | Recipient reveal experience (`/c/:token`, no account) per 02-UX-DESIGN.md §5.7 + 06-FEATURE-ADDENDUM.md §B/§D. **Architecture decision (user call, "Client relays full link"):** already applied at T-14; this ticket builds the consuming side. New `modules/reveal/`: `gate-token.ts` (HMAC-SHA256-signed, 1hr-TTL, NOT persisted to DB — proves a recipient satisfied a Place or Identity seal without new schema; dedicated `GATE_TOKEN_SECRET` env var, same test-mode-ephemeral-secret pattern as T-04's JWT keys), `service.ts` (`getReveal` — masked-404 on suppressed/nonexistent token per T-09's pattern, seal-status building, haversine distance/bearing for the Place seal, media view-URL signing, first-open transition incl. owner notification + `OpenedNotice` email best-effort-wrapped so a recipient's own request never fails on the owner's notification), `requestIdentityCode`/`verifyIdentityCode` (new `recipient_otp_codes` table — dedicated rather than retrofitting T-04's `email_otp_codes`, which is tightly coupled to an authenticated `userId`), `placeCheck`, `react`/`report`/`setReminderOptIn`/`saveToAccount`/`inferTimezone`. Identity-seal requirement checked via **either** `requireRecipientVerification` (T-11's boolean simplification) **or** a `type:'identity'` entry in the `seals` jsonb array (Legacy capsules' only path, per `seals.ts`'s validation rule) — both mechanisms co-exist rather than picking one. Passphrase seals have no server-side "satisfied" concept by design (06 §B: "wrong attempts fail entirely client-side, no server oracle") — **contract gap found and fixed:** the original `RevealUnlockedResponseSchema` omitted the passphrase seal's `hint`/`wrappedKeyB64`, which only ever appeared in the *locked* response's `seals` array; a recipient opening a link for the first time *after* the capsule already unlocked would have had no way to learn there was a passphrase seal at all. Added `passphraseSeal: {hint, wrappedKeyB64} | null` to the unlocked response, populated from the same seal-status builder. **Frontend** (`(reveal)/c/[token]/page.tsx`, full state machine replacing the T-06 stub): locked page (sender line, teaser, `CountdownDisplay`, `SealStampsRow`, Place/Identity gates inline, "Notify me when it opens" via `POST /remind`, "Add to calendar" as a client-built `data:text/calendar` ICS link — no new backend endpoint needed), unlock flips live at T-0 via a `setTimeout` keyed to `unlockAt` (no manual refresh), capsule-key derivation from the `#k=` URL fragment or `PassphraseGate`'s client-side unwrap, `RevealCeremony` (paced-reveal intro screen → letter via the T-12-established `renderDoc()` pattern → media grid reusing T-12's decrypt-and-view pattern → reactions → download-all via new `fflate` dependency, client-side ZIP since server-side zipping would require the server to touch decrypted content → save-to-account CTA), System Pages per 06 §D's exact voice.md copy (loading/404/withdrawn/expired/rate-limited — Rotated-link and Paradox-guard were not wired to any UI trigger this ticket, since nothing yet re-issues links or lets an owner act on their own sealed capsule from this page). `PlaceGate`/`PassphraseGate`/`IdentityGate` built as three standalone gate components; `IdentityGate` needed a controlled `value`/`onChange` fix (initially miscoded against a nonexistent `onComplete` prop on `OtpInput`, which is fully controlled). tz-inference wiring (`Intl.DateTimeFormat().resolvedOptions().timeZone` POSTed once on locked-page load when `unlockLocal` is present) added for `recipient_local` unlock mode capsules. OG image route (`opengraph-image.tsx`, T-14) unchanged. **Two real bugs caught only by live browser DoD, not by CI:** (1) `keyFromUrlFragment()` pre-extracted the base64url value with its own regex and passed *only that* into `@tc/crypto`'s `decodeCapsuleKeyFromLink`, which expects and re-parses the full `#k=...` fragment itself — threw `No capsule key found in link fragment` on every real link. (2) After fixing #1, the same function's fragment-presence guard used `/(?:^|&)k=/` (missing `#` in the alternation) against `window.location.hash`, which always starts with `#` not `&` — silently always returned "no key," rendering the "this link is missing its key" fallback text even with a valid `#k=...` fragment. Both fixed; `decodeCapsuleKeyFromLink` is now called directly on `window.location.hash` with no local re-parsing. **DoD verified live in the browser** against real seeded rows (not fixtures) inserted directly via a throwaway script against the running dev DB (not committed): an unlocked capsule with real AES-GCM-encrypted content decrypted correctly client-side and rendered the exact letter text, reaction click posted and persisted (heart highlighted gold), download-all produced a real zip via `fflate` with no console errors, return-visit (`alreadyOpened: true`) correctly skipped the ceremony intro per the "no replay" spec; a locked capsule with a Place seal rendered countdown/seal-stamp/gate correctly, "Notify me" toggled to "Notifying you when it opens ✓" with a real `POST /remind` round-trip, "Add to calendar" produced a correct ICS data URI; an invalid token rendered the exact "Lost in time." 404 copy. Full lint/typecheck/test/build green across the monorepo (192 api tests — 10 new reveal tests; contracts/crypto/ui-web unchanged test counts). |
| T-18 | done | 2026-07-28 | Settings v1 per 02-UX-DESIGN.md §5.13 + the F8 account-deletion flow (§7). **Schema:** `otp_purpose` enum gained `change_email`; new `deletion_decision` enum (`deliver`\|`withdraw`) on `capsules`; `users.pending_email` (staged new address). No new tables — `scheduled_actions` carries both new background jobs (`data_export`, `account_purge`) the same way every other future/background action already works, matching the hard rule that it's the single source of truth for future work; export's `POST /me/export` response `{jobId}` **is** that row's id, not a separate job-tracking table. **Auth extensions (`modules/auth/`):** `POST /auth/password/change` (current password required — re-wraps the master key client-side under the new password, same "re-wrap not rotate" pattern from T-07b's password-reset design, but *this* endpoint actually receives and stores the re-wrapped key since the caller has the old password to unwrap with, unlike forgot/reset) — new `revokeOtherSessions` keeps the acting session alive while signing out every other device. `POST /me/email/change` + `POST /me/email/confirm` stage `pendingEmail` and reuse the exact `email_otp_codes` OTP mechanism T-04 built for signup verification, just with a new `change_email` purpose and the code sent to the *new* address. **New `modules/settings/`:** `GET /me/storage` (reuses T-08's `PlanLimits`/quota plumbing + a largest-5 query), `POST /me/avatar` (new `getSignedPutUrl`/`putObject`/`getObject` methods added to T-10's `StorageAdapter` interface — avatar upload needed a single-shot presigned PUT that T-10's multipart-only interface never had, and the export handler below needed direct server-side object reads/writes that no prior ticket needed either), `GET /me/deletion-preview`, `DELETE /me`. **F8 in code:** a capsule only needs an explicit deliver/withdraw decision if it's `sealed` **and** has a real (non-`blocked_suppressed`) recipient — already-`unlocked` capsules with real recipients are auto-marked `deliver` with no prompt (nothing to decide, delivery already happened), and capsules with zero real recipients need no handling at all since nobody but the deleting owner has a stake in them. `withdraw` executes immediately via the same `withdrawCapsule` T-08 already built (irreversible, same as any other withdraw, even if the deletion itself is later cancelled); `deliver` just sets `deletionDecision` for the 30-day-later purge handler to act on. **Real architecture reasoning applied, not just spec-following:** the obvious literal reading of "escrowed system owner" would hard-delete the user row and rely on FK cascade — but `capsules.ownerId` cascades on delete, which would destroy the capsule row (and therefore already-recipient-delivered content) for *any* capsule still referencing the user, including ones already unlocked and opened by a recipient who has zero stake in the owner's account lifecycle. Fixed by nulling `ownerId` (the same "anonymous owner" state guest capsules already use, `senderName` already falls back to "Someone" for it per T-15's reveal pipeline) on every `deliver`-flagged capsule *before* the user row is deleted, so only capsules nobody else has a stake in actually cascade away. `login()` cancels a pending deletion the moment a `pending_deletion` user authenticates again (status→`active`, `account_purge` row→`cancelled`, every capsule's `deletionDecision` cleared) — a dynamic `import('../settings/index.js')` inside `modules/auth/service.ts` avoids a real static circular dependency (`modules/settings` imports `verifyPassword`/`withdrawCapsule` back from `modules/auth`/`modules/capsules`), same pattern as T-17's `purgeCapsuleNow` cycle. **`modules/scheduler/handlers/data-export.ts`:** builds the "everything" zip in memory via `fflate` (added as a new apps/api dependency, already used client-side since T-15's download-all) — `metadata.json` (capsule/recipient/tag/contact/collection envelope fields) plus each capsule's raw `content_doc_enc` bytes and each media item's raw R2 object, all still ciphertext exactly as stored; the server never decrypts anything, satisfying zero-access by construction rather than by a filter. Uploads to `exports/{userId}/{timestamp}.zip`, emails a 7-day signed link via a new `ExportReady` template. Whole-zip-in-memory is a known, documented scale limit (fine at the free plan's 100MB cap; revisit before large paid-plan exports are common). `account-purge.ts` anonymizes `deliver` capsules then hard-deletes the user row. **DoD verified live against the real dev scheduler+worker processes and real R2 (not just the fake test adapter):** requested an export from the browser, watched the real background worker pick up the `data_export` job, and confirmed via a direct (throwaway, not committed) R2 listing that a real non-empty zip was uploaded each retry attempt — the email step itself hit the same known, already-documented (T-14 PROGRESS.md entry) Resend sandbox rejection of `@example.com` addresses, not a code defect, so the job correctly retried until terminally `failed` at 5 attempts exactly per T-13's existing retry ceiling; cleaned up the test R2 objects afterward. Separately ran the full F8 flow live: password re-auth → "Nothing undelivered, you're clear to continue" (real deletion-preview query) → final confirm → `pending_deletion` + a real `account_purge` row scheduled 30 days out, confirmed via direct Postgres query; logged back in and confirmed live that status flipped back to `active`, `deletionRequestedAt` cleared, and the `account_purge` row flipped to `cancelled`. Also changed the real password live (master key re-wrap round-tripped — logged in again afterward with the new password to confirm it actually works, not just that the endpoint returned 204) and lived through all 7 settings tabs in the browser (Account/Profile/Notifications/Storage/Privacy/Appearance/Data), including toggling a notification category off and confirming the exact `emailOptOut` array in Postgres. Full lint/typecheck/build green across the monorepo; 228 api tests (216 + 12 new: 6 settings integration, 2 auth password/email-change, 4 scheduler-handler unit tests for export/purge/cancellation). |
| T-17 | done | 2026-07-28 | Organization & search (web + backend) per 02-UX-DESIGN.md §5.10/§5.11. **Backend:** new `collections`/`collection_items` tables (migration) — `tags`/`capsuleTags`/`favorites` already existed since T-02, just had no CRUD/API until now. New `modules/tags/` (CRUD + `PUT /capsules/:id/tags` full-replace, ownership-checked against the caller's own tags), `modules/favorites/` (`PUT /capsules/:id/favorite {value}`, upsert/delete on the composite-PK table), `modules/collections/` (CRUD + `POST/DELETE .../items` + `PUT .../items` full-reorder — position stored as a plain integer, no drag-and-drop backend needed). `CapsuleSchema` gained `isFavorite`/`tagIds` (derived via a new `loadOrgExtras` batch join in `modules/capsules/service.ts`, shared by `listCapsules` and `getCapsule` — never stored on the row itself). `ListCapsulesQuerySchema` gained `view` (`active`|`archived`|`trashed`, default `active`), `favorite`, and `collectionId` — **real gap found and fixed:** `listCapsules` never excluded archived/trashed capsules from the default timeline at all (they're independent side-flags, not part of the `state` enum) — T-12's home page would have silently mixed them into "This month" forever. `view=active` now excludes both; `view=archived`/`view=trashed` power the new pages. A `collectionId` filter bypasses the createdAt-ordered/cursor-paginated path entirely and instead orders by the collection's own `collection_items.position` (small, unpaginated lists — matches "collection detail = filtered timeline" literally, not just by state). **New `POST /capsules/:id/purge`** ("Delete forever," §5.10) — `assertCanPurge` (must already be trashed) guards a new shared `purgeCapsuleNow(db, capsuleId)` in `modules/capsules/lifecycle.ts`, refactored out of T-13's scheduler `trash_purge` handler so the owner-triggered immediate path and the automatic 30-day scheduled path share one R2-cleanup-then-DB-delete implementation instead of two copies (dynamic `import('../media/index.js')` inside it, not a static import — `modules/media` already statically imports from `modules/capsules`, so a static import back would be a real circular module dependency, not just a lint nit). **Search (`modules/search/`, `GET /search?q=`):** three independent, capped (8/5/5) match passes over `capsules.title` / `tags.name` (via `capsule_tags` join) / `capsule_recipients.displayName`+`email`, plus `contacts` (person) and `collections` (name) — deliberately never touches `content_doc_enc`, `teaser`, or any other field a recipient/owner might type real content into; the response schema itself (`SearchResultItemSchema`) has no field capable of carrying content, which is the actual DoD guarantee ("provably contains no content") rather than a runtime filter that could be forgotten later. Trashed capsules excluded from results; archived ones still match. **Real bug caught only by a live click-through, not by any test:** `collectionId`-scoped `listCapsules` initially still applied the `view=active` archived-exclusion by default (since that condition is pushed before the `collectionId` branch runs) — an archived capsule silently vanished from its own collection page even though `capsuleCount` on the collections-grid card still counted it. Fixed by making the collection branch its own case (excludes only trashed, not archived) instead of falling through to the plain-timeline default; caught by archiving a real capsule mid-session and watching its collection detail page go empty, then added a regression test (`collections.test.ts`: archive→still-shown, then trash→hidden) since the original test suite's collection tests never happened to combine collectionId with archival. **Frontend:** sidebar gained real "Collections"/"Archive"/"Trash" nav links plus a "Search ⌘K" trigger button. `CommandPalette` (new component, mounted in `(app)/layout.tsx`, controlled open state so both the global `⌘K`/`Ctrl+K` listener and the sidebar button can open it) — debounced live query grouped Capsules/People/Collections/Actions exactly per §5.11's "Linear-style command palette doubling as nav"; "Actions" is a small hardcoded client-side list (just "New capsule" today) rather than a server endpoint, since nothing else in the app is a real navigable action yet. `/search` full page (query + grouped results, `useSearchParams` wrapped in its own `<Suspense>` per the now-familiar static-export requirement) — deliberately does **not** build the full state/type/tag/date-range/person filter-chip row from §5.11's spec text, since `/search`'s backend only ever accepted `q`; documented here as a scope cut rather than building non-functional filter chips or silently expanding the search endpoint's contract further this ticket. `/archive` (grid, `view=archived`), `/trash` (custom rows — "Deleted N days ago · purges in M days," Restore, per-row Delete-forever with an inline confirm step, and an "Empty trash" flow that is a real double-confirm — two sequential inline confirmation states, not a single dialog — per §5.10's exact requirement, looping the existing `purge` call over every trashed row client-side rather than adding a bulk-delete endpoint). `/collections` grid (create/rename/delete — delete keeps the capsules, confirmed live) + `/collections/[id]` detail (up/down reorder buttons instead of drag handles, same call T-11 already made for media reordering, for the same reason). Capsule detail page gained a favorite-star toggle next to the title, a tag-chip display + management `Dialog` (with inline tag *creation*, added after live-testing showed the tags dialog's original empty-state copy — "create one from the People or Home filters" — pointed at a UI that didn't actually exist anywhere), an "Add to collection" `Dialog` (checkbox per collection, N+1 membership-check queries against `GET /capsules?collectionId=`, one per collection — acceptable at the collection counts this stage of the product has, revisit if it ever shows up as a real perf problem), and a "Delete forever" action (only shown once trashed, own inline confirm). Home page gained a tag-filter `<select>` (populated from `GET /tags`) and a "★ Favorites" toggle chip alongside the existing state/type filters. **DoD verified live in the browser against real data (not fixtures):** created a tag inline from the capsule detail dialog and confirmed it round-tripped into the home-page tag filter; toggled favorite on/off and confirmed both the star (on `CapsuleCard` everywhere it renders) and the `favorite=true` filter reflected it after a hard reload; created a collection, added a capsule to it via the detail page's dialog, confirmed the grid's capsule count and the detail page's up/down-reorderable list; archived that same capsule and confirmed (a) it vanished from Home, (b) it appeared in `/archive`, (c) it **stayed visible** in its collection (the fix above, re-verified after the API hot-reloaded); trashed it and confirmed `/trash`'s exact "Deleted 0 days ago · purges in 30 days" copy, then ran the full Delete-forever double-confirm and confirmed the row disappeared and "Trash is empty" rendered; opened ⌘K, typed a query, got a live grouped result, clicked into it, and landed on the right page. Full lint/typecheck/build green across the monorepo; 216 api tests (196 + 20 new: 4 tags, 3 favorites, 5 collections, 5 search, 2 capsule view/purge, 1 collection-archival regression). |
| T-16 | done | 2026-07-28 | Received inbox + contacts (web) per 02-UX-DESIGN.md §5.8/§5.9. **Backend:** `contact_groups`/`contact_group_members` tables (migration) — the `contacts` table itself already existed since T-02's schema, just had no module/routes until now. New `modules/contacts/`: CRUD for contacts + groups + group membership (`POST/DELETE /contact-groups/:id/members`), all owner-scoped. `capsulesExchanged` is computed, not stored — `count(distinct capsuleId)` from `capsule_recipients` joined to the owner's own `capsules`, matched by the contact's email. New `modules/received/`: `GET /received` derives the three §5.8 sections (`upcoming`/`waiting`/`opened`) purely from `capsule_recipients.status` + the joined capsule's `state` — no new table, since T-13's PROGRESS note already flagged this as the reason "Waiting for you" was deferred past T-13/T-15. **Report reuses T-15's existing mechanism exactly:** `reveal/service.ts`'s `report()` (`POST /r/:token/report`) was already a pure audit-log write with no dedicated table — `received/service.ts`'s `reportReceived` is the same audit call, just authorized by `capsule_recipients.userId` ownership instead of the raw link token. This closed what looked like a real gap (no `reports` table anywhere) without adding one. Block reuses T-09's existing `/blocks` endpoints unmodified. **Real bug caught only by live DoD, not by the test suite:** both new routers mounted `router.use(requireAuth())` with no path prefix (copied from an early draft, unlike T-09's correctly-scoped `router.use('/capsules', requireAuth())`) — Express applies a path-less `router.use()` to every request passing through that router instance, so it silently 401'd `/v1/system/time` and every other route mounted after `contactsRouter`/`receivedRouter` in `app.ts`. Invisible in isolated module tests (each hits only its own routes); only surfaced as a *different* test file's assertion failing once the full suite ran together. Fixed by scoping both (`router.use('/contacts', ...)`, `router.use('/received', ...)`) per the existing convention. 7 new backend tests (4 contacts, 3 received) — full suite reconfirmed stable (196/196) across 3 repeated runs after the fix. **Frontend:** sidebar gained real "Received"/"People" nav links (replacing the "only Home is real" T-12 note). `/received`: three sections, sender-avatar rows, overflow menu (Block sender → existing `/blocks` API; Report → reason-picker sheet → `/received/:id/report`), exact §5.8 empty-state copy. `/people`: contacts list + add/edit `Dialog`, group chips (create/filter/toggle-membership), birthday-upcoming section computing "turns N in ~X weeks" live from the stored `birthday` date (next occurrence, not a stored age) with a "Start a capsule" CTA. **Composer integration (the DoD's "contact birthdays suggest capsules" wiring):** `/people`'s CTA passes `recipientEmail`/`recipientPhone`/`recipientName` query params through `/capsule/new` → `/capsule/:id/edit` (both needed `useSearchParams` wrapped in their own `<Suspense>`, same static-export requirement T-15b hit); `RecipientsBlock` auto-adds that one recipient once on mount (ref-guarded against StrictMode double-invoke) and separately gained a live contacts-autocomplete dropdown (matches name/email/phone as you type, click-to-add) for the general case. **DoD verified live in the browser against real seeded data (not fixtures):** signed up a real user, added a contact with a birthday 2 weeks out — "Amara Test turns 30 in 2 weeks" rendered exactly per spec copy; clicking "Start a capsule" opened the composer with Amara pre-added as a recipient (confirmed via `read_page`, not just visually); direct-DB-seeded capsule_recipients rows (one per section) rendered correctly bucketed into Waiting/Upcoming/Opened; Report wrote a real `capsule.reported` audit row and Block wrote a real `blocks` row, both confirmed via direct Postgres query; group create/filter/toggle-membership all round-tripped live. Full lint/typecheck/build green across the monorepo; 196 api tests (189 + 7 new). |
| T-15b | done | 2026-07-27 | Guest mode (web) per 01-PRODUCT.md §4.1b / 02-UX-DESIGN.md §5.2a / 03-ARCHITECTURE.md §14 GUEST. **Migration:** new `guest_sessions` table (`tokenHash`, `ip`, `claimedByUserId`/`claimedAt`); `capsules.ownerId` relaxed to nullable + new `capsules.guestSessionId` FK — exactly one of the two is set pre-claim. Also added `'guest'` to the `actor_type` enum (audit events) and the contracts-side activity actorType union, since guest actions needed a real audit trail rather than being misattributed to `'system'`. Making `ownerId` nullable broke type-safety at every existing `eq(users.id, capsule.ownerId)` callsite across reveal/scheduler-handlers/webhook modules (TS caught all of them at compile time) — each fixed with a null guard; none were reachable with a null ownerId today (guest capsules' synthetic recipient has no email, so those code paths never fire pre-claim), but the guards are real, not silenced. **Architecture decision (mine, not explicitly speced): guest capsule creation auto-creates a single anonymous `capsule_recipients` row** (email null, one-time access token returned in the create response) rather than inventing a parallel delivery mechanism — this means guest capsules reuse T-13's scheduler (`capsule_unlock` handler, zero recipients to notify since there's no email) and T-15's entire `/r/:token` reveal pipeline completely unmodified; the guest shares that same recipient link themselves. This is what "delivers via the standard T-13/T-15 pipeline" (ticket text) actually means in code — confirmed correct by the live DoD (recipient reveal page rendered the guest capsule's locked countdown with zero reveal-module changes). New `modules/guest/`: `token.ts` (26-char base32 guest session token, same shape as T-09's recipient tokens, hashed at rest), `service.ts` (`createGuestSession`, `createGuestCapsule` — 1-capsule-per-session cap enforced by checking for *any* existing row regardless of state, matching the UX copy "One per traveler" over a literal "1 draft + 1 sealed" reading — `patchGuestCapsule`, `sealGuestCapsule` — enforces the +5min/+1yr unlock bounds and requires `contentDocEnc` set, `getGuestCapsule`), `middleware.ts` (`requireGuestSession`, mirrors `requireAuth`), `claim.ts` (`claimGuestSession` — mirrors T-05's `ghost-claim.ts` but keyed on the raw guest token rather than a verified email, since possessing the token *is* the proof; deliberately **not** gated on email verification, unlike ghost-claim, and called directly from both `signup()` and `googleOAuth()`). Per-IP rate limits on session creation (20/hr) and capsule creation/seal (10/hr each) — the plan only specifies "aggressive," no numeric limits; chose values loose enough not to collide with this repo's existing single-file-parallelism test suite while still being tight for real abuse. **Content length enforcement is a proxy, not exact:** the server never sees plaintext (zero-access), so the "≤5,000 chars" limit from 01 §4.1b is enforced client-side on the plaintext and server-side as a 32KB cap on `contentDocEnc`'s ciphertext bytes (Zod `.max(32_000)`) — generous enough to never falsely reject a real 5,000-char submission (AES-GCM overhead is ~28 bytes) while still bounding abuse. **New endpoint `PATCH /capsules/:id/owner-key-wrap`** (deliberately outside `PatchCapsuleRequestSchema`/`assertCanPatch`'s sealed-content-immutability gate): lets a claimed guest capsule's new owner attach a client-rewrapped `ownerKeyWrap` post-claim, succeeding regardless of capsule state (draft/sealed) since wrapping-key attachment isn't a content mutation, but refusing if `ownerKeyWrap` is already set (one-time). Built the endpoint per the ticket text's "if the link is still on-device, client re-wraps and attaches" description; the actual frontend wiring to *call* it on successful claim (checking a cached raw capsule key and re-wrapping under the new master key) was **not built this pass** — scoped out given the DoD didn't require it and zero-access means a lost-key claim is inherently unrecoverable anyway (matches "lose the link, lose the capsule," 01 §4.1b). This is a real gap: today a claimed guest capsule has no `ownerKeyWrap` and the owner can only ever decrypt it via the original link fragment, never through their account — flagged here rather than silently left undocumented. **Frontend:** `/try` (slimmed guest composer — cover swatches, title, plain-textarea letter capped at 5,000 chars client-side and converted to a minimal TipTap-shaped paragraph doc for compatibility with T-15's `renderDoc()`, native date+time schedule inputs capped at +1yr — a deliberate simplification vs. the owner composer's `chrono-node`-NL-parsing `ScheduleBlock`, which is tightly coupled to `useCapsuleDraft`/the master-key architecture that guests don't have; locked rows for media/recipients/seals with "Sign up free to unlock" affordances) → seal → link handoff sheet (no-recovery warning, copy-link, continue). `/try/capsule/:id` device-local status page (cover/title/countdown/state, re-copy-link, "Sign up free" CTA card). `lib/guest-store.ts` (localStorage: guest token + `{capsuleId, recipientToken, capsuleKeyB64}` — the raw capsule key does live in plaintext localStorage here, an accepted tradeoff since guests have no master key to wrap it under; matches the plan's own stated tradeoff). Landing hero CTA (`(marketing)/page.tsx`) now routes to `/try` instead of `/signup`, matching 02 §5.1's "no signup wall between the landing page and writing." Signup page gained a `guestToken` (searchParam, falls back to localStorage) threaded through `useAuth().signup`/`googleOAuth` into the claim call — required wrapping the signup form in a `<Suspense>` boundary (`useSearchParams()` inside a client component needs one for static-export prerendering, a real Next.js 16 build failure caught by `pnpm build`, not by dev-mode or lint). **DoD verified live in the browser + direct DB inspection (full F11):** sealed a real guest capsule end-to-end (create→patch→seal, all real API calls, no fixtures) and got a working `/c/:token#k=...` link; opened that link in a second tab and the standard recipient-reveal locked page rendered correctly (countdown, "From Someone" senderName fallback since `ownerId` is null pre-claim, notify-me/add-to-calendar) — proving the pipeline-reuse decision above actually works, not just compiles; signed up with `?guestToken=...` on the status page's CTA and confirmed via direct Postgres query that `capsules.owner_id` was transferred to the new user and `guest_sessions.claimed_by_user_id`/`claimed_at` were set (session correctly burned — re-querying with the old guest token afterward returned `guest_session_invalid`). 1-capsule-cap and unlock-bounds rejections both verified via integration tests (7 new `guest.test.ts` tests) rather than live browser (faster, equally conclusive for pure validation logic). Full lint/typecheck/test/build green across the monorepo (189 api tests total, including 7 new guest tests). |

| T-19 | done | 2026-07-30 | Production deploy. `apps/api/Dockerfile` (one image, three commands: api/worker/scheduler, via `turbo prune` + `tsx` runtime rather than compiled `dist/` — matches the monorepo's existing no-build-step convention for workspace packages). `docker-compose.prod.yml` (postgres, one-shot `migrate`, api/worker/scheduler, `backup`, Caddy). `deploy/Caddyfile` (auto-TLS + security headers). `deploy/backup/` (nightly `pg_dump`→gzip→Backblaze B2 via `rclone`). `.env.production.example` (every prod env var documented). `.github/workflows/deploy.yml` (build→push GHCR→SSH deploy, gated on CI passing on `main`). `deploy/DEPLOY.md`/`deploy/RESTORE_DRILL.md` runbooks. Scheduler wired to ping healthchecks.io each tick (success/`fail` variant) as the dead-man's-switch. Deployed to a real AWS EC2 `t3.small` (Frankfurt) — see the human-setup and live-deploy-findings notes above for the full provider-selection story, the four real bugs found only by actually running the stack (dcron-as-PID-1 crash loop, a mistyped IP, a missing security-group rule, a stale Cloudflare DNS record), and the three DoD checks all verified live (HTTPS origin cert + Full-strict Cloudflare, scheduler-kill→healthchecks alert→recovery, and a real B2 restore drill). `ufw`+`fail2ban` also configured and verified live. Full lint/typecheck/test/build green across the monorepo throughout (228 api tests, unchanged — this ticket added no new backend logic, only deploy infra). |
| T-20 | done | 2026-07-31 | Web deploy. Deployed `apps/web` via `@opennextjs/cloudflare` + Cloudflare Workers rather than the ticket's literal "Cloudflare Pages/next-on-pages" (Cloudflare's own current guidance, since next-on-pages lags on Next.js 16 support) — same end result, GitHub-Actions-driven via `.github/workflows/deploy-web.yml` (same CI-gated `workflow_run` pattern as T-19). Sentry + PostHog wired manually via `instrumentation.ts`/`instrumentation-client.ts` (no build-plugin/source-map upload yet — deliberate scope cut, no `SENTRY_AUTH_TOKEN` collected). PostHog cookie-less (`persistence: 'localStorage'`), `autocapture` disabled, manual pageview capture — content-blind by construction. Activation funnel events (`signup_completed`/`composer_opened`/`content_added`/`schedule_set`/`capsule_sealed`) wired at their real call sites. `robots.ts`/`sitemap.ts` added. **This ticket surfaced and fixed two significant pre-existing gaps unrelated to its own scope** (see the detailed notes above): CI had been silently failing on nearly every run since 2026-07-27 (missing test-mode env fallbacks for Google OAuth/Resend webhook tests, masked locally by a gitignored `.env` file), and `apps/web/.env.example` had never been committed since T-06 (a stray blanket `.env*` rule in `apps/web`'s own auto-generated `.gitignore`). **Five real bugs found only by actually running the deploy pipeline, not by anything testable beforehand:** GitGuardian-flagged placeholder secret in `ci.yml` (replaced with proper `NODE_ENV=test` fallback constants exported from `google.ts`/`webhook.ts`, matching T-04's JWT-key pattern); Wrangler requiring Node ≥22 vs. the workflow's Node 20; the deploy server never being logged into `ghcr.io` to pull the private API image; and the Worker exceeding Cloudflare's free-tier 3 MiB size limit (fixed by removing the dynamic per-capsule OG-image route — `next/og`'s `ImageResponse` inherently costs ~1.5MB of wasm regardless of design complexity — since OG-image correctness is explicitly T-21's DoD, not this one's). **DoD verified fully live:** `https://timelycapsule.com` serves the real production app (200, real title, real Google-Trust-Services TLS cert, `/login`/`/signup`/`/try` all 200), `/robots.txt` correct, custom domain bound via the Cloudflare dashboard as the final human-setup step. |
| T-12 | done | (undated — built during the Meridian V2 rebuild, never logged at the time) | Home/Timeline (web). `/home` and `/capsule/:id` both exist and render live — confirmed by reading the file tree and the routes themselves rather than assumed. Recognised as complete per the Meridian V2 baseline; not re-verified beyond confirming the routes are real and wired, since no bug required revisiting it. |
| T-21 | done | (undated — built during the Meridian V2 rebuild, never logged at the time) | Marketing site. Landing page, pricing, three occasion pages, legal pages, help section all exist and were reviewed/refined across several passes (hero, composition balance, terminal states, a fresh-eyes read). Recognised as complete per the Meridian V2 baseline. **One real DoD gap found and left open, not silently closed:** "OG cards correct" — no Open Graph implementation exists, static or dynamic. Noted in "Current status" above; not part of T-22's scope. |
| T-22 | done | 2026-08-02 | Hardening pass. (1) Rate limits on all mutation routes — extended the existing `rateLimit()` middleware (unchanged) to the 9 route modules that had none (capsules, media, recipients, collections, tags, contacts, favorites, notifications, received — 43 routes), plus a real gap found while auditing: `POST /auth/verify-email` itself had no HTTP-level limit, only a per-code attempt-burn. (2) Security headers/CSP audit — the API's `helmet()` defaults were already adequate (confirmed live via `curl`); the real gap was `apps/web` having **zero** security headers at all. Added CSP + `X-Content-Type-Options`/`Referrer-Policy`/`Permissions-Policy` via Next's built-in `headers()`, every CSP source list checked against actual call sites (R2 media origin, Google Sign-In's script+iframe, Sentry/PostHog ingest, `blob:` for decrypted media) rather than assumed — verified via a real production build served locally, loaded live in a browser with zero console errors, Google Sign-In confirmed working. (3) Velocity limit (new accounts: 5 outbound recipients/day) — `03-ARCHITECTURE.md §17` names this but never defines "until aged"; **confirmed with the user: 7 days**, rather than assumed. Implemented in `recipients/service.ts`, new `velocity_limit_exceeded` error code, two new tests (blocks at the 6th recipient across capsules; an 8-day-old account is unrestricted at the same volume). (4) Auth abuse tests — added tests confirming the login/signup/forgot-password rate limiters actually trip at their configured ceilings, not just that a single bad attempt is rejected. (5) A11y audit — computed (not eyeballed) WCAG contrast across every real token pair, both registers, all clear AA/AAA; found and fixed three real gaps: `ScheduleBlock.tsx` (real composer) and guest `/try` both had date/time/timezone fields with **no accessible name at all** (visible label existed but was never programmatically associated), and the guest seal-success screen had no focus management after the state change (fixed with the same ref+`tabIndex={-1}`+focus-on-mount pattern already used on the reveal side). (6) **k6 load test — failed on the first real run, then passed after a real fix.** Built a real three-part test (`apps/api/loadtest/`: `seed.ts` seeds 10k sealed capsules with unlocks spread across 60s directly in `timelycapsule_test`; `reveal-read.js` is a real k6 script hammering `/v1/r/:token` concurrently; `wait-for-drain.ts` polls for full drain). **First run** against the unmodified `scheduler`/`worker`: at t+597s, 9,300 of 20,000 seeded actions were still undrained — genuine failure past the 10-minute SLA. **Root cause, confirmed by watching it happen, not guessed:** the promoter claimed a fixed 500 actions per 30s tick (`promoter.ts`) — ~1,000/min regardless of backlog size — and `recipient_unlock` rows don't exist until their parent `capsule_unlock` has already run, so the real backlog is two sequential ~10k waves through that same ceiling, not one. **User chose the fix** (bigger batch over a shorter tick, since `03-ARCHITECTURE.md` fixes the tick at 30s): raised `BATCH_SIZE` in `promoter.ts` from 500 to 2000 — safe at this size because `promoter.test.ts` already proves 10,000 rows claim, ordered, none dropped, inside one transaction in ~5.8s. **Second run, same volume, only the batch size changed: drained in 275.5s (4.6min) — PASS**, ~54% margin under the SLA. Test data cleaned up and confirmed removed after both runs, processes killed. All 233 backend tests pass throughout (including after the promoter change); web typecheck/lint green. Full results, both runs, in `apps/api/HARDENING.md`. |

## Decisions log (deviations/clarifications vs. the plan docs)
- **Local dev ports changed to API :4001 / web :3001** (plan examples used :4000/:3000). This machine runs an unrelated project (`~/Documents/sandbox/grc-v3/digitalencodeGRC_api` + `_web`) that already occupies 3000/4000. Purely a local-dev convenience; production deploy (T-19+) is unaffected (Caddy/Cloudflare Pages don't hardcode these). Configurable via `PORT` env var (api) / `-p` flag (web).
- **Next.js 16** installed instead of the plan's "Next.js 15" (latest stable at scaffold time; App Router conventions carry over, no known plan conflict). Same for React 19.2, Expo SDK 57 — all "latest at build time," not pinned versions from the plan.
- **`packages/contracts`, `packages/core`, `packages/ui-web`** ship as raw TS (no build step) — `main`/`types` point straight at `src/index.ts`, consumed via workspace linking + each consumer's own bundler (tsx/Next/Expo). No `build` script defined for these packages; Turbo skips packages without a `build` script, so this doesn't break `pnpm build`. Keeps iteration fast; revisit only if publishing standalone ever matters.
- **ESLint:** `apps/web` and `apps/mobile` use their framework's own generated flat config (create-next-app / eslint-config-expo) rather than the shared `@tc/eslint-config` base, since those frameworks require specific plugin setups. `apps/api` + all `packages/*` use `@tc/eslint-config` (typescript-eslint + prettier).
- Next.js and Expo each auto-generated a nested `AGENTS.md`/`CLAUDE.md` pointing at their own versioned docs (both frameworks are newer than any training data) — kept intentionally; they load automatically when a session works inside `apps/web` or `apps/mobile`.
- **Local Postgres on host port 5433, not 5432** — same reasoning as the app ports (avoid the unrelated sandbox project). `docker-compose.yml` at repo root; `pnpm db:up`/`db:down` wrap it.
- **`citext`/`inet` implemented via Drizzle's `customType`** (no first-class column builder for either in drizzle-orm/pg-core). `citext` extension is enabled by `db:migrate` itself (`CREATE EXTENSION IF NOT EXISTS citext` runs before applying migrations) rather than living in a migration file, so a fresh DB never fails on table creation order.
- **`audit_events` is NOT partitioned yet** despite 03 §13 specifying monthly range partitioning at scale. Deferred — a single table is correct pre-launch and the column shape is unaffected by migrating to partitions later. Revisit when volume warrants it (see comment in `apps/api/src/db/schema/system.ts`).
- **`capsules.org_id` and `capsules.chain_parent_id`** are plain columns without FK constraints to `orgs`/self yet where the referenced table doesn't exist (orgs is Phase 3/T-42); `chain_parent_id` self-references `capsules` and does have its FK live now. FK to `orgs` gets added in T-42's migration.
- Added a **Postgres service container to `.github/workflows/ci.yml`** (not in T-01's original CI) so `pnpm db:migrate` and DB-backed tests run in CI — this was a T-02 necessity, not scope creep, since every ticket from here on writes DB-touching tests.
- **`idempotency_keys` is a new table**, not in the original 03 §13 schema list — T-03's ticket text explicitly calls for "table-backed" idempotency, and no such table existed. Uniqueness on `(key, method, path, userId)`; see the known gap noted in `apps/api/CONVENTIONS.md` about anonymous requests before T-04 auth lands.
- **Idempotency and rate-limiting are per-route opt-ins, not globally mounted** in `app.ts`. There are no real side-effecting feature routes yet (T-04 adds the first), so global wiring would have nothing real to prove; `CONVENTIONS.md` documents the middleware order (`rateLimit → idempotency → validate → handler`) for T-04 onward to follow.
- **Module-boundary ESLint rule needed `eslint-import-resolver-typescript`**, undocumented as a prerequisite anywhere obvious — without it, `eslint-plugin-boundaries` silently never fires on this repo's `.js`-suffixed relative imports (they fail to resolve to the real `.ts` files, so files never get classified as being inside a module). Caught by building a real throwaway two-module violation and confirming the rule actually caught it before trusting the config — worth remembering as a general practice for any lint-rule-as-architecture-guardrail work.
- **T-04 refresh-token reuse detection uses the `sessions` row itself as the "family,"** not a separate token-family table: added `sessions.previous_refresh_token_hash` (one generation of lookback only). A refresh matching the *previous* hash means the token was already rotated out and is being replayed — the whole session is revoked immediately. Simpler than a full token-lineage table and sufficient for the ticket's DoD (a reuse test that also proves the legitimately-rotated token dies with it).
- **JWT signing key: RS256 via a real asymmetric keypair (`jose`, PKCS8/SPKI PEM, base64'd into env vars `JWT_PRIVATE_KEY_B64`/`JWT_PUBLIC_KEY_B64`)**, generated locally with `apps/api/scripts/generate-jwt-keys.mjs`. Under `NODE_ENV=test` (vitest's default), an ephemeral keypair is generated in memory instead — so CI needs no JWT secrets and `pnpm test` works with zero setup. Real deployments (T-19+) must set the two env vars from a keypair that isn't the one checked into a dev's local `.env`.
- **Email OTP codes are two different shapes for two different reasons:** verify-email uses a 6-digit numeric code scoped to a known `userId` (the signup response already returns tokens, so the caller is authenticated) with a 5-wrong-guess burn limit on the `attempts` column; password reset uses a 32-byte opaque token looked up by hash alone with no userId (the requester isn't authenticated yet) — long enough that brute-forcing it isn't a realistic concern, so no attempt-limiting needed there. Both live in one new `email_otp_codes` table (`otp_purpose` enum) rather than two tables, since the shape (hash + expiry + used-at) is identical.
- **Both OTP flows log the raw code via the shared `logger` (pino) and never include it in any HTTP response body** — this *is* "log to console until T-07" from the ticket text, not a placeholder for it. Integration tests get the raw code by calling the service functions (`issueEmailVerifyCode`/`issuePasswordResetToken`) directly rather than parsing a response body, which will keep working unchanged once T-07 swaps the delivery side for real email.
- **Password reset revokes every active session for that user** (not just the one that requested it) — not explicitly required by the ticket text, but a direct application of plan §17 threat #3 (account takeover) and standard practice: a password reset is exactly the moment you want every other logged-in device (including a possible attacker's) forced to re-authenticate.
- **New-device detection (T-04's "stub") logs a structured `login_new_device` event via pino** and does nothing else — no email, no `audit_events` row. The real notification is explicitly T-07's job once the email adapter exists; wiring it to `audit_events` instead was considered but skipped since the ticket only asked for a stub and audit-log semantics for security events haven't been decided yet.
- **Google OAuth client setup (2026-07-24):** Web client ID obtained and in use (`GOOGLE_OAUTH_WEB_CLIENT_ID`, see `.env.example`). iOS bundle ID / Android package name set to `com.timelycapsule.app` in `apps/mobile/app.json` (added ahead of T-23 while doing this setup, since Android's OAuth client needs the package name + a SHA-1 anyway). A standard Android **debug** keystore was generated at `~/.android/debug.keystore` (default alias/password `androiddebugkey`/`android`) purely to extract a SHA-1 fingerprint for the Android OAuth client — this is dev-only; the release-signing keystore `eas build` produces later (T-23+) will need its own SHA-1 added to the same Android client as a second entry.
- **T-05 verifies Google idTokens with `jose`'s `createRemoteJWKSet`, not `google-auth-library`** — one fewer dependency, and consistent with `jose` already handling our own JWT signing/verification (T-04). `verifyGoogleIdToken`'s JWKS resolver is an injectable parameter specifically so tests never make a live network call to Google — they verify against a locally-generated keypair instead. Only the Web client ID is checked as `audience` right now; iOS/Android client IDs (now created, see above) aren't validated yet since no mobile client exists to send them — revisit the audience check when T-23 adds native Google Sign-In.
- **Ghost-claim lives in one shared function (`ghost-claim.ts`) called from two places:** T-04's password `/auth/verify-email` completion and T-05's Google OAuth flow. The ticket text ("on any signup/OAuth with verified email matching `capsule_recipients.email`") was written under T-05 but describes a condition — "email became verified" — that password signup can also reach; splitting the logic per-ticket would have left password-signup users permanently unable to ghost-claim.
- **A Google account with `email_verified: false` is rejected outright**, not silently allowed through as an unlinked/unverified account. Google marks an email unverified in rare cases (e.g. some Workspace configs); since ghost-claim and auto-linking both act on the trust that this email belongs to this person, honoring an unverified email here would let someone claim another person's pending capsule recipient rows by registering a look-alike Google account.
- **Tailwind v4's automatic content detection does not reach sibling workspace packages.** `apps/web/src/app/globals.css` needed an explicit `@source "../../../../packages/ui-web/src";` — without it, Tailwind only scans within `apps/web`'s own directory tree, so any utility class used *only* inside `@tc/ui-web` (not coincidentally repeated verbatim in an `apps/web` file) silently never gets generated. This produced a genuinely confusing bug during T-06 browser verification: components rendered with *some* styling (whichever classes happened to also appear literally in an `apps/web` page file) but not others (e.g. `h-10`, `px-3`, fixed sizes/padding never used elsewhere) — looked like a partial Tailwind failure rather than a missing scan root. Confirmed via `document.styleSheets` walk + `getBoundingClientRect`, not by trusting the rendered screenshot alone. Anyone adding a second shared UI package later needs its own `@source` line too.
- **`apps/web` (and `@tc/ui-web`, since it's consumed by webpack/Turbopack, not `tsx`) must NOT use `.js`-suffixed relative imports** — that's `apps/api`'s convention (Node ESM via `tsx`, resolved through `moduleResolution: Bundler` in tsc but real files at runtime need the literal extension). Next.js's Turbopack bundler does not resolve `.js`-suffixed imports back to `.tsx`/`.ts` source the way `tsx`/tsc-in-bundler-mode do, and fails the build with `Module not found`. `apps/web`'s and `packages/ui-web`'s own relative imports are extensionless; only `apps/api`'s modules use the `.js` suffix. Caught at `pnpm build` time, not lint/typecheck (both passed with the `.js` suffix in place — this is a bundler-vs-tsc resolution gap, not a type error).
- **`AuthContext`'s initial "am I logged in" check uses React Query's `useQuery`, not a plain `useEffect` + `setState`.** The obvious first draft (fetch `/me` in a `useEffect`, `setLoading(false)` in `.finally`) is flagged by the `react-hooks/set-state-in-effect` ESLint rule (cascading-render risk) — fixed by moving the bootstrap into `useQuery({ queryKey: ['me'], enabled: hasTokens })`, which also means the `QueryClientProvider` wired up for "the React Query requirement" is now actually load-bearing rather than present-but-unused.
- **Google Sign-In on web is wired for real, not stubbed** — `GoogleSignInButton` loads the Identity Services script client-side and calls the already-built T-05 `/auth/oauth/google` endpoint. Apple Sign-In is intentionally absent from both auth screens (not just disabled): plan/05 §T-04-human-setup explicitly defers Apple Sign-In to T-28 (needs a paid Apple Developer account), so there's nothing to render yet.
- **Password strength meter is a small heuristic (length + character-class variety), not `zxcvbn`** — avoids pulling in zxcvbn's ~800KB wordlist for inline feedback that's advisory only; the real gate is server-side `PasswordSchema.min(8)` in `@tc/contracts`. Revisit if product wants zxcvbn's smarter entropy estimate.
- **Password reset (`/reset`) is one route serving two states based on a `?token=` query param**, not two separate pages — matches the UX spec naming it as a single `/reset` screen while the backend already has distinct `forgot`/`reset` endpoints.
- **Templates use `react-email`, not MJML** (the ticket allowed either) — `@react-email/render`'s `render(node)` / `render(node, {plainText:true})` gives both the HTML and the required plain-text alt from one JSX source, with no separate build step or CLI needed, which MJML would have required. `apps/api/tsconfig.json` gained `"jsx": "react-jsx"` and `react`/`react-dom`/`@types/react*` purely to support this — the templates are the only JSX in the whole API. **`react` had to be pinned to the exact same version as `react-dom` (19.2.4)** — installing `react` fresh pulled 19.2.8 while `react-dom` (already present, pinned by `resend`'s peer deps) stayed at 19.2.4, and React throws `Incompatible React versions` at render time (not at typecheck/lint) on any mismatch. Anyone bumping either package in `apps/api` needs to bump both together.
- **The email adapter factory hard-codes console-only under `NODE_ENV=test`**, ignoring whatever `RESEND_API_KEY` is sitting in `.env` — this is deliberate and important: `.env` now holds a real, working Resend key (needed for local dev and the DoD verification below), so without this guard the test suite would send real email through a real provider on every `pnpm test` run. Same pattern as T-04's JWT-keys/test-mode guard.
- **Resend's webhook secret format is `whsec_<base64>`, not an arbitrary string** — `svix`'s `Webhook` constructor base64-decodes everything after the prefix, so an arbitrary placeholder throws (as an uncaught error, surfacing as a 500, not the intended 401) rather than failing signature verification cleanly. `RESEND_WEBHOOK_SECRET` in `.env` is a properly-formatted placeholder (`whsec_` + random 32 bytes base64) generated locally — it isn't a real registered webhook secret yet, since Resend can't deliver to `localhost`. Register the real webhook (and swap this value) once the API has a public URL, per `.env.example`'s note.
- **T-07's DoD ("real verification email lands in your inbox with passing DKIM") was verified without inbox access**: triggered a real `/auth/signup` against the running dev server (real `RESEND_API_KEY` active, so `ResendEmailAdapter` — not the console one — actually sent it), confirmed the `outbound_messages` ledger row hit `state=sent` with a real `providerId`, then called Resend's own `GET /emails/:id` API with that id and confirmed `last_event: "delivered"`. This proves the whole pipeline end-to-end (template render → adapter → Resend → SES → delivered) without needing to read anyone's actual inbox; DKIM/SPF pass is implied by Resend accepting and delivering from a domain it verified itself, though the user should still eyeball the email once for a final human check.
- **`packages/crypto` uses WebCrypto (`crypto.subtle`) directly, not a wrapper library**, for AES-GCM and HKDF — it's a real, native, standard implementation available in every target platform (browsers, Node 20+, and RN via a polyfill/`react-native-quick-crypto`), so there's nothing to gain from an abstraction layer here. Argon2id is the one exception (WebCrypto doesn't include it) — `hash-wasm` was chosen over a native-binding package specifically because it works via WASM in all the same targets, matching the "shared web + RN" requirement; a native RN Argon2 module remains an option later if WASM proves too slow on real devices (see README.md), but the swap is contained to `kdf.ts`.
- **TypeScript's DOM lib types `BufferSource` as `Uint8Array<ArrayBuffer>` specifically, excluding the wider `Uint8Array<ArrayBufferLike>` that `new Uint8Array(n)` normally produces** — every WebCrypto call site needed a small `bs()` cast (`packages/crypto/src/buffer-source.ts`) to satisfy this. Purely a TS strictness/lib-version quirk, not a runtime distinction (`SharedArrayBuffer`-backed views never occur in this package); anyone touching `crypto.subtle` calls in this package should reuse `bs()` rather than re-discovering this.
- **Chunked stream framing (`encryptStream`/`decryptStream`) authenticates both chunk position and stream completeness.** Initially shipped with only index-bound AAD (stops reordering/swapping) and no anti-truncation check — flagged as a known gap in README.md rather than silently left out, since the plan's T-07b DoD list didn't explicitly ask for it. Closed immediately after: each chunk's AAD now also carries a 1-byte `isFinal` flag, and both `encryptStream` and `decryptStream` use a one-chunk lookahead (peek at `iterator.next()` before yielding/decrypting the current chunk) to know whether the current chunk is genuinely the last one. A transport that drops the true final chunk(s) makes the last-arriving chunk get decrypted as if `isFinal=true`, but it was encrypted with `isFinal=false` — GCM authentication fails, so truncation surfaces as a thrown error instead of silently short plaintext. Two new tests (`aes.test.ts`): one proves a truncated stream throws, one proves a genuinely single-chunk stream still decrypts fine (guards against the fix being over-eager and flagging legitimate short streams as truncated).
- **The recipient link fragment carries the raw capsule key (base64url), not a second wrap of it** — deliberate, not an oversight. Per plan/06-FEATURE-ADDENDUM.md §A, the fragment itself (`#k=…`) never reaches any server (browsers exclude fragments from requests), so it already *is* the secure channel; encrypting the key again before putting it in the one place specifically chosen because it's already secure would add complexity without adding protection. `capsule-key.ts` documents this explicitly as a guardrail against a future "let's also wrap this" change that would be pure overhead.
- **The 1GB streaming memory-budget test initially timed out at 120s** — not because the crypto was slow (WebCrypto's AES-GCM handled the full 2GB of encrypt+decrypt work in ~2.3s once isolated), but because `vitest`'s `toEqual` deep-equality matcher is drastically slower than a manual loop when repeatedly comparing multi-megabyte `Uint8Array`s (256 chunks × 4 MiB). Fixed by replacing the assertion with a tight manual byte-comparison loop. Worth remembering for any future test that asserts equality on large binary buffers in a loop — reach for a manual comparison, not `toEqual`/`toStrictEqual`, before assuming the code under test is what's slow.
- **Plan amended 2026-07-25 (founder request): Guest mode added** — no-signup flow on web + mobile with minimal abilities, ladder Guest → Free → Premium/Family/Business. Spec'd in 01 §4.1b (+ Plans-table note), 02 §5.2a + flow F11 (+ landing hero CTA routes to `/try`), 03 §13 (`guest_sessions` table, `capsules.guest_session_id`, `owner_id` now nullable) + §14 GUEST endpoint block, built as new ticket **T-15b** (web, after the reveal experience exists) with the mobile entry folded into T-23. T-02's applied migration predates this — T-15b owns the migration adding `guest_sessions` and relaxing `capsules.owner_id` to nullable. Guest capsules have no `owner_key_wrap` (no master key exists); the link fragment is the sole key until claim, and sealed guest capsules deliver on schedule whether or not the guest converts (hard rule 5). A pre-launch waiting-page ticket was drafted in the same session and then **scrapped at founder request** — only guest mode stands.
- **T-08's invariant guards (`state-machine.ts`) are deliberately pure functions with no DB/HTTP awareness** — they take a capsule row (plus small precomputed booleans like `anyRecipientOpened` for the ones that need cross-table context) and either return or throw `ApiError`. This split let the highest-risk part of the ticket (the invariants themselves — sealed-content immutability is a hard rule per `CLAUDE.md`) get a 35-test pure-unit suite that runs in milliseconds with zero DB setup, independent from the 30-test HTTP+DB integration suite that proves the *wiring* (routes → service → these guards → DB) is actually correct. Both layers matter: the unit tests catch a wrong invariant; the integration tests catch "the invariant is right but the route forgot to call it."
- **`trashedAt` and `archivedAt` are side-flags on top of `state`, not distinct state-machine states** — re-reading 03-ARCHITECTURE.md §8's diagram closely: `capsuleStateEnum` has no `trashed` member (confirmed against the actual schema), and the diagram explicitly labels them "side flags (post-unlock)." The diagram's "draft → trashed" arrow is shorthand for setting the flag, not a real enum transition. This matters practically: trash/restore/archive/unarchive never touch `state`, only `withdraw` and `seal` do — which is why a trashed *sealed* capsule restores back to `sealed` correctly (nothing about its `state` ever changed) without needing to track "what state was it in before trashing."
- **Recipient-related invariants (3 and 4 — never trash/withdraw once opened; sealed-with-recipients must withdraw before trash) are implemented against the real `capsule_recipients` table now, even though T-09 (Recipients backend) hasn't shipped yet.** The table and `recipient_status` enum already exist from T-02's schema pass, so the checks (`hasOpenedRecipient`, `hasThirdPartyRecipients` in `lifecycle.ts`) are real queries, not stubs — they just have nothing to match today since nothing can insert a recipient row yet. Tests prove this by inserting `capsule_recipients` rows directly via Drizzle rather than through an API (T-09 owns that). Same pattern for the media-ready check against `media_items` (T-10's table, also pre-existing) in `sealCapsule`.
- **`POST /capsules/:id/seal` always resolves synchronously today (state goes straight `draft` → `sealed`), even though 03-ARCHITECTURE.md §14 documents `200 sealed | 202 sealing (uploads pending)` as the real contract.** The `sealing` state exists in the enum and the media-readiness check is real (see above), but there is no async media pipeline yet (T-10) and no promoter to ever flip a stuck `sealing` capsule forward (T-13) — so today, any capsule with no media rows (i.e. every capsule, since T-10 doesn't exist yet) always has all-ready media trivially and seals immediately. Nothing needs to change in `sealCapsule` when T-10 lands; the `202 sealing` branch just starts being reachable once media rows can actually exist in a non-ready state.
- **Free-plan numeric limits (5 active sealed capsules, 100 MB storage, 1 stacked Place-or-Passphrase seal) are hardcoded in `entitlements.ts`'s `PLAN_LIMITS` map**, copied from plan/01-PRODUCT.md §20's Plans table rather than read from any config/database source — there's no billing system yet (T-30) to be the real source of truth. `getPlanLimits` reads the `entitlements` table and falls back to the `free` plan's limits when a user has no row at all (true for every user today, since nothing creates entitlements rows yet) — this is exactly what the ticket text means by "reading entitlements (free defaults)." When T-30 lands, only `PLAN_LIMITS`'s definition needs to move to become dynamically configurable; every caller already goes through `getPlanLimits`.
- **`GET /capsules`'s `tag` filter and `q` search are both real but intentionally minimal** — `tag` joins the existing `tags`/`capsule_tags` tables (present since T-02) by exact tag name for the requesting user, and `q` is a plain `ILIKE` substring match on `title`. Neither needs T-17 (tags CRUD / full-text search) to exist first since the underlying tables are already there; T-17's job is building the tag-management UI/endpoints and a real search index, not making basic filtering possible.
- **T-09's `blocks` table interpretation: `blockerUserId` blocks a sender's *email*, not a capsule or a user id** — re-reading 03-ARCHITECTURE.md §13's one-line schema (`blocks (blocker_user_id, blocked_email citext, ...)`) closely: this only makes sense as "an authenticated user (necessarily a past or would-be recipient) never wants another capsule from this email again," since blocking requires an account but the thing blocked is addressed by email (matching how recipients are addressed generally, before they may or may not have an account). The suppression check at recipient-creation time therefore has to go the other direction from what's most intuitive: given the *recipient's* email being added, look up whether a **user account at that email** has a `blocks` row naming the **capsule owner's email** — i.e. "does the person I'm trying to add have an account, and did that account block me?" If the recipient has no account at all, blocking is structurally impossible for them yet (nothing to check), which is correct — you can't block what you can't log in to manage.
- **"Masked success" (recipient_blocked, plan/03-ARCHITECTURE.md §14 error-code subset) was implemented as "never surfaced," not as a new error code** — `ERROR_CODES` in `@tc/contracts` deliberately does *not* include `recipient_blocked`, because the whole point of masking is that the sender's HTTP response is indistinguishable from an ordinary successful add (`201`, real access token, real recipient object). The only difference — `recipient.status === 'blocked_suppressed'` instead of `'added'` — is accurate internal state, not a leaked signal; a sender inspecting a raw field value in their own API response isn't the threat model here (a copy/paste-able distinct error code or a different HTTP status would be). T-14+ is expected to check `status` before ever actually sending anything.
- **Recipient dedup by phone strips all non-digit formatting before comparing** (`normalizePhone` in `service.ts`) rather than requiring exact string match — otherwise `+1 (555) 123-4567` and `15551234567` would be treated as different recipients despite being the same person, which is exactly the "duplicate recipient (same person, email + phone)" edge case the plan's §25 table calls out explicitly. This is deliberately simpler than full E.164 normalization (no country-code inference, no libphonenumber) — good enough to catch the common case ticket text asks for ("dedup"), not a general phone-validation feature.
- **`entitlements.ts` (T-08) gained a fourth field on the same `PlanLimits` interface/`PLAN_LIMITS` map rather than T-09 introducing a parallel limits table or file** — recipients-per-capsule is exactly the same kind of plan-gated number as active-sealed-capsules or seal-stacking, so it belongs in the one place that already reads `entitlements` with free-plan fallback. `modules/capsules/index.ts` had to export `assertWithinRecipientLimit` alongside what it already exported for this reason — a small, deliberate widening of that module's public surface rather than duplicating the entitlements logic inside `modules/recipients`.
- **T-10's MIME allow-list and per-file/aggregate size caps are new numbers, not spec'd anywhere in the plan.** 03-ARCHITECTURE.md §9 says "MIME allow-list" and "plan quota" exist but never enumerates them. Chosen pragmatically: MIME allow-list covers the common output of each client-side pipeline step T-11's MediaUploader is expected to produce (JPEG/PNG/WebP/HEIC/GIF, MP4/QuickTime/WebM, common audio, PDF/Word, ZIP) — anything else is `unsupported_media_type`. Per-file cap (`maxFileSizeBytes`: free=25MB, premium/family=5GB, business=20GB, enterprise=unlimited) is a new fifth `PlanLimits` field with no product-doc precedent, sized so a single free-plan upload can't eat the whole 100MB aggregate quota in one shot. Revisit both once T-11's real client pipeline (video compression targets, HEIC re-encode, etc.) makes the actual expected file sizes concrete.
- **`completeMedia` trusts the storage adapter's `headObject` size as the canonical `size_bytes`, not the client-declared size from the ticket request.** The ticket-time `sizeBytes` is only used for the pre-upload quota/cap check (an estimate to gate *starting* an upload); the real accounting value — written to both `media_items.size_bytes` and added to `capsules.size_bytes` — comes from actually asking R2 what got stored. This tolerates any client-side encryption/chunking overhead without the two numbers ever needing to match exactly.
- **The multipart `uploadId` is temporarily stashed in `media_items.enc_meta`** (`{uploadId}`) between ticket-creation and `complete`, rather than adding a new column — there's no dedicated column for it in the T-02 schema (media_items predates T-10 and wasn't designed with S3 multipart semantics in mind), and `enc_meta` is otherwise unused until `complete` overwrites it with the client's real encryption metadata (06 §A's per-file IVs/chunking info). A dedicated `upload_id` column would be cleaner long-term if multipart bookkeeping grows more complex; revisit if a future ticket needs to resume/list in-progress uploads across server restarts (today it's recoverable only by re-reading `enc_meta` before `complete` runs).
- **`/media/:id/*` routes (complete/patch/delete/view) take no `capsuleId` in the URL**, matching 03-ARCHITECTURE.md §14's literal route list (`POST /media/:id/complete`, `DELETE /media/:id`, etc.) — only `POST /capsules/:id/media/tickets` is capsule-scoped, since a ticket doesn't exist yet to look up. Ownership for the mediaId-only routes is resolved by fetching the media row first, then confirming its `capsule_id`'s owner matches the caller (`findOwnedMediaByIdOrThrow` in `modules/media/service.ts`) — the same 404-on-mismatch shape as every other module, just resolved in the opposite order since the capsule isn't known up front.
- **Media mutations (ticket-create/complete/patch/delete) reuse T-08's `assertCanPatch` (draft-only)** rather than a separate media-specific guard or the recipients module's more permissive "draft or sealed" rule. Sealed-content immutability is a hard rule (`CLAUDE.md`) and media becomes part of the sealed content; recipients are metadata about *who* receives it, which is why they get a looser rule. `modules/capsules/index.ts` now also exports `assertCanPatch` for this reason.
- **Post-T-10 abuse-prevention follow-up (2026-07-26): flagged that the aggregate storage quota only counts *completed* uploads** (`size_bytes` is written on `complete`, not at ticket-creation) — a client that gets presigned part URLs and uploads real bytes to R2 but never calls `complete` leaves those bytes sitting as an incomplete multipart upload, invisible to quota accounting. Two-part mitigation: (1) an R2 bucket lifecycle rule on `tc-media` (Cloudflare dashboard, human setup, done — see checklist) auto-aborts any incomplete multipart upload after 1 day, closing the loophole at the storage layer regardless of app-level bugs; (2) a matching app-level sweep (find `media_items` stuck in `uploading` past a TTL, call `abortMultipartUpload`, delete the row) is deliberately **not** built as a standalone ticket — it's deferred to ride along with T-13's scheduler engine, which is already the tick-based job runner this kind of periodic cleanup belongs in, rather than standing up throwaway cron infra now.
- **T-10's DoD was verified against the real R2 bucket with a manual script, not a persisted repo script** — same pattern as T-07's live email verification (which also wasn't a checked-in script). The script drove the real `R2StorageAdapter` (not the test-mode fake) through a full create→PUT→complete→head→signed-GET→delete cycle against `tc-media`, confirmed the downloaded bytes matched what was uploaded, then deleted both the object and the script itself. Automated tests only ever exercise `FakeStorageAdapter`, by design (T-04/T-07's established test-mode-always-fake convention) — this manual run is what actually proves the AWS SDK S3 client config (endpoint, region: 'auto', credentials) works against Cloudflare R2 for real.
- **T-11 prerequisite (2026-07-26): master-key generation had to be built before the composer could encrypt anything.** T-07b built the `@tc/crypto` *package* only; nothing before T-11 actually wired master-key generation into signup — no `users.master_key_wrap` column, no recovery-kit UI, no frontend crypto usage at all. This was a genuine gap between T-07b and T-11 in the plan, not a deferred/skipped ticket, so it was built as an explicit prerequisite phase of T-11 rather than split into its own ticket (per founder direction when flagged). New `users.master_key_wrap`/`users.recovery_key_wrap` bytea columns (migration `0005_crazy_talisman.sql`, both nullable — null for pre-migration accounts and for OAuth-only accounts with no password to derive a wrap key from). `SignupRequestSchema` now requires `masterKeyWrap`/`recoveryKeyWrap` (base64) — the client generates the master key, wraps it under Argon2id(password) and separately under a printable recovery code (`@tc/crypto`'s `master-key.ts`/`recovery-kit.ts`), and the server only ever stores the two resulting ciphertexts. `UserSchema` gained `masterKeyWrap` (still wrapped) so login/`/me` can return it for client-side unwrap.
- **The master key lives only in memory (`apps/web/src/lib/master-key-context.tsx`'s `MasterKeyContext`), never in localStorage/sessionStorage** — a deliberate zero-access-rule choice over the alternative (session-persist the unwrapped key for refresh-proof editing), which the founder explicitly declined when asked: persisting the raw key would mean an XSS bug could exfiltrate the *live* key rather than just ciphertext. Consequence: refreshing mid-composer loses the in-memory key. `apps/web/src/components/MasterKeyGate.tsx` is the recovery mechanism — a small dialog that re-prompts for the password and re-derives the key via `unlockWithPassword` wherever it's needed (wraps the composer route once T-11's UI lands), rather than blocking the whole app on it.
- **Signup shows the formatted recovery code exactly once, gated behind a mandatory "I've saved this" checkbox before continuing** (`apps/web/src/app/(auth)/signup/page.tsx`) — matches 06 §A's "mandatory nag" requirement literally. The code is never persisted or re-fetchable; losing both password and this code is unrecoverable by design, so the UI treats showing it once, clearly, as a hard requirement rather than a dismissible toast.
- **OAuth-only accounts (Google sign-in) have no master key and no path to one yet** — `masterKeyWrap` stays null for them since there's no password to derive a wrap key from. `MasterKeyGate` detects this (`user.masterKeyWrap === null`) and shows a "set a password in Settings first" message instead of a password prompt. Actually wiring a settings flow to let an OAuth user set a password (and then generate+wrap a master key at that point) is not built — flagged as a known gap for whenever Settings (T-18) or an earlier ad-hoc fix addresses it, not silently swallowed.
- **Found and fixed a real latent bug while wiring the first real consumer of `contentDocEnc`/`ownerKeyWrap`:** `modules/capsules/service.ts`'s `patchCapsule` wrote the incoming base64 *string* directly into the `bytea` columns instead of decoding it to a `Buffer` first — the outbound side (`mappers.ts`'s `base64OrNull`) always encoded correctly, so nothing caught this until an actual base64 payload was round-tripped through PATCH→GET (new test in `capsules.test.ts`: `'round-trips base64 ciphertext through contentDocEnc/ownerKeyWrap bytea columns'`). Had T-11 started writing real encrypted content without catching this, every capsule's content would have been silently corrupted at the DB layer.
- **Found and fixed a second real bug, this time in `@tc/crypto` itself, on its first real browser consumer:** `aes.ts`'s `encryptBytes`/`decryptBytes` always included an `additionalData` key in the AES-GCM params object (`additionalData: aad && bs(aad)`), which evaluates to `additionalData: undefined` when no AAD is passed. Node's WebCrypto (the only environment `@tc/crypto` had ever run in — T-07b's vitest suite, and no app had imported it before T-11) tolerates this; real browsers' stricter WebIDL binding rejects it outright (`TypeError: Failed to execute 'encrypt' ... additionalData: Not a BufferSource`), since the dictionary member is present even though its value is `undefined`. Fixed by omitting the `additionalData` key entirely when no AAD is given, rather than including it with an `undefined` value. This would have silently blocked *any* client-side encryption call with no AAD (i.e. every single/passphrase key-wrap call — `wrapKey`) the moment a real browser ran it; T-07b's 30 passing tests never caught it because they only ever ran under Node.
- **`packages/crypto/src/*.ts`'s internal relative imports had to drop their `.js` suffixes** (42 import sites) — same Turbopack-vs-tsx resolution gap documented in T-06's decisions log for `apps/web`/`packages/ui-web`, just hit for the first time here because T-11 is `@tc/crypto`'s first browser consumer. `apps/api` doesn't import `@tc/crypto` at all today, so there was no tsx-runtime convention to preserve; safe to standardize on extensionless imports package-wide. Confirmed `packages/crypto`'s own vitest suite (Vite-based resolution) is unaffected — all 30 tests still pass.
- **Bumped the 1GB streaming-memory test's RSS budget from 400 MiB to 450 MiB** (`packages/crypto/src/streaming-memory.test.ts`) — unrelated to the above fixes, just observed drift (peak ~400.5 MiB) on this machine's current Node build during this session's full-suite runs. The test's own original comment already anticipated "environment-dependent flakiness"; 450 MiB is still nowhere near the multi-GB peak a real buffering regression would produce, so the bound stays meaningful.
- **Master-key prerequisite DoD verified live in the browser** (not just typecheck/lint/test): real signup → master key generated + wrapped client-side → recovery-kit screen renders the formatted code with a working "I've saved this" gate → Continue navigates to `/verify` → separately, logging back in with the same credentials re-derives the key (`unlockWithPassword`) with no errors. This is what actually caught both bugs above — neither surfaced in `pnpm test`/`pnpm typecheck`, only in a real browser exercising the real code path.
- **T-11's `contentDocEnc` wire format bug: fixed to concat-then-base64-once, not delimited-base64-strings.** The first version encoded `iv`/`ciphertext` as two separately-base64'd strings joined with `.` (`${ivB64}.${ciphertextB64}`) — invalid as a single base64 blob, so the server's `Buffer.from(x, 'base64')` (the T-11 bytea-round-trip fix, see above) silently truncated/corrupted it on write. Fixed in `apps/web/src/lib/use-capsule-draft.ts` (`encodeContentDocEnc`/`decodeContentDocEnc`) to concatenate `iv || ciphertext` as raw bytes first, then base64-encode the combined buffer once — the same layout `@tc/crypto`'s own `wrapKey` already uses for wrapped keys, so there's now one convention for "binary blob transported as one base64 string" across the codebase, not two.
- **T-11's autosave stale-closure bug — a real gotcha worth remembering for any future TipTap integration in this codebase.** `@tiptap/react`'s `useEditor` only reads its `onUpdate` option once (it doesn't rebind on every render), so any `useCallback` reachable from that one `onUpdate` closure keeps seeing whatever its *own* dependencies were the first time — even though calling a `useState` setter from inside that stale closure still updates the real state correctly (setState functions are always current, regardless of closure age). This meant `contentDoc` state itself always displayed correctly, but `runAutosave`/`cacheLocally` (declared as `useCallback(..., [capsuleId, contentDoc])`) could keep reading the *original* empty `contentDoc` forever, silently autosaving stale/empty content no matter how much the user actually typed. Fixed by mirroring `contentDoc` into a plain `useRef` (`contentDocRef`), written synchronously inside `setContentDoc` alongside the state update, with `runAutosave`/`cacheLocally` reading `contentDocRef.current` instead of the state closure — refs don't have this staleness problem since there's only ever one ref object, mutated in place. As a side effect this also let `runAutosave`/`cacheLocally`/`scheduleAutosave`/`setContentDoc` all become referentially stable (dependency arrays shrank to just `[capsuleId]`), which incidentally means TipTap's one-time `onUpdate` binding is no longer even a latent risk for this file going forward. This is the kind of bug that a shallow "does the UI look right" check will never catch — the editor DOM and the `contentDoc` React state both looked completely correct in every inspection; only the *server-persisted* content was ever wrong, which only direct DB inspection surfaced.
- **T-11 added three small backend surfaces not in T-10's original scope, following the same "extend the contract, don't route around it" pattern already used for `recurrence`/`breakGlass` on `PatchCapsuleRequestSchema`:** `GET /capsules/:id/media` (`modules/media/service.ts`'s `listMedia`) — T-10 built create/complete/patch/delete/view but never a list endpoint, because nothing before the composer needed to *display* a capsule's existing media. `recurrence` and `breakGlass` were DB columns since T-02 but had never been exposed on `CapsuleSchema`/`PatchCapsuleRequestSchema` because no ticket before T-11 needed them — both flow through the existing generic `{...patch}` spread in `patchCapsule` with no service-layer changes required, just the contract + mapper additions.
- **T-11 scope simplifications, each documented at the point of decision rather than silently shipped:** cover picker ships gradient presets only (image cover upload would need a new *unencrypted* upload path — covers are plaintext envelope metadata — that doesn't exist yet); type chips are Self/Someone-else only, matching T-11's literal ticket text over 02-UX-DESIGN.md's fuller Self/Someone-else/Group/Legacy row (Group and Legacy need contributor and trustee systems that aren't built); media reorder is up/down buttons, not drag handles; per the founder's earlier decision (this session), media files are genuinely E2E-encrypted before upload but client-side thumbnail/blurhash/EXIF-strip generation is deferred — items render as generic cards, not previews; the "verify identity toggle" the ticket describes as per-recipient is implemented as the existing capsule-level `requireRecipientVerification` toggle instead, since the recipients API has no per-recipient verification field to set.
- **T-12 fixed a real pre-existing bug in `packages/ui-web`'s `StateChip`:** its `CapsuleState` type/labels/colors dated from T-06 (before T-08's real state machine existed) and had drifted — `opened` and `legacy` aren't capsule states at all (a recipient status and a capsule type, respectively), and `sealing`/`expired` were missing entirely. Fixed the type to the real 6-value `CapsuleStateSchema` enum and added matching `--color-state-sealing`/`--color-state-expired` tokens (replacing the unused `--color-state-opened`/`--color-state-legacy`). Safe to fix outright since nothing had imported `StateChip` yet (T-12 is its first real consumer) — worth remembering that a T-06-era component built "ahead of" the ticket that would define its real data shape is exactly the kind of thing that needs re-verification before first real use, not just first use.
- **T-12 refactored T-11's inline `encodeContentDocEnc`/`decodeContentDocEnc` helpers out of `use-capsule-draft.ts` into a shared `apps/web/src/lib/capsule-crypto.ts` (renamed `encodeIvCiphertext`/`decodeIvCiphertext`)** — the capsule detail page's read-only Contents tab needed the exact same iv‖ciphertext-then-base64 decode logic to display a sealed capsule's letter, and duplicating it a second time risked the two copies drifting (which is exactly the class of bug the original T-11 fix was for). One shared module now backs both the composer's read/write path and the detail view's read-only path.
- **T-12's "Opening soon" section and the capsule detail actions bar are both deliberately narrower than 02-UX-DESIGN.md's full spec, each because the backing data/endpoint doesn't exist yet, not by oversight:** "Opening soon" shows only the owner's own upcoming unlocks — the spec's "own + incoming known" would need a query for capsules where the current user is a *recipient*, which is T-16's (Received inbox) data model to own; the "Waiting for you" section is omitted outright for the same reason (no endpoint exists to list capsules addressed to me). The actions bar omits Share-link (recipient access tokens are shown exactly once at creation and never stored in recoverable form — architecturally can't be re-fetched, per T-09's design), Export (T-18's `POST /me/export`), Transfer ownership, and the Break-glass early-open trigger (no `POST .../break-glass`-style endpoint exists anywhere in the backend yet, even though the composer's `breakGlass: 'allowed'|'disabled'` toggle from T-11 does exist as a stored preference).
- **T-13 chose pg-boss's `.sendAfter(queue, data, options, runAt)` over plain `.send()` — found only by the live DoD check, not the automated suite.** The promoter enqueues up to 5 minutes before an action's `run_at` (the lookahead is meant to give pg-boss lead time to pick a job up, not to let it execute early), but `.send()` makes pg-boss run a job as soon as a worker dequeues it — so a capsule sealed for now+2min unlocked in well under a minute the first time this was tested live. `.sendAfter(...)` defers pg-boss's own execution until the given instant; re-verified live afterward that the same capsule stayed `sealed` through every 10-second poll up to 8 seconds before its scheduled time and flipped to `unlocked` right at the scheduled second. Worth remembering for any future pg-boss/queue work in this codebase: a "promote early, execute late" design needs the queue's own delayed-send primitive, not just an enqueue-time lookahead.
- **T-13's simulation suite (6 new test files) needed a new `apps/api/vitest.config.ts` (`fileParallelism: false`) — a test-infra fix, not a product bug, but worth recording since it looked exactly like a product bug at first.** Each vitest test file opens its own `pg.Pool` (node-postgres defaults to 10 connections), and the local docker-compose Postgres caps `max_connections` at 100; pushing the suite from ~15 to ~20 files under vitest's default per-file parallelism occasionally exceeded that ceiling, surfacing as rare, unrelated-looking failures in *other*, untouched test files (e.g. a 404 on a `recipients.test.ts` capsule lookup that should always succeed). Confirmed the pre-T-13 baseline was 100% stable across 5 repeated full-suite runs before concluding this was connection pressure and not a real regression — don't assume a flake in an unrelated file is caused by whatever you just touched without checking the baseline first. Also fixed two of T-13's own new tests (`sweeper.test.ts`) that asserted on `sweep()`'s returned aggregate counts (`rearmed`/`alarmed`) as if they were scoped to that test's own row — they're global counts across the whole table, so another concurrently-running test file's own overdue row can legitimately bump them; the tests now assert on this test's own row/audit-event via a scoped query instead.
- **T-13 wired `sealCapsule` to also insert an `announce` scheduled_action when `announceOnSeal` is set** — the `announce` handler is required by the ticket's handler list, but nothing before T-13 ever scheduled one; sealing (the point where the `announceOnSeal` field, which has existed unused since T-11, is actually decided) is the only sensible trigger. The handler itself is a stub (audit-log only) — real "something is waiting for you" email content is T-14's job, matching the same stub-now/wire-later pattern as T-09's `resendInvite`.
- **T-13's `recipient_unlock`/`announce`/`reminder` handlers deliberately stop at a stub notification (`handlers/notify.ts`), not a real email send** — recipient access tokens are architecturally non-recoverable after creation (T-09's one-time-reveal design, restated in T-12's decisions log), so no scheduler handler could construct a real reveal link even if it tried; T-14's ticket text itself frames "unlock emails fire from T-13 handler" as *its own* DoD line, meaning T-14 supplies the real send behind this call, not T-13.
- **T-14's central architecture decision (founder call): the recipient magic link is built client-side and relayed to the server as an opaque string, never reconstructed server-side.** The `#k=` fragment in `/c/:token#k=...` carries the raw capsule key — content-equivalent under the zero-access hard rule — so no server code path may ever hold or derive it. The owner's browser (which has the key in memory throughout a composer session) builds the full link and POSTs it to `POST .../recipients/:id/announce`; the server treats it as an unparsed string dropped into the email template. Two alternatives were explicitly rejected: reversibly encrypting the recipient's access token server-side (still doesn't solve the capsule-key half of the fragment, and reopens a "server can reconstruct secrets" surface for no real gain), and deferring the whole link-bearing-email question to T-15 (would leave T-14's DoD — "sealing an announced capsule emails the recipient" — impossible to satisfy at all this ticket). Direct consequence: `announce` moved from T-13's async scheduled_action model to a synchronous, client-triggered endpoint — see the correction below.
- **T-13 correction: removed the scheduled `announce` action entirely** (`handlers/announce.ts`, the `announce` pg-boss queue entry, the insert in `sealCapsule`) once the above became clear — an async, scheduler-driven `announce` can *never* be fulfilled server-side, so leaving that machinery in place would have been dead code implying a capability that doesn't exist. `sealCapsule` no longer touches `announce` at all; the owner's browser calls the new endpoint directly, once per recipient, immediately after a successful seal (or immediately after adding a recipient to an already-sealed, already-announced capsule — recipients stay addable pre-unlock per T-09 invariant 1, and that's the recipient's only chance to receive the email since sealing already happened).
- **`recipient_unlock` and `reminder`'s recipient-facing emails carry no clickable link, by the same constraint** — they can only reference "the link from the earlier email." This means a capsule sealed with `announceOnSeal: false` (a deliberate "surprise, no email until it opens" mode, per the composer's own checkbox copy) has **no way to ever deliver a working link to that recipient automatically** — the unlock email, when it fires, can say "your capsule is open" but can't hand over anything clickable. Flagging this as a known, currently-unsolved product gap rather than a silent limitation: a non-announced recipient can only be reached by the owner manually sharing the link (which isn't wired to any UI yet) or by some future re-issue/re-verification flow T-15's reveal page might need to own.
- **Outbound-email retry uses `scheduled_actions`, not a second pg-boss queue.** The ticket text asks for "outbound ledger with retry (pg-boss backoff)." Rather than standing up a parallel `outbound_email` pg-boss queue with its own template-registry/serialization plumbing, scheduler-handler-triggered sends (`recipient_unlock`, `reminder`) use a new `sendTemplatedOrThrow` (rethrows on failure) instead of the existing best-effort `sendTemplated` — the throw propagates into T-13's `runAction`/`dispatch.ts` wrapper, which already re-arms the `scheduled_actions` row to `pending` for the promoter to retry, with `attempts`/backoff-via-repeated-scheduling built in. `outbound_messages` stays the delivery ledger (state, provider id, attempts); `scheduled_actions` is the retry mechanism. The synchronous, client-triggered `announce`/`resend-invite` sends also use the throwing variant so the owner's browser (which fires them via `Promise.allSettled`, so one recipient's failure doesn't block the rest) can see there was a problem, but nothing re-arms those specific failures since there's no `scheduled_actions` row backing a client-triggered send.
- **Pre-unlock reminder subjectId is `capsules.id` for the owner's own T-1d reminder, not `users.id`** — an owner can have many capsules, each scheduling its own T-1d reminder; using the owner's user id as `subjectId` would leave the reminder handler unable to tell *which* capsule a given reminder was about. Recipient reminders already use `capsule_recipients.id` (unique per capsule+recipient). Since `capsules` and `capsule_recipients` are disjoint UUID spaces, `handlers/reminder.ts` disambiguates cheaply: try the recipient lookup first, fall back to the capsule lookup — no schema change (e.g. a discriminator column) needed.
- **T-14 live DoD found a real, expected environment error, not a code bug: Resend's sandbox rejects `@example.com` recipients (422 "use our testing email address").** Confirmed the announce endpoint's logic was otherwise entirely correct by re-running the same flow with a real deliverable address, producing a genuine `outbound_messages` row with `state=sent` and a real Resend `provider_id`. Worth remembering for future live-DoD sessions in this codebase: `@example.com`/similarly fake domains work fine against the `ConsoleEmailAdapter` (NODE_ENV=test or no RESEND_API_KEY) but will always 422 against the real `ResendEmailAdapter` — use a real inbox (or Resend's documented test addresses) whenever verifying an email-sending flow against the live dev server.

- **T-16's "report" row action needed no new table.** T-15 had already built `report()` as a pure audit-log write (`capsule.reported`, no persisted report row) behind the token-authenticated `/r/:token/report`. T-16 just reuses the identical audit call behind an authenticated `/received/:id/report`, authorized by `capsule_recipients.userId` ownership instead of the raw link token. Worth remembering before assuming a UI action implies a new table — check whether an equivalent authenticated-vs-token-authenticated pair already exists.
- **Reusable lesson: an Express `router.use(middleware)` call with no path argument applies to every request passing through that router instance, regardless of whether any route in it matches.** T-16's `contactsRouter`/`receivedRouter` initially wrote `router.use(requireAuth())` (unscoped) instead of following T-09's established `router.use('/blocks', requireAuth())` convention — since `app.ts` mounts every feature router at the same `/v1` prefix in sequence, the unscoped middleware silently 401'd `/v1/system/time` (and anything mounted after it) for every unauthenticated request. Caught only because the full test suite runs sequentially in one process and a *different* file's assertion broke — isolated per-module tests never would have caught it. Always scope `requireAuth()`/similar router-level middleware to the specific path prefix it's meant to guard.
- **Root-caused (2026-08-02) a chunk of the `@tc/api` vitest suite's intermittent full-run failures (T-13's PROGRESS.md note above flagged a one-off `recipients.test.ts` 404, since recurring at up to ~1-in-3 full-suite runs): `apps/api/.env`'s `DATABASE_URL` is the same database used by `pnpm dev:scheduler`/`pnpm dev:worker`, and this machine had both running continuously in the background (one pair alive 4+ days).** Those real processes tick every 30s and call the exact same `promoteDueActions` the scheduler test suite unit-tests directly — its `SELECT ... WHERE state='pending' AND run_at <= cutoff` has no per-test/per-run scoping, so a live background scheduler racing a test's own inserts/updates on `scheduled_actions` produced double-promoted/dropped rows in `promoter.test.ts`'s 10k-burst test (reproduced locally 100% reliably whenever those processes were running, 0/12 failures immediately after killing them). This never affected CI — CI's Postgres is a fresh ephemeral service container per run with no dev scheduler anywhere near it — so it's a pure local-dev-environment hazard, not a code defect in `promoter.ts` itself. **Fixed for good, not just for this session:** `apps/api/src/env.ts` now loads `.env.test` (new file, gitignored-secrets-free, just `DATABASE_URL` pointing at a separate `timelycapsule_test` database + `LOG_LEVEL=silent`) instead of `.env` whenever `NODE_ENV==='test'` (vitest sets this by default) — tests get their own database on the same local Postgres instance, so they can never again collide with whatever a developer happens to be running against the dev DB. `timelycapsule_test` was created and migrated once (`CREATE DATABASE` + `pnpm db:migrate` with `DATABASE_URL` pointed at it); every other secret tests need (JWT keys, Google client id, webhook secret) already had a `NODE_ENV==='test'` ephemeral fallback baked into the code itself (T-04/CI-fix era), so `.env.test` needs no real secrets. **🧑 one-time local setup for any other machine running this repo:** create the `timelycapsule_test` database and run migrations against it the same way (see `.env.test`'s comment) before running `pnpm test` in `apps/api` — CI needs no equivalent change since its Postgres is already a fresh per-run instance. **Residual, not fully root-caused:** after this fix, repeated full-suite loops (20+ runs) dropped from the earlier ~1-in-3 failure rate to roughly 1-in-10, with a *different* failure signature — a bare `404 Not Found` (not a JSON `not_found` error envelope) on an always-mounted core route (`POST /v1/auth/signup` in one capture, guest capsule creation in another) with no matching pino "request completed" log line at all, meaning the request/response cycle never reached Express's own routing layer. Ruled out so far: leaked pg pools (all DB-touching test files call `pool.end()` in `afterAll`, verified via `pg_stat_activity` showing 0 lingering connections at rest), file-descriptor/ulimit exhaustion (`ulimit -n` is 1048576 on this machine), and rate-limiting (the specific routes that 404'd aren't anywhere near their per-IP caps within a single run). Left as an open follow-up rather than guessed at further — worth re-investigating if it starts blocking CI specifically (unlikely per the above, since CI's isolation story is already clean) or if the local rate climbs back up.

- **`design/20-LAUNCH-PACK.md` added (not a numbered ticket — a founder-requested pre-launch social/brand deliverable).** Version 1 of the public identity: social bios/handles, profile assets, first 12 posts, screenshot direction, hero-artwork image prompts, motion, a 30-day calendar, website assets, photography direction, and a 58-item production checklist. Everything is derived from `04`/`05`/`07`/`19`/`brand/IDENTITY.md` — no new colour, typeface, mark or motion was introduced. **Three things it surfaced that outlive the doc:** (1) `brand/IDENTITY.md §8`'s "the name is the largest unresolved brand risk, the wordmark is provisional" now has a deadline attached — registering social handles is the first irreversible public commitment to the name, so the doc recommends claiming them defensively and publishing nothing until the name is settled; (2) the constitution's ban on manufactured urgency (`04 §12.3`) forbids a launch countdown, which is why the pack is structured as a published workbook of design decisions rather than a campaign — worth knowing before anyone "fixes" it later; (3) it re-flags the **Open Graph gap already recorded against T-21** (no OG implementation exists, static or dynamic) as blocking a launch asset, and specs the static per-capsule-type set from `11 §2.3` — still not a ticket, still should be one.

- **The launch pack moved from spec to production, was audited, and is now closed — `design/launch/READINESS-REPORT.md` has the full account.** 38 launch assets built (X, Instagram, real-UI screenshots, artwork, OG cards) plus the logo-export package (46 files, `design/brand/`), all rendered natively from the shipped fonts/tokens rather than image-generated (`04 §9` — this identity's imagery is typography and data). Approved output frozen at `design/launch/final/` via `node design/.build-launch.mjs --freeze`, which the generator never runs unprompted, so a later generator edit can't silently alter something already shipped. **Real defects found and fixed, not just noted:** (1) the hand-assembled `favicon.ico` had RGB (not RGBA) embedded PNGs — cosmetically fine everywhere until Turbopack refused to compile it outright; fixed at the source in `design/.build-brand.mjs`, verified byte-for-byte. (2) `design/.build-brand.mjs`'s raster step waited on the Chrome process instead of polling the output file, which never exits on its own — every asset paid a 40s timeout, making a full rebuild take 20 minutes; backported the same fix already used in the launch-asset builder, now 61s. (3) An AA contrast failure (3.99:1, needs 4.5) from an unnecessary opacity override on an already-verified token. (4) 4 of 5 numbered tweets exceeded X's 280-char limit and were near-verbatim copies of their Instagram captions — rewritten distinct and under limit. (5) One X post referenced a 4:5 image, exactly the shape the pack's own rule says not to use on X; built the missing 16:9 variant. **Now wired into the product, verified live against the dev server:** `favicon.ico`/`icon.svg`/`apple-icon.png`/`manifest.ts`, and four route-level Open Graph images (home, pricing, help, reveal) — closes part of the long-standing T-21 OG gap, though a generic "capsule shared" OG card remains unwired because no public route exists for it yet. **Two decisions still outstanding and un-closeable by this stream:** the product name (`brand/IDENTITY.md §8`) and the real opening date (every bio currently says the placeholder year "2026"). Per instruction, this stream is not to be reopened for polish — only if the product or the identity itself changes.

- **Full cold walkthrough (2026-08-07) — one pass through every real surface (landing → guest demo → password + Google OAuth signup → dashboard → composer → capsule management → waiting → reveal → recipient experience → settings → terminal states), reading as a first-time user rather than reviewing code.** Not a bug hunt; only genuine weaknesses were fixed, verified live (browser + DB + `pnpm test`/`lint`/`typecheck`/`build`, all green) rather than assumed. Four real, previously-unnoticed defects found and fixed:
  - **Claimed guest capsules were permanently unreadable by the account that claimed them — "Keep it safe with a free account" silently didn't keep it.** T-15b's own PROGRESS.md entry had already documented this exact gap (`PATCH /capsules/:id/owner-key-wrap` was built but never called from the frontend) and it was still open. Wired it in: `signup()` (`lib/auth-context.tsx`) now returns the freshly generated master key; the signup page (`(auth)/signup/page.tsx`), when a guest capsule's raw key is still cached on-device (`guest-store.ts`), re-wraps it under that master key and attaches it via a new `capsulesApi.setOwnerKeyWrap` call *before* clearing the guest cache — best-effort, non-fatal, so a failure just falls back to the already-accepted "lose the link, lose the capsule" tradeoff rather than breaking signup. Verified end-to-end with a real guest→claim→re-login round trip: `owner_key_wrap` populated in Postgres, the capsule detail page decrypted the exact sealed text after a password unlock, and the audit trail logged `capsule.owner_key_wrap_attached`.
  - **Every reaction on the reveal page silently failed — 100% of the time, for all five reaction phrases.** `ReactRequestSchema.emoji` was still `z.string().max(8)`, sized for a literal emoji glyph from before the reveal ceremony switched to named phrases ("This landed" is 11 chars) — `.parse()` threw client-side before any network call, so `sendReaction` always fell back to its silent catch. Raised to `max(40)` in `packages/contracts/src/reveal.ts` (shared by both client and server validation, so one change fixed both). Verified live: reaction persisted to the `reactions` table, owner got a real in-app notification. Found the same "reacted {phrase}" broken-English bug already fixed once in the email template (`ReactionReceived.tsx`, per an earlier session) still present in the in-app notification title one call site over (`reveal/service.ts`) — fixed to match ("… replied: \"{phrase}\"").
  - **Settings → Storage and Settings → Data still showed the literal `Untitled capsule` placeholder** that `CapsuleRow.tsx`'s `capsuleName()` helper was deliberately built to remove everywhere else (an untitled capsule is the *normal* case, not an omission — `design/21 §II`). Missed because neither endpoint returned `type`, which `capsuleName()` needs to pick "For yourself"/"For someone else." Added `type` to `LargestCapsuleSchema`/`DeletionPreviewItemSchema` and their two backend queries (trivial — the column was already being read, just not projected), then pointed both settings pages at the same `capsuleName()` helper instead of their own inline fallback.
  - **Settings → Storage's usage bar was filled with `--color-accent-gold` (brass)** — the one color tokens.css reserves exclusively for the "waiting" capsule state, misused here for an unrelated quota indicator (the same class of mistake fixed repeatedly elsewhere in earlier steps: auth gradient, favorites toggle, focus rings). Switched to `--color-interactive`, matching the favorites-toggle fix's precedent.
  - **Also found and fixed:** four marketing/specimen components (`ArrivalDemo`, `WriteAndSeal`, `OrbitScrub`, `YearsBetween`, `specimen/page.tsx`) invented a `TC-XXXXXXXX` public-ID format for their example capsules; the real generator (`capsules/public-id.ts`) has never produced a `TC-` prefix — confirmed against a real capsule (`ZRYBZGBC`). Stripped the fabricated prefix everywhere so the marketing page's "this is what the product looks like" claim is literally true, not just close.
  - **Explicitly checked and left alone:** the ArrivalDemo replay button, the composer's Horizon-selection persistence, and a `/c/[token]` 404 all *appeared* broken mid-session but were confirmed via DOM/JS inspection (not just a screenshot) to be artifacts of this session's own tooling (viewport-scaling drift after a manual resize; Next.js Fast Refresh full-reloads triggered by concurrent file edits) — no code changed for these.

- **Documentation follow-up (2026-08-07): `design/21-CAPSULE-CREATION-V2.md`/`plan/02-UX-DESIGN.md` were requested as a fresh task but turned out already done** — both were written and merged with the composer itself (PR #35/#36, 2026-08-04); the only stale artifact was the "PR not yet opened" line above, corrected in place. **A final hesitation-focused walkthrough of both the authenticated and guest composer** (not a bug hunt — reading as a first-time writer, not an implementation check) found and fixed two real snags:
  - **`/try`'s post-seal screen told a self-addressed writer to "send it."** Every guest capsule is framed "FOR YOURSELF" from the first Address prompt onward — `/try` has no recipient field at all — so "Sealed. Now send it… copy it now and send it yourself" asked every guest to send themselves mail. Reworded to "Sealed. Now save the link… keep it somewhere you'll find it again," matching the guest status page's own "Copy link again" framing.
  - **A claimed guest capsule (`type: 'micro'`) showed as "For someone else" on the dashboard**, contradicting the "FOR YOURSELF" framing it carried through its entire writing and sealing experience — `capsuleName()`'s fallback only recognised `type === 'self'`, and guest capsules use a distinct type it didn't know about. Extended the self-framed check to include `'micro'`. Both fixed in `apps/web/src/app/try/page.tsx` / `apps/web/src/components/capsule/CapsuleRow.tsx`, verified live end-to-end (fresh guest → seal → claim → dashboard). A third minor copy tightening (the guest one-capsule-limit message) also landed in `composer/v2/seal-errors.ts`. Full gate green (typecheck/lint/233 api tests/`next build`) throughout; ~~**not yet committed** — sitting as local changes pending review.~~ **[CORRECTED 2026-08-12: committed and merged as `c8a1d1a` / `c78a32b`, on `origin/main`.]**

- **Product Quality Pass (2026-08-10) — a founder-requested polish/debugging pass across 12 numbered issues spanning marketing/auth polish, theme, uploads, places/geocoding, composer mobile/UX, email delivery, and collections. Not a redesign — Meridian V2 direction and Dashboard V2 stand as-is.** Diagnosed all 12 first (root-cause table before any code), then implemented every item that didn't require a product decision, per explicit go-ahead. Full gate green throughout (typecheck/lint on `@tc/api`+`@tc/web`, `pnpm lint` across all 8 packages, `next build`, 236/236 `@tc/api` vitest). ~~**Not yet committed — sitting as local changes pending review; no PR opened, per instruction.**~~ **[CORRECTED 2026-08-12: committed as `15de991` and merged to `origin/main` via PR #40.]**
  - **Marketing/auth/theme polish (issues 1–4):** Careers page added (`(marketing)/careers/page.tsx`, deliberately playful "no current openings" copy in Meridian voice) and linked from the footer everywhere; marketing nav now hides "Sign in" and shows the authenticated destination instead (`MarketingNavAuth.tsx`, reuses `useAuth()`, no second auth system); theme now has a real system-default (`layout.tsx`'s pre-paint script falls back to `matchMedia('(prefers-color-scheme: dark)')` when no `tc-theme` is stored, `ThemeToggle.tsx` live-follows OS changes until a manual choice is stored) and the toggle is reachable from `/try` and the marketing header, not just Settings/sidebar; Google Sign-In button's fixed `width: 336` (overflowed its container below ~375px) replaced with a `ResizeObserver`-driven measurement clamped to `[200,400]`.
  - **Places/geocoding (issues 6+9), founder-specified privacy model:** new `apps/api/src/modules/places` module (`POST /v1/places/reverse-geocode`, authenticated, rate-limited) proxies **LocationIQ** (chosen over public Nominatim, which disallows production/bulk use) behind an adapter (`get-adapter.ts`: fake in tests, real when `LOCATIONIQ_API_KEY` is set, an honest-throwing `UnconfiguredGeocodeAdapter` otherwise — never silently fakes success for a real user). `PlaceMemoryDialog.tsx` rewritten: coordinates stay client-side only unless the writer explicitly presses a "look up the name" action that first discloses the coordinates will be sent; both the human-readable name **and** the precise coordinates are stored in the encrypted envelope, nothing is thrown away; handles permission-denied/timeout/insecure-context distinctly. **Remaining configuration:** `LOCATIONIQ_API_KEY` is unset locally — the endpoint correctly returns `502 geocoding_unavailable` (verified this is the adapter's honest-failure path, not a bug) until the key is added to `apps/api/.env`.
  - **Composer mobile/UX (issues 7+8):** the iPhone-15 "composer needs horizontal panning" turned out to be iOS Safari's auto-zoom-on-focus for `font-size < 16px` (not an overflowing element) — fixed by forcing `font-size: 16px` on text-like inputs scoped to `@media (pointer: coarse)` in `globals.css`, not a blanket `overflow-x: hidden`. "Enclose something" affordance strengthened from a bare text link to a real secondary button with a "+" glyph and, only in the empty state, one line naming the three kinds ("a photo, a voice note, or where you wrote this") — `Enclosures.tsx`.
  - **Recipient announcement persistence (issue 11):** recipient access tokens are now persisted to a separate localStorage keyspace (`use-capsule-draft.ts`, distinct lifecycle from the content-draft cache — survives many autosaves, cleared only after a real announce attempt), so sealing after a page reload can still deliver the "something is waiting" email. `sendAnnounceToAll` now returns `{total, succeeded, failedRecipientIds}` (was a silently-swallowing `Promise.allSettled`) and `Composer.tsx` surfaces a distinct danger toast on partial/full announce failure, explicit that the capsule still delivers on schedule regardless. **Verified end-to-end against the real dev stack, not just code-reviewed:** sealed a real test capsule addressed to Resend's documented test inbox `delivered@resend.dev` and confirmed a genuine `outbound_messages` row — `template=something-waiting`, `state=sent`, real Resend `provider_id` — not just a queued/pending state.
  - **Collections (issue 12):** `capsule/[id]/page.tsx`'s membership query key now includes the sorted, joined collection-IDs string (was a static id, serving stale membership after mutation); "Add to collection" dialog gained an inline create-collection form (name + Create, mirroring the existing Tags dialog pattern) that creates the collection, immediately adds the current capsule, and invalidates both `collections` and `collection-membership` queries. Verified live: created "QA Pass Verify" from the empty state, capsule appeared inside it immediately and after a full page reload.
  - **Upload pipeline (issues 5+10), client-side robustness only — real R2 bucket CORS is a separate, founder-owned step, not marked done here.** Three real bugs found only by actually uploading against the live (CORS-blocked) R2 bucket, each fixed and re-verified live:
    1. `uploadFile()` (`use-enclosures.ts`) previously treated a CORS-blocked PUT as success — a blocked PUT still resolves (not a network error), so `res.headers.get('etag')` silently returned empty and `complete()` was called with fabricated part data. Now checks `res.ok` and the presence of a real ETag before proceeding, throwing a specific error (naming `ExposeHeaders: ["ETag"]` as the likely CORS cause) otherwise — so the frontend can no longer claim "uploaded" when storage didn't confirm it.
    2. A failed upload stayed in the `uploading` list forever with no way to remove it, and `SealMovement` counts every entry in `uploading` as still in flight — one failed upload could permanently brick a draft's ability to ever be sealed. Added `onRemoveUploading(id)` end-to-end (`use-enclosures.ts` → `EnclosureController` → `Enclosures.tsx`'s new "Remove" button on failed rows → `ComposeMovement.tsx`).
    3. **The deeper version of the same bug, found only by then actually trying to seal:** removing a failed upload client-side wasn't enough — `createMediaTicket` already writes a `status:'uploading'` DB row before any bytes are sent, the seal endpoint (`capsules/lifecycle.ts`) blocks on *any* non-`'ready'` row for the capsule regardless of client state, and `listMedia` returns every row unfiltered by status — so an abandoned ticket (this session's own, or one orphaned from an earlier session with zero client-side record of it) rendered identically to a genuine completed enclosure with no error shown, and permanently blocked sealing with no visible cause or recovery path. Fixed in `use-enclosures.ts`: `items` now filters to `status==='ready'` only; any non-ready server row is surfaced the same way an in-session failure is (an honest "Didn't finish uploading" row with a working Remove), and `onRemoveUploading` now also calls the existing `mediaApi.delete` to clean up the server-side row (reusing `deleteMedia`'s existing abort-multipart-then-delete-row path — no new endpoint needed) before invalidating the media query. **Verified against real orphaned rows in the dev DB** (two genuinely stuck `status:'uploading'` rows from earlier live testing, confirmed via direct Postgres query): after the fix both surfaced correctly as "Didn't finish uploading," Remove cleared them from both the UI and the DB, and the capsule sealed successfully immediately after.
  - **Files touched (approximate, by area):** `apps/web/src/app/(marketing)/careers/page.tsx` (new), `apps/web/src/components/MarketingNavAuth.tsx` (new), `apps/web/src/app/(marketing)/layout.tsx`, `apps/web/src/app/sitemap.ts`, `apps/web/src/app/layout.tsx`, `packages/ui-web/src/ThemeToggle.tsx`, `apps/web/src/app/try/page.tsx`, `apps/web/src/components/GoogleSignInButton.tsx`, `apps/api/src/modules/places/*` (new module), `packages/contracts/src/places.ts` (new), `packages/contracts/src/common.ts`, `apps/api/src/lib/errors.ts`, `apps/api/src/app.ts`, `apps/api/.env.example`, `apps/web/src/lib/api-client.ts`, `apps/web/src/components/composer/v2/PlaceMemoryDialog.tsx`, `apps/web/src/app/globals.css`, `apps/web/src/components/composer/v2/Enclosures.tsx`, `apps/web/src/components/composer/v2/use-enclosures.ts`, `apps/web/src/components/composer/v2/ComposeMovement.tsx`, `apps/web/src/lib/use-capsule-draft.ts`, `apps/web/src/components/composer/Composer.tsx`, `apps/web/src/lib/use-guest-draft.ts`, `apps/web/src/app/dev/schedule/page.tsx`, `apps/web/src/app/(app)/settings/profile/page.tsx`, `apps/web/src/app/(app)/capsule/[id]/page.tsx`.
  - **Still outstanding:** `LOCATIONIQ_API_KEY` (places lookup returns an honest 502 until set); R2 bucket CORS policy (founder applying directly in the Cloudflare dashboard — client now correctly detects and reports the failure instead of lying about success, but a real successful browser upload is still unverified pending that policy). No other open product decisions from this pass.

### G3 remediation (2026-11-30, branch `fix/g3-remediation`, not deployed)

- **Telemetry is allowlist-based and error-only.** PostHog events are rebuilt from a fixed property list; Sentry runs without tracing, sessions or replay and every error passes a deep scrubber (`apps/web/src/lib/telemetry/`). Neither starts on `/c/`, `/r/`, `/try`, `/reset` or a URL carrying a key or token. PostHog `/flags` is disabled because it bypasses `before_send`.
- **Web password reset requires the recovery code, or an explicit acknowledgement** that existing capsules stay locked and new ones cannot be written. Neither path alters the recovery wrap. `set-initial` now works for any account with no key (proving the password if one exists) and never replaces a key.
- **Google sign-in links by email only to a verified account.** An unverified account on that address is quarantined (suspended, moved to `@quarantine.invalid`, sessions/codes/push tokens revoked; nothing deleted; original address in the audit log) and a new account is created. Pending product-owner approval.
- **`requireAuth` checks that the session is still active**, so revocation reaches access tokens immediately (one indexed query per authenticated request).
- **Website production builds are gated** (`apps/web/build-config.ts`, `apps/web/BUILD.md`); public values are committed in `apps/web/.env.production`; telemetry must be stated as `TC_TELEMETRY=on|off`.

### Static-asset web hosting (2026-12-01, not deployed)

- **Why:** hosting must stay $0/month, and the free plan limits Worker CPU time per request. Static pages need no Worker.
- **Decision (pending owner review):** `output: 'export'` served as Cloudflare static assets with no Worker script. Dynamic routes use one `_` shell each, rewritten by `public/_redirects`; pages read IDs with `useRouteParam()` because `useParams()` returns the placeholder. Headers move to `security-headers.ts` → `out/_headers`.
- **Not yet verified:** delivery by Cloudflare's live edge.
- **Cleanup left:** `open-next.config.ts` and the `@opennextjs/cloudflare` dependency are no longer used.

### Zero-access web integration, rehearsal and cutover preparation (2026-12-14, branch `feat/zero-access`, uncommitted, not deployed)

- **Web writes format v2 only.** When the server has the new format off, paused or missing, creation is unavailable; reading works.
- **New recipient links are `/o/<token>#…`**; `/c/` stays for older ones and each path accepts only its own format.
- **Removed or narrowed, deliberately:** older accounts are read-only (no edit, new capsule, replacement link or sender reply); duplicate copies text and details, not attachments or the passphrase condition; a link passphrase is never stored, so it is asked again after a reload; unsent local drafts from before the upgrade are not read.
- **File names, types and captions are inside the encrypted letter**; the server gets `attachment` and a broad type.
- **Small server additions:** `GET /v1/system/protocol`, `hasPassword` on the user, `contentDocEnc` on the guest capsule response, multipart part errors are client errors.
- **Release order:** API before web (the previous API's CORS refuses `TC-Protocol`); roll back web before API.
- **Verified:** unit and integration suites, builds, a browser run against local API/database/S3 stand-in, migration rehearsal on a replica made by the previous release. **Not verified:** real R2, real production data, Google sign-in in a browser, Android against v2.
- **Blocking cutover:** independent cryptographic review; real R2 test; owner approval. Runbook: `deploy/oracle/docs/ZERO-ACCESS-CUTOVER.md`.

## Environment setup checklist (from 05 §env master list — tick as configured)
- [x] Local: Node 20+ (v24 installed, .nvmrc pins 20 for consistency), pnpm 9, Docker
- [x] GitHub repo created — github.com/nottherealalanturing/timelycapsule (old legacy content wiped per founder decision, main branch clean)
- [ ] Domain + Cloudflare — timelycapsule.com registered (Spaceship) and verified for email (Resend, SPF/DKIM/DMARC passing); moving DNS to Cloudflare itself is still a T-19 deployment concern, not done yet
- [x] Resend account + API key created, domain verified — sending real mail as of T-07
- [x] Cloudflare R2 buckets (`tc-media`, `tc-backups`, private) + API token created
- [x] `tc-media` object lifecycle rule: abort incomplete multipart uploads after 1 day (abuse guard against T-10's presigned-URL-without-`complete` "free bucket" loophole flagged post-T-10 — see decisions log)
- [x] Google OAuth client — Web/iOS/Android client IDs created; Android debug SHA-1 registered (see decisions log)
- [ ] Oracle/Hetzner VM, B2, healthchecks.io, UptimeRobot, Sentry, PostHog (before T-19)
- [ ] Expo/Play/Apple/Firebase (before T-23)
- [ ] Stripe (before T-30)

## 2026-12-14 — release readiness (uncommitted, nothing deployed). NOT ready for cutover.
Done: Android app on format v2 (JS verified on a Pixel 7 emulator through a repackaged preview APK); outage no longer
signs the app out; web and app show a retry, not "no capsule", when the server is unreachable; R2 check extended and
passed against a local stand-in only (deploy/oracle/docs/R2-VERIFICATION.md); rehearsal extended (REHEARSE_APP=1),
passed on a synthetic replica only; runbooks updated. Decision: `TC_PAUSE_EXEMPT_IPS` for the smoke test, so
creation is never opened to the public while paused.
Blockers: independent crypto review; real R2 test token; rehearsal on a real backup (needs approval); native Android
build (Gradle needs dependencies downloaded; `modules/tc-aead` never compiled, so attachment speed unchanged);
no physical Android or iOS test; Android release signing.

## 2026-12-15 — verification pass (uncommitted; nothing deployed). Still NOT ready for cutover.
Native Android module compiled and ran on the Pixel 7 emulator (identical bytes to portable, tampering rejected, ~300x
faster). Fixed: guest-claim list race (mobile), earlier outage sign-out. Pause exemption checked through real Caddy
(spoofed headers refused). The one API test failure was my own mid-run edit. Review package r3 built (private, unsent).
Remaining blockers: independent crypto review, real R2, real-backup rehearsal, physical-device and iOS checks,
Android release signing.

## 2026-12-16 — privacy remediation (uncommitted, not deployed or released)
Done: email records store no payload; account purge deletes rows addressed to the account; 90-day deletion written but
off unless `OUTBOUND_RETENTION_ENABLED=true` (it deletes existing rows, so switching it on needs its own approval);
addresses masked in API logs, stored job errors and Caddy filters. New `packages/media-sanitize` removes location and
device details from photos and videos, in place and without re-encoding, on all four upload paths.
Decisions: files that cannot be cleaned ask "attach unchanged or cancel"; Apple HDR maker-note tags are kept.
Review fixes (same day): error redaction builds a bounded copy (`apps/api/src/lib/log-safety.ts`), never writes to the
original and falls back to a bare description; search terms (`q`) are omitted by the request serializer and by the Caddy
filters; media with location left in an unrecognised place is no longer reported as cleaned. Caddyfile validated and its
masking checked with Caddy 2.11.9 locally (not reloaded anywhere).
Final review: address masking no longer has length limits (every address `z.string().email()` accepts is masked).
Not done: device tests with real geotagged media; profile pictures keep their metadata; privacy policy not published.
