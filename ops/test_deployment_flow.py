"""End-to-end host scripts against a disposable volume and a fake Docker CLI."""
import hashlib
import io
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import unittest

import deploy_release as ship
import web_release as web

OLD = "a" * 40
NEW = "b" * 40
DIGEST = "sha256:" + "c" * 64
IMAGE = "ghcr.io/zdtzn/infinite-canvas@" + DIGEST
SCRIPT = Path(__file__).with_name("deploy-commit.sh")
FILES = {"index.html": b'<script src="/assets/index-12345678.js"></script>',
         "assets/index-12345678.js": b"hello from release"}


DOCKER = r"""#!/bin/sh
set -eu
echo "$*" >> "$BASE/calls"
if [ -n "${ARCHIVE:-}" ]; then
  case "$1 $2" in
    'inspect '*|'volume inspect') exit 1 ;;
    'run --rm') case "$*" in
      *'alpine cp -a /backup/. /target/') cp -a "$ARCHIVE/data/." "$BASE/recovered/" ;;
    esac ;;
  esac
  exit 0
fi
case "$1 $2" in
  'image inspect')
    case "$4" in
      *RepoDigests*) echo "$REF";;
      *RootFS*) echo '["previous"]';;
      *'.Id'*) echo "sha256:0000000000000000000000000000000000000000000000000000000000000000";;
      *) echo "$EXPECTED_COMMIT";;
    esac ;;
  'inspect -f')
    case "$3" in
      *'.Id}} '*)
        if [ -f "$BASE/mount" ]; then
          echo "new healthy new-image $EXPECTED_COMMIT $(cat "$BASE/mount"):false"
        else
          echo "old healthy old-image $EXPECTED_LIVE_COMMIT "
        fi ;;
      *Config.Image*) echo "previous";;
      *State.Running*) echo true;;
      *State.Health*) echo healthy;;
      *Mounts*) echo "volume:$VOLUME_NAME";;
      *'.Image}}'*) echo unknown;;
      *) echo "$EXPECTED_LIVE_COMMIT";;
    esac ;;
  'volume inspect') echo "$BASE/live";;
  'exec '*)
    if [ -e "$BASE/job" ] && [ -e "$BASE/checked" ]; then echo 1; else touch "$BASE/checked"; echo 0; fi ;;
  'create '*) echo fake;;
  'stop '*)
    if [ -f "$BASE/mutate" ]; then
      cd "$BASE/live"
      printf after! > asset
      touch -r "$BASE/original" asset
      chmod 600 perm
      rm -f deleted
      echo late > final
      echo finaldb > app.sqlite
    fi ;;
  'cp '*) case "$2" in
     *sha256) tar cf - -C "$BASE" web.sha256 ;;
     *) tar cf - -C "$BASE/site" . ;;
     esac ;;
  'run -d')
    for arg in "$@"; do case "$arg" in
      type=bind,src=*,dst=/run/canvas-web,readonly)
        part="${arg#type=bind,src=}"
        echo "${part%%,*}" > "$BASE/mount";;
    esac; done ;;
  'rm -f') rm -f "$BASE/mount";;
esac
exit 0
"""


