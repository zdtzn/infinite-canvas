"""Preflight a previous snapshot online, then verify every stopped byte against the new one."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import time


def inventory(root):
    # Do not follow links or read device nodes from either tree.
    items = {}
    def visit(path):
        s = path.lstat()
        if not (stat.S_ISREG(s.st_mode) or stat.S_ISDIR(s.st_mode)):
            raise ValueError("Unexpected non-regular snapshot entry")
        items[path.relative_to(root)] = s
        if stat.S_ISDIR(s.st_mode):
            for child in path.iterdir():
                visit(child)
    visit(root)
    return items


def identity(s):
    return (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid, s.st_size, s.st_mtime_ns, s.st_ctime_ns)


def fingerprint(items):
    digest = hashlib.sha256()
    for path, s in sorted(items.items()):
        digest.update(os.fsencode(path) + b"\0" + str(identity(s)).encode() + b"\0")
    return digest.hexdigest()


def checksum(path, name, other=None):
    # Match GNU sha256sum's text format without ever using input from the manifest as a path.
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while True:
            block = source.read(1024 * 1024)
            if other is not None and block != other.read(1024 * 1024):
                return None
            if not block:
                break
            digest.update(block)
    raw = os.fsencode(name)
    escaped = raw.replace(b"\\", b"\\\\").replace(b"\n", b"\\n").replace(b"\r", b"\\r")
    return (b"\\" if raw != escaped else b"") + digest.hexdigest().encode() + b"  ./" + escaped + b"\n"


def latest(root, revision):
    ledger = root / "last-deployment.txt"
    if ledger.is_symlink():
        raise ValueError("Unsafe backup record")
    if not ledger.exists():
        return None
    fields = dict(line.split("=", 1) for line in ledger.read_text().splitlines())
    if fields["backup"] == "not-created-fast-deploy":
        return None
    base = Path(fields["backup"])
    if (fields["image_revision"] != revision or base.parent != root
            or not re.fullmatch(r"infinite-canvas-\d{8}T\d{6}Z\.snapshot", base.name)
            or base.is_symlink() or not base.is_dir()):
        raise ValueError("Backup record does not match the running server")
    return base


def describe(base, cutoff):
    data, sums = base / "data", base / "SHA256SUMS"
    if not stat.S_ISREG(sums.lstat().st_mode) or not stat.S_ISDIR(data.lstat().st_mode):
        raise ValueError("Invalid backup format")
    items = inventory(data)
    db = items.get(Path("app.sqlite"))
    if db is None or not stat.S_ISREG(db.st_mode) or not db.st_size:
        raise ValueError("Missing backup database")
    # Some filesystems can give two writes the very same ctime tick. Re-read recent
    # files at the lock boundary and always bind the checksum list itself by content.
    recent = hashlib.sha256()
    for name, s in sorted(items.items()):
        if s.st_ctime_ns >= cutoff and stat.S_ISREG(s.st_mode):
            recent.update(checksum(data / name, name))
    return {"base": str(base), "inventory": fingerprint(items), "manifest": list(identity(sums.stat())),
            "list": hashlib.sha256(sums.read_bytes()).hexdigest(),
            "cutoff": cutoff, "recent": recent.hexdigest()}, items


def recheck(root, revision, proof):
    base = latest(root, revision)
    if bool(base) != bool(proof) or (base and describe(base, proof["cutoff"])[0] != proof):
        raise ValueError("Backup changed during preflight")
    return base


def prepare(root, revision):
    base = latest(root, revision)
    if not base:
        return None
    proof, items = describe(base, time.time_ns() - 2_000_000_000)
    lines = (base / "SHA256SUMS").read_bytes().splitlines(keepends=True)
    computed = [checksum(base / "data" / name, name) for name, s in items.items() if stat.S_ISREG(s.st_mode)]
    if sorted(computed) != sorted(lines):
        raise ValueError("Backup base checksum mismatch")
    recheck(root, revision, proof)
    return proof


def compare(live, candidate, sums):
    # Quick rsync only proposes files. Match both trees byte for byte, hashing the same
    # bytes for restore. A collision in size/mtime will trigger checksum-based recopy.
    source, destination = inventory(live), inventory(candidate)
    if source.keys() != destination.keys():
        return False
    rows = []
    for name, s in source.items():
        d = destination[name]
        if (s.st_mode, s.st_uid, s.st_gid, s.st_mtime_ns) != (d.st_mode, d.st_uid, d.st_gid, d.st_mtime_ns):
            return False
        if stat.S_ISREG(s.st_mode):
            if s.st_size != d.st_size or (s.st_dev, s.st_ino) == (d.st_dev, d.st_ino):
                return False
            with (candidate / name).open("rb") as backup:
                row = checksum(live / name, name, backup)
            if not row:
                return False
            rows.append(row)
    if fingerprint(source) != fingerprint(inventory(live)) or fingerprint(destination) != fingerprint(inventory(candidate)):
        raise ValueError("Snapshot contents changed during stopped verification")
    sums.write_bytes(b"".join(rows))
    return True


if __name__ == "__main__":
    action, *args = sys.argv[1:]
    if action == "compare":
        sys.exit(0 if compare(*map(Path, args)) else 10)
    root, revision, receipt = Path(args[0]).resolve(), args[1], Path(args[2])
    if action == "prepare":
        receipt.write_text(json.dumps(prepare(root, revision)))
    elif action == "recheck":
        print(recheck(root, revision, json.loads(receipt.read_text())) or "")
    else:
        raise ValueError("Unsupported backup action")
