import hashlib
import os
from pathlib import Path
import shutil
import tempfile
import unittest

import snapshot_delta as delta


class BackupTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.base = self.root / "infinite-canvas-20270101T010101Z.snapshot"
        self.data = self.base / "data"
        self.data.mkdir(parents=True)
        self.db = self.data / "app.sqlite"
        self.db.write_bytes(b"saved")
        self.ledger = self.root / "last-deployment.txt"
        self.ledger.write_text(f"image_revision=old\nbackup={self.base}\n")
        self.sums = self.base / "SHA256SUMS"
        self.sums.write_text(hashlib.sha256(b"saved").hexdigest() + "  ./app.sqlite\n")

    def test_prepare_rechecks_identity_and_latest_record_under_lock(self):
        proof = delta.prepare(self.root, "old")
        self.assertEqual(delta.recheck(self.root, "old", proof), self.base)
        stamp = self.db.stat().st_mtime_ns
        self.db.write_bytes(b"other")
        os.utime(self.db, ns=(stamp, stamp))
        with self.assertRaises(ValueError):
            delta.recheck(self.root, "old", proof)
        with self.assertRaises(ValueError):
            delta.prepare(self.root, "old")

    def test_missing_base_has_no_reuse_and_ledger_cannot_change(self):
        proof = delta.prepare(self.root, "old")
        self.ledger.unlink()
        with self.assertRaises(ValueError):
            delta.recheck(self.root, "old", proof)
        self.assertIsNone(delta.prepare(self.root, "old"))

    def test_no_unsafe_paths_or_unlisted_data(self):
        extra = self.data / "unlisted"
        extra.write_bytes(b"unknown")
        with self.assertRaises(ValueError):
            delta.prepare(self.root, "old")
        extra.unlink()
        extra.symlink_to(self.sums)
        with self.assertRaises(ValueError):
            delta.prepare(self.root, "old")
        self.ledger.write_text(f"image_revision=old\nbackup={self.root.parent}\n")
        with self.assertRaises(ValueError):
            delta.prepare(self.root, "old")

    def test_stopped_data_is_compared_in_full_including_modes(self):
        live = self.root / "live"
        shutil.copytree(self.data, live)
        target = self.root / "new-sums"
        self.assertTrue(delta.compare(live, self.data, target))
        self.assertEqual(target.read_bytes(), self.sums.read_bytes())
        changed = live / "app.sqlite"
        stamp = self.db.stat().st_mtime_ns
        changed.write_bytes(b"other")
        os.utime(changed, ns=(stamp, stamp))
        self.assertFalse(delta.compare(live, self.data, target))
        shutil.copy2(self.db, changed)
        changed.chmod(0o600)
        if self.db.stat().st_mode & 0o077:
            self.assertFalse(delta.compare(live, self.data, target))
        changed.unlink()
        self.assertFalse(delta.compare(live, self.data, target))
