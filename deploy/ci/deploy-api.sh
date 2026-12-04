#!/bin/bash
# deploy-api.sh <tag> <commit-sha>: release one commit of main to tc-app with the existing tools.
#   1. refuse if the server's compose file or tc-switch differ from this commit (release.sh ships neither)
#   2. release.sh builds the image and loads it on tc-app (skipped if this exact commit is already there)
#   3. tc-switch migrates first, then replaces api/worker/scheduler (run under systemd: survives an SSH drop)
#   4. verify all three services run that image, then the public health check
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

echo "== 1/4 server files match this commit"
for f in docker-compose.yml tc-switch; do
  want=$(shasum -a 256 "$ROOT/deploy/oracle/tc-app/$f" | cut -d' ' -f1)
  got=$("${SSH[@]}" "sha256sum /opt/timelycapsule/$f" | cut -d' ' -f1)
  [ "$want" = "$got" ] || { echo "REFUSE: /opt/timelycapsule/$f differs from the repository. Install it first (deploy/DEPLOY.md)."; exit 3; }
done

echo "== 2/4 image $IMG"
have=$("${SSH[@]}" "sudo docker image inspect '$IMG' --format '{{index .Config.Labels \"org.opencontainers.image.revision\"}}' 2>/dev/null || true")
if [ -z "$have" ]; then
  TC_SSH_HOST="$HOST" "$RELEASE" "$TAG"
elif [ "$have" = "$SHA" ]; then
  echo "already on the server, built from this commit"
else
  echo "REFUSE: $IMG exists on the server but was built from another commit"; exit 4
fi

echo "== 3/4 migrate, then switch (tc-switch)"
$TIP_CHECK
rc=0
"${SSH[@]}" "since=\$(date '+%F %T'); sudo systemd-run --quiet --wait --collect --unit=tc-ci-switch --setenv=HOME=/root /opt/timelycapsule/tc-switch '$TAG'; rc=\$?; sudo journalctl -u tc-ci-switch --since \"\$since\" --no-pager -o cat; exit \$rc" || rc=$?
if [ "$rc" != 0 ]; then
  echo "FAILED: switch exited $rc (10 migration failed, nothing replaced; 20 up failed; 30 api unhealthy)."
  echo "No automatic rollback. See deploy/DEPLOY.md."
  exit "$rc"
fi

echo "== 4/4 verify"
sleep "$SETTLE"
for s in api worker scheduler; do
  state=$("${SSH[@]}" "cd /opt/timelycapsule && sudo docker inspect -f '{{.Config.Image}} {{.State.Status}} {{.RestartCount}}' \$(sudo docker compose ps -q $s)")
  echo "$s: $state"
  [ "$state" = "$IMG running 0" ] || { echo "FAILED: $s is not running $IMG cleanly"; exit 5; }
done
$CURL -fsS --retry 5 --retry-delay 5 --retry-all-errors -m 20 https://api.timelycapsule.com/health | grep -q '"status":"ok"' \
  || { echo "FAILED: public health check"; exit 6; }
echo "OK: deployed commit $SHA as $IMG"
