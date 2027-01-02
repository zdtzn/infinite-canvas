# Production Deployment Notes

This deployment profile targets one Bun process, one SQLite database, and roughly ten invited users. It intentionally does not add Redis, a message broker, or Kubernetes.

## Before the Domain Is Ready

Use direct IP access only for temporary testing:

```bash
APP_BIND_ADDRESS=0.0.0.0 \
PUBLIC_BASE_URL= \
TRUST_PROXY=0 \
FORCE_SECURE_COOKIES=0 \
docker compose up -d app
```

The default bind address is `127.0.0.1`, which prevents accidental public exposure of port 3000. Direct-IP testing also requires a temporary cloud firewall rule for port 3000 and should be removed afterward. Set a stable `APP_ENCRYPTION_KEY` before storing any real provider key, even during direct-IP testing. Once the domain is ready, keep the loopback bind and use the production Compose override; it requires the public URL, encryption key, and domain and forces trusted-proxy and secure-cookie handling.

## Initialize the Administrator Before Exposure

Start only the `app` service and call `POST /api/auth/setup` from the server loopback interface with no `Origin` header. Do not expose Caddy until this one-time setup has succeeded. The exact command is documented in `docs/SECURE_PUBLIC_DEPLOYMENT.md`.

Keep `ALLOW_NEW_USERS=1` only while invited members create their accounts. Then set `ALLOW_NEW_USERS=0` and recreate the app container. Existing members can still log in. `MAX_REGISTERED_USERS` is a second guardrail and includes the administrator.

## Pin the Production Image

Do not let Watchtower deploy a moving `latest` tag. Resolve the tested GHCR digest and set:

```bash
export IMAGE_REF='ghcr.io/zdtzn/infinite-canvas@sha256:REPLACE_WITH_TESTED_DIGEST'
docker compose -f docker-compose.yml -f docker-compose.production.yml pull
docker compose --profile https -f docker-compose.yml -f docker-compose.production.yml up -d
```

The image workflow runs type checking, all tests, and the production build before publishing any image. Branch pushes build only `linux/amd64` for the production server, while version tags build both `amd64` and `arm64`. A manual workflow run can also enable the `multiarch` input. Image compilation runs in parallel with verification, but tags are published only after verification succeeds.

## Repeat Deployments Before Launch

### Deployment deadlines and concurrency

The shell helpers require GNU `timeout` and Linux `flock`. Keep `deploy-runtime.sh` beside `deploy-commit.sh`, `deploy-latest.sh` and `deploy-pinned.sh` when copying scripts manually; the Windows remote helper uploads its dependencies automatically into a unique release directory.

Image pulls share an elapsed-time budget (`IMAGE_WAIT_SECONDS`, default 600 seconds), including retries and pauses, with up to five additional seconds for forced process termination. Pull progress remains visible and failure before switching leaves the old container running. Readiness requests use bounded curl calls within `HEALTH_TIMEOUT_SECONDS`; rollback has its own readiness budget. These are stage limits, not a deadline for the entire release or full-volume backup.

`deploy-pinned.sh` holds `/var/lock/infinite-canvas-deploy.lock` through preflight, switching and rollback. A competing deployment exits with code 75; do not delete the lock file to bypass it. The remote helper passes `EXPECTED_LIVE_COMMIT` for both safe and fast modes, checked under the lock and again before stopping the old container. A changed revision requires a fresh deployment decision. An already healthy exact target image exits without a backup or restart unless `FORCE_RECREATE=1`.

After the remote command succeeds, public health is checked up to three times (10 seconds per request, two-second pauses), verifying status, database and exact commit. Failure is reported as a completed remote command with public verification still unconfirmed; it does not restart or redeploy. Inspect current health before retrying a release after an SSH interruption. Deployment safeguard tests run in both quality and image verification workflows; the real lock-contention test runs on Linux.

### Managed production releases

Run the PowerShell 7 entry point in a clean checkout of the intended commit on `main`. It needs Python 3.9+, Git and OpenSSH on the workstation, plus Python 3.9+, GNU coreutils and rsync on the Linux host. Use the provisioned SSH identity and known host key.

```powershell
pwsh -NoProfile -File ops/publish-and-deploy.ps1 -HostName 118.190.159.129 -HealthUrl https://mingche.click/health
```

Add `-PlanOnly` to inspect the live revisions without pushing or deploying. For this repository and public endpoint, the script pushes the exact commit, waits up to 15 minutes for its successful Docker workflow on main and verifies the immutable GHCR index and linux/amd64 image. The public Actions list can confirm that same push when the unauthenticated API quota is exhausted. A changed local checkout, changed remote main or unconfirmed CI result stops publishing.

