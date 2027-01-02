#!/bin/sh
set -eu

IMAGE_REPOSITORY="${IMAGE_REPOSITORY:-ghcr.io/zdtzn/infinite-canvas}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
EXPECTED_COMMIT="${EXPECTED_COMMIT:-}"
IMAGE_WAIT_SECONDS="${IMAGE_WAIT_SECONDS:-600}"
POLL_INTERVAL_SECONDS="${POLL_INTERVAL_SECONDS:-5}"
SCRIPT_DIR="$(CDPATH= cd "$(dirname "$0")" && pwd)"
. "$SCRIPT_DIR/deploy-runtime.sh"

if ! printf '%s' "$EXPECTED_COMMIT" | grep -Eq '^[0-9a-f]{40}$'; then
  echo "EXPECTED_COMMIT must be a full lowercase Git commit SHA" >&2
  exit 1
fi
case "$IMAGE_TAG" in
  ''|*[!A-Za-z0-9_.-]*) echo "IMAGE_TAG contains unsupported characters" >&2; exit 1 ;;
esac
case "$IMAGE_WAIT_SECONDS:$POLL_INTERVAL_SECONDS" in
  *[!0-9:]*|:*|*:) echo "Image wait values must be positive integers" >&2; exit 1 ;;
esac
if [ "$IMAGE_WAIT_SECONDS" -lt 1 ] || [ "$POLL_INTERVAL_SECONDS" -lt 1 ]; then
  echo "Image wait values must be positive integers" >&2
  exit 1
fi

# Only the managed, safe release uses a fresh proof. Never reuse a caller's receipt.
unset BACKUP_PROOF
if [ "${AUTO_BACKUP_BASE:-0}" = 1 ] && [ "${DEPLOY_MODE:-safe}" = safe ]; then
  BACKUP_PROOF="$(mktemp)"
  trap 'rm -f -- "$BACKUP_PROOF"' EXIT
  echo "Checking the last snapshot in parallel with the image pull"
  nice -n 10 python3 -B "$SCRIPT_DIR/snapshot_delta.py" prepare \
    "${BACKUP_ROOT:-/root/infinite-canvas-backups}" "$EXPECTED_LIVE_COMMIT" "$BACKUP_PROOF" &
  verify_pid=$!
  trap 'kill "$verify_pid" 2>/dev/null || true; wait "$verify_pid" || true; rm -f -- "$BACKUP_PROOF"' EXIT
fi

IMAGE_CANDIDATE="${IMAGE_REPOSITORY}:${IMAGE_TAG}"
pull_image_with_deadline "$IMAGE_CANDIDATE"
image_revision="$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE_CANDIDATE")"
if [ "$image_revision" != "$EXPECTED_COMMIT" ]; then
  echo "Downloaded image revision '$image_revision' does not match '$EXPECTED_COMMIT'; container unchanged" >&2
  exit 1
fi

IMAGE_REF="$(
  docker image inspect -f '{{range .RepoDigests}}{{println .}}{{end}}' "$IMAGE_CANDIDATE" |
    awk -v prefix="${IMAGE_REPOSITORY}@sha256:" 'index($0, prefix) == 1 { print; exit }'
)"
case "$IMAGE_REF" in
  *@sha256:*) ;;
  *) echo "Unable to resolve the verified image to an immutable digest" >&2; exit 1 ;;
esac

if [ -n "${EXPECTED_IMAGE_DIGEST:-}" ] && [ "$IMAGE_REF" != "$IMAGE_REPOSITORY@$EXPECTED_IMAGE_DIGEST" ]; then
  echo "Image digest mismatch. Running container unchanged." >&2
  exit 1
fi

export IMAGE_REF EXPECTED_COMMIT
if [ -n "${BACKUP_PROOF:-}" ]; then
  trap 'rm -f -- "$BACKUP_PROOF"' EXIT
  wait "$verify_pid"
  export BACKUP_PROOF
  sh "$SCRIPT_DIR/deploy-pinned.sh"
else
  exec sh "$SCRIPT_DIR/deploy-pinned.sh"
fi
