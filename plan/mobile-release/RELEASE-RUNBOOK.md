# Mobile release runbook (Google Play internal testing, TestFlight)

State on 2026-12-15, branch `feat/mobile-v2-release` (local, uncommitted). Nothing has been uploaded to either store.

## Android: build a signed bundle locally (what was done)

```bash
cd apps/mobile
pnpm install
pnpm exec expo prebuild --platform android --no-install   # generates android/ (gitignored)
# android/app/build.gradle: add a `release` signingConfig that reads TC_KEYSTORE, TC_STORE_PASS, TC_KEY_ALIAS, TC_KEY_PASS
# from the environment and use it for the release build type. Do NOT use the machine-wide init script for a fresh
# prebuild: it fails with "too late to add signing configs". A separate GRADLE_USER_HOME avoids it.
set -a; source ~/.tc-signing.env; set +a
cd android && ./gradlew :app:bundleRelease -PreactNativeArchitectures=arm64-v8a
```

Output: `android/app/build/outputs/bundle/release/app-release.aab`. Built as arm64-v8a only because of disk space; for the store, build with `-PreactNativeArchitectures=arm64-v8a,armeabi-v7a,x86_64` (needs about 3 GB free).

## Android: through EAS (preferred for Play)

```bash
npm i -g eas-cli          # not installed on this Mac
eas login
eas build --platform android --profile production      # app-bundle, API address set in eas.json
eas credentials                                         # first time: upload key or let EAS generate one
eas submit --platform android --profile production      # needs a Play service-account key; do after owner approval
```

`versionCode` is managed remotely (`appVersionSource: remote`, `autoIncrement`). After the first upload to Play, copy the Play App Signing SHA-256 into `apps/web/public/.well-known/assetlinks.json` and deploy the web app.

## iOS: build for TestFlight

Needs the owner's Apple Developer account. None of this has been run.

```bash
cd apps/mobile
eas login
eas credentials --platform ios        # distribution certificate and provisioning profile; registers com.timelycapsule.app
eas build --platform ios --profile production
eas submit --platform ios --profile production   # after approval
```

Before the first build: confirm the team ID (`J32F43M92R` in `apple-app-site-association` is unverified), answer the encryption export question (see STORE-COMPLIANCE.md), and install full Xcode command-line tools plus about 10 GB of free disk for a local build (`pod install`, then `xcodebuild`).

## Verified in this work

- `expo prebuild --platform ios` succeeds; bundle id `com.timelycapsule.app`, associated domain `applinks:timelycapsule.com`, camera, microphone, photo-library and location strings are in `Info.plist`; the `TcAead` pod is found by Expo autolinking.
- The iOS `TcAead` module (CryptoKit) was compiled on macOS and its output is byte-identical to the portable `@noble/ciphers` implementation for AES-256-GCM (with and without additional data) and SHA-256; tampered data and mismatched additional data are rejected (`apps/mobile/modules/tc-aead/scripts/verify-parity.sh`).
- NOT verified: building the iOS app, running it in a simulator, running the module inside Hermes, performance on a device.

## Android signing (fixes the "too late to add signing configs" Gradle failure)
Cause: the machine-wide init script `~/.gradle/init.d/timelycapsule-eas-signing.gradle` mutates signing configs after
evaluation, which fails on a freshly prebuilt project. Do not edit that script. For local release builds:
1. `npx expo prebuild --platform android`, then add to `android/app/build.gradle` a `release` signingConfig reading
   `TC_KEYSTORE`, `TC_STORE_PASS`, `TC_KEY_ALIAS`, `TC_KEY_PASS` from `~/.tc-signing.env` (never committed).
2. Build with an isolated Gradle home so the init script is not applied:
   `GRADLE_USER_HOME=<scratch>/gradle-home ./gradlew bundleRelease -PreactNativeArchitectures=arm64-v8a`
3. For Play uploads, prefer EAS-managed credentials; with Play App Signing the upload key fingerprint is what Play asks
   for (`keytool -list -v -keystore <upload keystore>`), and the app-signing SHA-256 shown in Play Console must then be
   added to `assetlinks.json` on timelycapsule.com so App Links verify for Play-installed builds.