- **First install or mixed changes** use a safe container replacement. The host verifies the previous full snapshot during the image pull and rechecks the snapshot identity under the deployment lock. It checks free space and active jobs, stages files online and captures SQLite after stopping the service. With a verified base, a byte comparison of both complete file trees also produces the SHA-256 restore list. Differences trigger a fresh checksum copy and repeat verification. SQLite must pass `quick_check` before the snapshot is published. Previous snapshots and the 4096 MiB reserve remain in place.
- **Compatible page updates** compare both live revisions against the target, including deletions. Only selected UI, static asset and documentation paths qualify. The backend layers must be identical and existing static paths must keep their content, except for the HTML entry. Ambiguous changes use the safe path. Bad checksums stop the release. Only changed files and a complete manifest travel over SSH. The app keeps serving from its read-only mount while the host stages and verifies a new directory. This path never stops a container, accesses the database volume or creates a deployment snapshot. Keep scheduled backups running independently.
- **Verification and rollback** use the same deployment lock. The host atomically replaces `current` under `/var/lib/infinite-canvas-web/release-*` and keeps the previous page's lazy chunks available. It verifies both local and HTTPS health, the HTML and its actual script, style and icon references. A failed check restores the previous pointer or container. Keep the version directory private and separate from `/data`. Only managed, unmounted older directories can expire.

For a website-only update, `/health.commit` still identifies the server and `/health.frontendCommit` identifies the webpage. The active release's `image.digest` and `manifest.json` sit beside `site/` in `/run/canvas-web/current/`. The backup ledger always describes the last **container** deployment. To reverse a released page change after acceptance, revert it in Git and publish the new main revision through the same checks. Never restore user data to roll back a page.

### Other installations

For deployments without the managed website mount, the legacy helpers below replace the entire container. Run them only after the matching GitHub Actions checks and image workflow have succeeded. The helper resolves the verified `latest` tag to its immutable digest before changing the running container.

```bash
sh ops/deploy-latest.sh
```

Before the domain is ready, the helper preserves the current container bind address and warns when port `3000` remains publicly bound. Once HTTPS is enabled, make the production checks mandatory on every deployment:

```bash
REQUIRE_HTTPS=1 sh ops/deploy-latest.sh
```

That preflight rejects a missing or non-HTTPS `PUBLIC_BASE_URL`, disabled proxy trust, insecure cookies, and a missing or placeholder `APP_ENCRYPTION_KEY` before the running container is stopped. The recreated container also uses `no-new-privileges`, drops Linux capabilities, limits process count, and rotates JSON logs. Optional `MEMORY_LIMIT` and `MEMORY_SWAP_LIMIT` values can be supplied to `deploy-pinned.sh` after observing normal production memory usage.

From a Windows development machine with the dedicated deployment key installed, use the remote helper. It verifies that the checked-out deployment scripts belong to the requested commit, normalizes them to UTF-8 LF, uploads them directly over SCP, waits for GHCR's full commit tag, deploys its immutable digest, and verifies the public health endpoint. The server no longer downloads scripts from GitHub Raw or waits for a moving `latest` tag:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops/deploy-remote.ps1 `
  -HostName 118.190.159.129 `
  -Commit (git rev-parse HEAD) `
  -Mode auto `
  -HealthUrl https://your-domain.example/health
```

An HTTPS health URL automatically enables the production HTTPS preflight before the old container is stopped. The default `-Mode auto` compares the live container revision with the target commit (not merely the last commit). Only CSS, static image/font assets and documentation automatically select `fast`; code, configuration, unknown revisions, empty diffs and non-ancestor revisions select `safe`. A failure to read the server revision stops deployment. Use `-PlanOnly` to inspect the decision without uploading scripts or restarting the service. Explicit `-Mode fast` remains available for reviewed UI-only TSX changes; use `safe` whenever persisted data, server behavior, authentication, permissions, providers, or storage can change. CI, immutable image verification, active-job protection and failure rollback remain unchanged.

The deployment script stops the app briefly, creates and verifies a full-volume backup, starts the new image by digest, checks `/health` and the source revision, and restores the previous container automatically on failure. For a specific release, bypass tag resolution and provide both immutable values explicitly:

```bash
IMAGE_REF='ghcr.io/zdtzn/infinite-canvas@sha256:REPLACE_WITH_TESTED_DIGEST' \
EXPECTED_COMMIT='REPLACE_WITH_FULL_GIT_SHA' \
sh ops/deploy-pinned.sh
```

