import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest

import web_release as web


OLD_DIGEST = "sha256:" + "1" * 64
NEW_DIGEST = "sha256:" + "2" * 64
OLD, NEW = "a" * 40, "b" * 40
OLD_JS = "assets/editor-BSSk8Kb-.js"
NEW_JS = "assets/editor-6h7xClJE.js"


def hashes(files):
    return {path: hashlib.sha256(content).hexdigest() for path, content in files.items()}


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.old = {"index.html": f'<script src="/{OLD_JS}"></script>'.encode(), OLD_JS: b"old code", "logo.svg": b"same"}
        self.new = {"index.html": f'<script src="/{NEW_JS}"></script>'.encode(), NEW_JS: b"new code", "logo.svg": b"same"}
        self.site = self.root / "current" / "site"

    def test_initial_release_and_incremental_switch(self):
        web.initialize(self.root, OLD, hashes(self.old), self.old.items(), OLD_DIGEST)
        self.assertEqual(self.site.joinpath("index.html").read_bytes(), self.old["index.html"])
        inode = self.site.joinpath("logo.svg").stat().st_ino
        delta = [(p, self.new[p]) for p in ("index.html", NEW_JS)]
        web.publish(self.root, OLD, NEW, hashes(self.new), delta, lambda: None, NEW_DIGEST)
        self.assertEqual(self.site.joinpath("index.html").read_bytes(), self.new["index.html"])
        self.assertEqual(self.site.joinpath("logo.svg").stat().st_ino, inode)
        self.assertEqual(web.current(self.root).name, NEW)

    def test_old_tab_and_rollback_keep_the_other_releases_lazy_chunks(self):
        self.old["retired.json"] = b"not a lazy module"
        web.initialize(self.root, OLD, hashes(self.old), self.old.items(), OLD_DIGEST)
        self.new["art/fire.webp"] = b"flame"
        def fail():
            self.assertEqual(self.site.joinpath(OLD_JS).read_bytes(), b"old code")
            self.assertFalse(self.site.joinpath("retired.json").exists())
            raise RuntimeError("public check failed")
        with self.assertRaisesRegex(RuntimeError, "public check failed"):
            web.publish(self.root, OLD, NEW, hashes(self.new), self.new.items(), fail, NEW_DIGEST)
        self.assertEqual(web.current(self.root).name, OLD)
        self.assertEqual(self.site.joinpath("index.html").read_bytes(), self.old["index.html"])
        self.assertEqual(self.site.joinpath(NEW_JS).read_bytes(), b"new code")
        self.assertEqual(self.site.joinpath("art/fire.webp").read_bytes(), b"flame")
        self.assertEqual(json.loads((web.current(self.root) / "manifest.json").read_text()), hashes(self.old))

    def test_missing_corrupt_unsafe_and_conflicting_payloads_leave_live_untouched(self):
        web.initialize(self.root, OLD, hashes(self.old), self.old.items(), OLD_DIGEST)
        bad = [({}, {}), (self.new, {}), (self.new, dict(self.new, **{"index.html": b"broken"}))]
        for key in ("../escape", "/escape", "x/../../bad", OLD_JS, "logo.svg", "assets/../index.html"):
            extra = dict(self.new, **{key:b"different"})
            bad.append((extra, extra))
        for manifest, payload in bad:
            with self.subTest(manifest=manifest), self.assertRaises((OSError, ValueError)):
                web.publish(self.root, OLD, NEW, hashes(manifest), payload.items(), lambda: None, NEW_DIGEST)
            self.assertEqual(web.current(self.root).name, OLD)
            self.assertEqual(self.site.joinpath("logo.svg").read_bytes(), b"same")
            self.assertEqual(len(list(self.root.glob("pair-*"))), 1)
        with self.assertRaises(ValueError):
            web.publish(self.root, NEW, OLD, hashes(self.new), self.new.items(), lambda: None, NEW_DIGEST)

    def test_repeated_switches_keep_one_rollback_and_bound_history(self):
        web.initialize(self.root, OLD, hashes(self.old), self.old.items(), OLD_DIGEST)
        untouched = self.root / "unrelated"
        untouched.mkdir()
        prev = OLD
        for i in range(7):
            rev = f"{i:040x}"
            web.publish(self.root, prev, rev, hashes(self.new), self.new.items(), lambda: None, NEW_DIGEST)
            self.assertTrue((web.current(self.root).parent / prev / "site/index.html").exists())
            prev = rev
        self.assertTrue(untouched.is_dir())
        self.assertLessEqual(len(list(self.root.glob("pair-*"))), 2)

    def test_public_health_must_match_both_revisions_and_actual_html_assets(self):
        root = "/assets/index-one.js"
        responses = {
            "/health": json.dumps({"commit": OLD, "frontendCommit": NEW, "status": "ok",
                                    "checks": {"database": "ok", "disk": "ok"}}).encode(),
            "/": b'<script type="module" src="/assets/index-one.js"></script><link href="/assets/main.css">',
            root: b"good code", "/assets/main.css": b".good{}",
        }
        wanted = hashes({"index.html": responses["/"], root[1:]: responses[root],
                         "assets/main.css": responses["/assets/main.css"]})
        web.check_site(responses.__getitem__, OLD, NEW, wanted)
        for bad in ("/",root,"/assets/main.css","/health"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                web.check_site(dict(responses, **{bad:b"{}"}).__getitem__, OLD, NEW, wanted)
        with self.assertRaises(ValueError):
            web.check_site(responses.__getitem__, NEW, NEW, wanted)

    def test_bootstrap_from_docker_archives_and_keep_prior_hashed_chunk(self):
        import tarfile
        def archive(files):
            buf = io.BytesIO()
            with tarfile.open(fileobj=buf, mode="w") as tar:
                for p, data in files.items():
                    e = tarfile.TarInfo("./" + p)
                    e.size = len(data)
                    tar.addfile(e, io.BytesIO(data))
            return buf.getvalue()
        sums = "".join(f"{h}  ./{p}\n" for p, h in hashes(self.new).items()).encode()
        images = {"/app/web.sha256":archive({"web.sha256":sums}), "/app/web/.":archive(self.new)}
        web.bootstrap(self.root, NEW, images.__getitem__, archive(self.old), NEW_DIGEST)
        self.assertEqual(self.site.joinpath(OLD_JS).read_bytes(), b"old code")
        self.assertEqual(self.site.joinpath("index.html").read_bytes(), self.new["index.html"])
        self.assertEqual(web.current(self.root).name, NEW)

    def test_lock_contention_and_stale_backend_abort_before_switch(self):
        import fcntl
        web.initialize(self.root, OLD, hashes(self.old), self.old.items(), OLD_DIGEST)
        state = {"container": "one", "backend": OLD, "frontend": OLD, "root": str(self.root)}
        web.LOCK = str(self.root / "test.lock")
        with open(web.LOCK, "w") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(BlockingIOError):
                web.install(state, NEW, {}, io.BytesIO(), "", NEW_DIGEST, lambda: state)
        with self.assertRaisesRegex(ValueError, "changed"):
            web.install(state, NEW, {}, io.BytesIO(), "", NEW_DIGEST, lambda: dict(state, container="two"))
        self.assertEqual(web.current(self.root).name, OLD)

    def test_bound_image_and_entry_are_checked_before_switch(self):
        old = {**self.old, "index.html": f'<script src="/{OLD_JS}"></script>'.encode()}
        new = {**self.new, "index.html": f'<script src="/{NEW_JS}"></script>'.encode()}
        digest = "sha256:" + "a" * 64
        other = "sha256:" + "b" * 64
        web.initialize(self.root, OLD, hashes(old), old.items(), digest)
        self.assertEqual(web.image_of(web.current(self.root)), digest)
        for bad in (dict(new, **{"index.html":b'<script src="/assets/missing.js"></script>'}),
                    dict(new, **{"index.html":b'<html></html>'})):
            with self.assertRaises(ValueError):
                web.publish(self.root, OLD, NEW, hashes(bad), bad.items(), self.fail, other)
            self.assertEqual(web.current(self.root).name, OLD)
        with self.assertRaises(ValueError):
            web.publish(self.root, OLD, NEW, hashes(new), new.items(), self.fail, "latest")
        web.publish(self.root, OLD, NEW, hashes(new), new.items(), lambda: None, other)
        self.assertEqual(web.image_of(web.current(self.root)), other)
        self.assertEqual(web.image_of(web.current(self.root).parent / OLD), digest)

    def test_full_releases_only_expire_managed_unmounted_static_directories(self):
        live, previous, stale, in_use, other = [self.root / ("release-" + key)
                                               for key in ("live", "previous", "stale", "in_use", "other")]
        for folder in (live, previous, stale, in_use, other):
            folder.mkdir()
            if folder != other:
                (folder / ".canvas-release").write_text(str(previous) if folder == live else "")
        (self.root / "release-link").symlink_to(other)
        web.expire(live, {str(live), str(in_use / "current")})
        self.assertFalse(stale.exists())
        for folder in (live, previous, in_use, other, self.root / "release-link"):
            self.assertTrue(folder.is_dir())