@unittest.skipUnless(sys.platform == "linux" and shutil.which("flock"), "Linux deployment tools")
class HostTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = base = Path(tmp.name)
        (base / "live").mkdir()
        (base / "live/app.sqlite").write_bytes(b"fixture")
        (base / "docker").write_text(DOCKER)
        (base / "docker").chmod(0o755)
        (base / "site/assets").mkdir(parents=True)
        rows = []
        for key, content in FILES.items():
            (base / "site" / key).write_bytes(content)
            rows.append(hashlib.sha256(content).hexdigest() + "  ./" + key + "\n")
        (base / "web.sha256").write_text("".join(rows))
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                new = (base / "mount").is_file()
                if self.path == "/health":
                    rev = NEW if new else OLD
                    site = web.current(Path((base / "mount").read_text().strip())).name if new else rev
                    data = json.dumps({"status":"ok", "commit":rev, "frontendCommit":site,
                                       "checks":{"database":"ok", "disk":"ok"}}).encode()
                else:
                    directory = Path((base / "mount").read_text().strip())
                    data = (directory / "current" / "site" / (self.path[1:] or "index.html")).read_bytes()
                    if (base / "corrupt").exists() or (b"new code" == data and (base / "stale").exists()):
                        data = b"stale asset"
                self.send_response(200)
                self.end_headers()
                self.wfile.write(data)
        http = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=http.serve_forever, daemon=True).start()
        self.addCleanup(http.server_close)
        self.addCleanup(http.shutdown)
        self.env = dict(os.environ, BASE=str(base), PATH=f"{base}:/usr/bin:/bin", REF=IMAGE,
                        IMAGE_TAG=NEW, EXPECTED_COMMIT=NEW, EXPECTED_LIVE_COMMIT=OLD, EXPECTED_WEB_COMMIT=OLD,
                        EXPECTED_IMAGE_DIGEST=DIGEST, DEPLOY_MODE="safe", ENABLE_WEB_RELEASES="1",
                        WEB_STORAGE_ROOT=str(base / "web"), VOLUME_NAME="test", BACKUP_ROOT=str(base / "backups"),
                        DEPLOY_LOCK_FILE=str(base / "lock"), BIND_ADDRESS="127.0.0.1",
                        ENV_FILE=str(base / "missing"), HOST_PORT=str(http.server_port),
                        PUBLIC_ORIGIN=f"http://127.0.0.1:{http.server_port}", HEALTH_TIMEOUT_SECONDS="2",
                        AUTO_BACKUP_BASE="1", BACKUP_MIN_FREE_MB="512")

    def deploy(self):
        return subprocess.run(["sh", str(SCRIPT)], env=self.env, capture_output=True, text=True, timeout=25)

    def test_verified_read_only_mount_and_recovery(self):
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        calls = (self.root / "calls").read_text()
        self.assertIn("dst=/run/canvas-web,readonly", calls)
        self.assertIn("WEB_RELEASE_ROOT=/run/canvas-web", calls)
        mount = Path((self.root / "mount").read_text().strip())
        self.assertEqual(web.current(mount).name, NEW)
        self.assertIn("Verified full-volume backup", result.stdout)

    def test_wrong_public_entry_restores_previous_container(self):
        (self.root / "corrupt").touch()
        result = self.deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Previous container restored", result.stderr)
        self.assertFalse((self.root / "mount").exists())

    def previous(self, unusual=()):
        root = self.root / "backups"
        base = root / "infinite-canvas-20270101T010101Z.snapshot"
        live = self.root / "live"
        for name in ("asset", "shared", "perm", "deleted", *unusual):
            (live / name).write_bytes(b"before")
        (live / "perm").chmod(0o644)
        shutil.copy2(live / "asset", self.root / "original")
        shutil.copytree(live, base / "data")
        with (base / "SHA256SUMS").open("wb") as manifest:
            subprocess.run(["sh", "-c", "find . -type f -exec sha256sum -- {} +"], cwd=base / "data",
                           stdout=manifest, check=True)
        (root / "last-deployment.txt").write_text(f"image_revision={OLD}\nbackup={base}\n")
        return base / "data"

    def test_same_size_final_write_and_permission_changes_preserve_original(self):
        base = self.previous()
        (self.root / "mutate").touch()
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("Repeating with checksum", result.stdout)
        data = sorted(base.parent.parent.glob("*.snapshot"))[-1] / "data"
        self.assertEqual((data / "asset").read_bytes(), b"after!")
        self.assertEqual((data / "app.sqlite").read_bytes(), b"finaldb\n")
        self.assertEqual((data / "final").read_bytes(), b"late\n")
        self.assertFalse((data / "deleted").exists())
        self.assertEqual((base / "asset").read_bytes(), b"before")
        self.assertEqual((base / "perm").stat().st_mode & 0o777, 0o644)
        self.assertEqual((data / "perm").stat().st_mode & 0o777, 0o600)
        self.assertTrue((data / "shared").samefile(base / "shared"))
        self.assertFalse((data / "shared").samefile(self.root / "live/shared"))
        for tree in (base, data):
            subprocess.run(["sha256sum", "-c", "--strict", "--quiet", "../SHA256SUMS"], cwd=tree, check=True)

    def test_matching_snapshot_is_reused_only_after_validation(self):
        base = self.previous()
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("Repeating with checksum", result.stdout)
        self.assertIn("Verified previous snapshot", result.stdout)
        data = sorted(base.parent.parent.glob("*.snapshot"))[-1] / "data"
        self.assertTrue((data / "asset").samefile(base / "asset"))
        subprocess.run(["sha256sum", "-c", "--strict", "--quiet", "../SHA256SUMS"], cwd=data, check=True)

    def test_corrupt_snapshot_aborts_before_stopping(self):
        base = self.previous()
        (base / "asset").write_bytes(b"broken")
        result = self.deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("checksum mismatch", result.stderr)
        self.assertNotIn("stop ", (self.root / "calls").read_text())
        self.assertFalse((self.root / "mount").exists())

    def test_binary_hot_update_and_failed_verification_leave_database_and_server_running(self):
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        live = self.root / "live/app.sqlite"
        before = live.stat()
        mount = Path((self.root / "mount").read_text().strip())
        calls = (self.root / "calls").read_text()
        def remote(action, data=b""):
            command, body = ship.remote_program(Path(web.__file__).read_bytes(), action, data)
            return subprocess.run(["sh", "-c", command], env=self.env, input=body,
                                  capture_output=True, timeout=20)
        state, _ = json.loads(remote("probe").stdout)
        target, image = "d" * 40, "sha256:" + "e" * 64
        self.assertEqual(state["webImage"], DIGEST)
        files = {"index.html": b'<script src="/assets/entry-yyyyzzzz.js"></script>',
                 "assets/entry-yyyyzzzz.js": b"new code"}
        manifest = {k:hashlib.sha256(v).hexdigest() for k,v in files.items()}
        info = json.dumps([state, target, manifest, self.env["PUBLIC_ORIGIN"], image]).encode()
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as out:
            for key, data in files.items():
                item = tarfile.TarInfo(key)
                item.size = len(data)
                out.addfile(item, io.BytesIO(data))
        body = info + b"\n" + buf.getvalue()
        (self.root / "stale").touch()
        failed = remote("publish", body)
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn(b"Previous website verified", failed.stderr)
        self.assertEqual(web.current(mount).name, NEW)
        (self.root / "stale").unlink()
        success = remote("publish", body)
        self.assertEqual(success.returncode, 0, success.stderr)
        active, _ = json.loads(remote("probe").stdout)
        self.assertEqual(active, dict(state, frontend=target, webImage=image))
        self.assertEqual((mount / "current/site/assets/index-12345678.js").read_bytes(), b"hello from release")
        self.assertNotEqual(remote("publish", body).returncode, 0)
        self.assertEqual(web.current(mount).name, target)
        self.assertEqual(before, live.stat())
        self.assertEqual(len(list((self.root / "backups").glob("*.snapshot"))), 1)
        after = (self.root / "calls").read_text()[len(calls):].splitlines()
        self.assertTrue(all(s.startswith(("inspect ", "image inspect ")) for s in after), after)

    def test_work_started_during_online_copy_blocks_stop(self):
        self.previous()
        (self.root / "job").touch()
        result = self.deploy()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("queued or running", result.stderr)
        self.assertNotIn("stop ", (self.root / "calls").read_text())
        self.assertEqual(len(list((self.root / "backups").iterdir())), 2)
        self.assertFalse((self.root / "mount").exists())

    def test_restore_escaped_paths_even_on_hosts_that_cannot_parse_them(self):
        unusual = ["has\nnewline", "has\\slash"]
        base = self.previous(unusual)
        result = self.deploy()
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        archive = sorted(base.parent.parent.glob("*.snapshot"))[-1]
        restore = SCRIPT.with_name("restore-volume.sh")
        # Model readers that reject escaped lines even in their own output.
        sha = self.root / "sha256sum"
        sha.write_text('#!/bin/sh\nif [ "$1" = -c ]; then exit 1; fi\nexec /usr/bin/sha256sum "$@"\n')
        sha.chmod(0o755)
        recovery = self.root / "recovered"
        recovery.mkdir()
        def recover():
            return subprocess.run(["sh", str(restore)], env=dict(self.env, ARCHIVE=str(archive),
                                  CONFIRM_RESTORE="test", IMAGE_REF=IMAGE), capture_output=True, timeout=8)
        ok = recover()
        self.assertEqual(ok.returncode, 0, ok.stderr)
        for name in unusual:
            self.assertEqual((recovery / name).read_bytes(), (base / name).read_bytes())
            self.assertFalse((recovery / name).samefile(base / name))
        before = (self.root / "calls").read_text()
        changed = archive / "data" / unusual[0]
        changed.unlink()
        changed.write_bytes(b"differ")
        self.assertNotEqual(recover().returncode, 0)
        self.assertEqual(before, (self.root / "calls").read_text())
        self.assertEqual((base / unusual[0]).read_bytes(), b"before")