Keep `/root/infinite-canvas.env` mode `600` when production environment variables are added. The script uses that file automatically when it exists.
When only deployment settings or environment variables changed, set `FORCE_RECREATE=1` so the same pinned image is recreated safely.

For legacy pre-launch UI work, this command also replaces the container.

```bash
sh ops/deploy-fast.sh
```

Fast mode skips the full-volume archive and accepts the new container after `/health` reports the expected source revision. It still deploys an immutable digest and restores the previous container when startup fails. Use it only for frontend UI, copy, styles, and other changes that cannot alter persisted data. Continue using `deploy-latest.sh` for server code, authentication, permissions, provider configuration, storage, SQLite, migrations, environment changes, and every production release.

All deployment modes now refuse to stop the container while generation jobs are queued or running. Wait for those jobs to finish before deploying. `ALLOW_ACTIVE_JOBS=1` is an emergency override and may cause a paid synchronous upstream request to finish without its result being recoverable, so it should not be used during normal updates.

## Asset and Reference Limits

Image references and an optional mask share a default 64 MiB request budget (`MAX_IMAGE_REFERENCE_TOTAL_BYTES`). The server materializes references sequentially to avoid multiplying temporary Base64 buffers on the small production host.

Unreferenced server assets are reclaimed after a 24-hour grace period. References are recomputed from canvas projects, the asset library, image/video history, and avatars immediately before deletion. The collector starts after boot and then runs daily; tune it with `ASSET_GC_ENABLED`, `ASSET_GC_GRACE_MS`, and `ASSET_GC_INTERVAL_HOURS`. Its most recent result is exposed in the administrator metrics response.

## Dependency Audit Note

The build-time PostCSS and Babel advisories and all Canvas Agent advisories are patched in the lockfiles. `bun audit` still reports React Router advisory `GHSA-qwww-vcr4-c8h2`; that advisory applies to React Server Components actions. This application is a client-only Vite SPA and exposes no React Router RSC or Server Action endpoint, so the vulnerable path is not reachable. Keep this exception under review and move to the compatible Router 8 stack when `react-router-dom` and the supported runtime can be upgraded together.

## Required Secrets

Keep these in a root-readable environment file outside the repository:

```dotenv
PUBLIC_BASE_URL=https://your-domain.example
APP_ENCRYPTION_KEY=replace-with-at-least-32-random-bytes
TRUST_PROXY=1
FORCE_SECURE_COOKIES=1
```

Back up `APP_ENCRYPTION_KEY` separately. Database and channel backups are unusable without the key.

## Backups

The built-in scheduled backup contains SQLite only. It is useful for quick database recovery, but it does not contain assets, job files, or reference files.

Create a full, consistent volume backup during a short maintenance stop:

```bash
BACKUP_ROOT=/root/infinite-canvas-backups \
DATA_VOLUME_NAME=infinite-canvas-data \
sh ops/backup-volume.sh
```

Keep at least one copy on another machine or object-storage provider. Store the production environment file and `APP_ENCRYPTION_KEY` separately in an encrypted secret backup; do not place them beside the data archive. Test a restore monthly with the exact tested image tag or digest:

```bash
ARCHIVE=/root/infinite-canvas-backups/infinite-canvas-YYYYMMDDTHHMMSSZ.tar.gz \
CONFIRM_RESTORE=infinite-canvas-data \
DATA_VOLUME_NAME=infinite-canvas-data \
IMAGE_REF="$IMAGE_REF" \
sh ops/restore-volume.sh
```

The restore script validates the checksum and archive before stopping the app. It then creates a `pre-restore-*.tar.gz` safety archive before replacing the volume. If restore fails, the app deliberately remains stopped; diagnose the failure or restore that safety archive before starting the container.

Backups created before checksum sidecars were introduced are rejected by default. Only for a trusted legacy archive, set `ALLOW_UNVERIFIED_RESTORE=1` explicitly; create a new verified backup immediately after recovery.

## Operations Checklist

- Keep public registration limited to invited users.
- Confirm `ALLOW_NEW_USERS=0` after onboarding.
- Initialize the administrator over loopback before opening `80/443`.
- Monitor `/health`; HTTP 503 means SQLite is unavailable, disk is below the configured floor, or shutdown is in progress.
- Alert at 20% disk free and keep `MIN_FREE_DISK_BYTES` at 512 MB or higher.
- Keep Docker log rotation enabled.
- Keep Watchtower disabled for the application container and deploy only a tested tag or digest.
- Review failed/refunded generation usage and channel latency weekly.
- Run one restore drill before opening the site publicly.
