#!/bin/bash
# deploy-api.sh <tag> <commit-sha> [--check]: release one commit of main to tc-app with the existing tools.
#   1. refuse if the server's compose file or tc-switch differ from this commit (release.sh ships neither)
#   2. release.sh builds the image and loads it on tc-app (skipped if this exact commit is already there)
#   3. tc-switch migrates first, then replaces api/worker/scheduler (run under systemd: survives an SSH drop)
#   4. verify all three services run that image, then the public health check
# --check changes nothing: server files, image provenance and the state of the three services.
# On the server every command goes through tc-ci-gate (deploy/oracle/tc-app/tc-ci-gate).
# Test hooks: TC_SSH (ssh command), TC_RELEASE, TC_TIP_CHECK, TC_CURL, TC_SETTLE_S.
set -euo pipefail

TAG="${1:?usage: deploy-api.sh <tag> <sha>}"
SHA="${2:?usage: deploy-api.sh <tag> <sha>}"
[[ "$TAG" =~ ^v[0-9]{4}\.[0-9]{1,2}\.[0-9]+$ ]] || { echo "REFUSE: bad tag"; exit 2; }
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "REFUSE: bad commit sha"; exit 2; }
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
HOST="${TC_SSH_HOST:-tc-app-deploy}"
read -ra SSH <<< "${TC_SSH:-ssh -o BatchMode=yes -o ConnectTimeout=20 $HOST}"
RELEASE="${TC_RELEASE:-$ROOT/deploy/oracle/release.sh}"
TIP_CHECK="${TC_TIP_CHECK:-python3 $ROOT/deploy/ci/pipeline.py tip}"
CURL="${TC_CURL:-curl}"
SETTLE="${TC_SETTLE_S:-30}"
IMG="timelycapsule-api:$TAG"
CHECK="${3:-}"
[ -z "$CHECK" ] || [ "$CHECK" = --check ] || { echo "REFUSE: unknown option"; exit 2; }

echo "== 1/4 server files match this commit"
remote=$("${SSH[@]}" ci-hashes)
for f in docker-compose.yml tc-switch tc-ci-gate; do
  want=$(shasum -a 256 "$ROOT/deploy/oracle/tc-app/$f" | cut -d' ' -f1)
  got=$(awk -v f="$f" '$2 ~ ("/" f "$") {print $1}' <<< "$remote")
  [ "$want" = "$got" ] || { echo "REFUSE: $f on the server differs from the repository. Install it first (deploy/DEPLOY.md)."; exit 3; }
done

verify_services() {
  local status s
  status=$("${SSH[@]}" ci-status)
  echo "$status"
  for s in api worker scheduler; do
    grep -qx "$s $IMG running 0" <<< "$status" || { echo "FAILED: $s is not running $IMG cleanly"; return 5; }
  done
}

echo "== 2/4 image $IMG"
have=$("${SSH[@]}" "ci-revision $TAG")
if [ -n "$have" ] && [ "$have" != "$SHA" ]; then
  echo "REFUSE: $IMG exists on the server but was built from another commit"; exit 4
fi
if [ "$CHECK" = --check ]; then
  [ -n "$have" ] || { echo "FAILED: $IMG is not on the server"; exit 4; }
  verify_services
  echo "CHECK OK: $IMG (commit $SHA) is what is running. Nothing was changed."
  exit 0
fi
if [ -z "$have" ]; then
  TC_SSH_HOST="$HOST" "$RELEASE" "$TAG"
else
  echo "already on the server, built from this commit"
fi

echo "== 3/4 migrate, then switch (tc-switch)"
$TIP_CHECK
rc=0
"${SSH[@]}" "ci-switch $TAG" || rc=$?
if [ "$rc" != 0 ]; then
  echo "FAILED: switch exited $rc (10 migration failed, nothing replaced; 20 up failed; 30 api unhealthy)."
  echo "No automatic rollback. See deploy/DEPLOY.md."
  exit "$rc"
fi

echo "== 4/4 verify"
sleep "$SETTLE"
verify_services
$CURL -fsS --retry 5 --retry-delay 5 --retry-all-errors -m 20 https://api.timelycapsule.com/health | grep -q '"status":"ok"' \
  || { echo "FAILED: public health check"; exit 6; }
echo "OK: deployed commit $SHA as $IMG"
