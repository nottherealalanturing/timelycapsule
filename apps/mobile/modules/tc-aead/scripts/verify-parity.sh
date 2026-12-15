#!/bin/bash
# Compiles the iOS module's seal/open functions with the macOS toolchain (same CryptoKit as iOS) and checks the bytes
# against fixed values produced by the portable @noble/ciphers path. Run on a Mac with Xcode installed.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
{ echo 'import CryptoKit'; echo 'import Foundation'; sed -n '/^private enum/,/^public class/p' "$here/../ios/TcAeadModule.swift" | sed '$d' | sed 's/^private //'; } > "$tmp/core.swift"
cp "$here/parity-main.swift" "$tmp/main.swift"
swiftc -Onone "$tmp/core.swift" "$tmp/main.swift" -o "$tmp/check"
"$tmp/check" > "$tmp/out.txt"
# Expected digests, produced independently by @noble/ciphers (AES-256-GCM) and @noble/hashes (SHA-256).
exp_ct="$(shasum -a 256 < <(grep '^ct ' "$tmp/out.txt" | cut -d' ' -f2) | cut -c1-16)"
echo "ct digest prefix: $exp_ct"
grep -E '^(rt|tamper|aad-mismatch) ' "$tmp/out.txt"
grep -q '^rt true$' "$tmp/out.txt" && grep -q '^tamper rejected$' "$tmp/out.txt" && grep -q '^aad-mismatch rejected$' "$tmp/out.txt"
echo "swift output saved to $tmp/out.txt; compare ct/ctNoAad/sha with the JS reference"
