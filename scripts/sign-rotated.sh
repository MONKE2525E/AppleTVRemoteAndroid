#!/usr/bin/env bash
# Signs a release APK with the rotated key and its APK Signature Scheme v3 lineage.
#
# Usage: scripts/sign-rotated.sh input.apk output.apk
#
# Environment:
#   OLD_KEYSTORE, OLD_KEY_ALIAS      the original signing key (still signs for Android 8)
#   NEW_KEYSTORE, NEW_KEY_ALIAS      the rotated key
#   SIGNING_LINEAGE                  the lineage file made by `apksigner rotate`
#   OLD_STORE_PASSWORD or OLD_STORE_PASSWORD_FILE
#   NEW_STORE_PASSWORD or NEW_STORE_PASSWORD_FILE
#   OLD_KEY_PASSWORD[_FILE], NEW_KEY_PASSWORD[_FILE]   only if they differ from the store password
#   APKSIGNER                        optional path to apksigner
set -euo pipefail

fail() { echo "sign-rotated: $*" >&2; exit 1; }
[ $# -eq 2 ] || fail "usage: sign-rotated.sh input.apk output.apk"
input=$1 output=$2
[ -f "$input" ] || fail "input APK not found: $input"
for name in OLD_KEYSTORE OLD_KEY_ALIAS NEW_KEYSTORE NEW_KEY_ALIAS SIGNING_LINEAGE; do
  [ -n "${!name:-}" ] || fail "$name is not set"
done
for file in "$OLD_KEYSTORE" "$NEW_KEYSTORE" "$SIGNING_LINEAGE"; do
  [ -s "$file" ] || fail "missing file: $file"
done
apksigner=${APKSIGNER:-${ANDROID_HOME:?set ANDROID_HOME or APKSIGNER}/build-tools/36.1.0/apksigner}

# Passwords reach apksigner as env: or file: sources, never as command-line values.
password_args() { # flag variable-prefix required
  local value="$2" file="$2_FILE"
  if [ -n "${!file:-}" ]; then args+=("$1" "file:${!file}")
  elif [ -n "${!value:-}" ]; then export "${value?}"; args+=("$1" "env:$value")
  elif [ "$3" = required ]; then fail "set $value or $file"
  fi
}
args=(--ks "$OLD_KEYSTORE" --ks-key-alias "$OLD_KEY_ALIAS")
password_args --ks-pass OLD_STORE_PASSWORD required
password_args --key-pass OLD_KEY_PASSWORD optional
args+=(--next-signer --ks "$NEW_KEYSTORE" --ks-key-alias "$NEW_KEY_ALIAS")
password_args --ks-pass NEW_STORE_PASSWORD required
password_args --key-pass NEW_KEY_PASSWORD optional

"$apksigner" sign "${args[@]}" --lineage "$SIGNING_LINEAGE" --rotation-min-sdk-version 28 --v4-signing-enabled false --out "$output" "$input"

# Refuse to hand back an APK that installed apps would reject.
root=$(cd "$(dirname "$0")/.." && pwd)
pinned=$(grep -oE 'ROTATED_CERTIFICATE = "[0-9a-f]{64}"' "$root/android/app/src/main/java/com/privateremote/appletv/updates/SigningTrust.kt" | grep -oE '[0-9a-f]{64}') || fail "pinned certificate not found"
signer() { "$apksigner" verify --print-certs --min-sdk-version "$1" --max-sdk-version "$2" "$output" | grep -m1 'certificate SHA-256 digest' | grep -oE '[0-9a-f]{64}$'; }
if [ "$(signer 28 36)" != "$pinned" ] || [ "$(signer 26 27)" = "$pinned" ]; then
  rm -f "$output"
  fail "signed APK does not match the certificate pinned in the updater"
fi
echo "sign-rotated: signed $output"
