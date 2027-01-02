"""Host-side static releases. The service mounts only this release root, read-only."""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.request import Request, urlopen

SHA = re.compile(r"[0-9a-f]{40}")
VIEW = re.compile(r"pair-[a-z0-9_]+/[0-9a-f]{40}")


def current(root):
    pointer = os.readlink(root / "current")
    if not VIEW.fullmatch(pointer):
        raise ValueError("Invalid active web release")
    return root / pointer


def point(root, target):
    link = root / ".next"
    link.unlink(missing_ok=True)
    link.symlink_to(target.relative_to(root))
    os.replace(link, root / "current")


def pair(root):
    directory = Path(tempfile.mkdtemp(prefix="pair-", dir=root))
    directory.chmod(0o755)
    (directory / ".canvas-pair").touch()
    return directory


def validated(files):
    if not isinstance(files, dict) or not files.get("index.html"):
        raise ValueError("Missing web entry")
    for path, digest in files.items():
        if (not path or path.startswith("/") or "\\" in path or ".." in path.split("/")
                or Path(path).as_posix() != path or re.search(r"[\x00-\x1f\x7f]", path)
                or not re.fullmatch(r"[0-9a-f]{64}", digest)):
            raise ValueError("Invalid web manifest")
    return files


def materialize(target, files, updates, previous=None):
    site = target / "site"
    site.mkdir(parents=True)
    remaining = set(validated(files))
    for name, data in updates:
        if name not in remaining:
            raise ValueError("Unexpected or duplicate web file")
        remaining.remove(name)
        path = site / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    for name in remaining:
        if previous is None:
            raise ValueError("Missing web file")
        dest = site / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        os.link(previous / "site" / name, dest, follow_symlinks=False)
    for name, expected in files.items():
        path = site / name
        if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError("Web file checksum mismatch")
    (target / "manifest.json").write_text(json.dumps(files, sort_keys=True))


def references(html, files):
    paths = set(re.findall(r'(?:src|href)="(/[^"]+)"', html.decode()))
    if (not any(r.endswith(".js") and r.startswith("/assets/") for r in paths)
            or any(p != "/config.js" and p[1:] not in files for p in paths)):
        raise ValueError("Missing website entry dependency")
    return paths


def image_of(target):
    digest = (target / "image.digest").read_text().strip()
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise ValueError("Expected a pinned website source")
    return digest


def seal(target, files, digest):
    references((target / "site/index.html").read_bytes(), files)
    (target / "image.digest").write_text(digest + "\n")
    image_of(target)


def initialize(root, revision, files, updates, digest):
    if not SHA.fullmatch(revision) or (root / "current").is_symlink():
        raise ValueError("Invalid initial revision")
    first = pair(root) / revision
    materialize(first, files, updates)
    seal(first, files, digest)
    point(root, first)


CHUNK = re.compile(r"assets/[^/]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|svg|webp|png)")


def retain(source, target, paths, rollback=False):
    for name in paths:
        if not CHUNK.fullmatch(name) and not (rollback and name.endswith((".webp", ".png", ".jpg", ".jpeg", ".avif", ".woff", ".woff2"))):
            continue
        dest = target / "site" / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        os.link(source / "site" / name, dest, follow_symlinks=False)


def compatible(old, new):
    # An open page must never receive different code or images at the same URL.
    return all(name == "index.html" or new[name] == old[name] for name in old.keys() & new.keys())


def publish(root, expected, revision, files, updates, verify, digest):
    live = current(root)
    if live.name != expected or revision == expected or not SHA.fullmatch(revision):
        raise ValueError("Stale or invalid web revision")
    directory = pair(root)
    target, rollback = directory / revision, directory / expected
    try:
        materialize(target, files, updates, live)
        seal(target, files, digest)
        old_files = validated(json.loads((live / "manifest.json").read_text()))
        if not compatible(old_files, files):
            raise ValueError("Conflicting static paths require a full release")
        materialize(rollback, old_files, (), live)
        seal(rollback, old_files, image_of(live))
        retain(rollback, target, old_files.keys() - files.keys(), rollback=True)
        retain(target, rollback, files.keys() - old_files.keys(), rollback=True)
        try:
            point(root, target)
            verify()
        except BaseException:
            point(root, rollback)
            raise
    finally:
        if current(root).parent != directory:
            shutil.rmtree(directory)
        else:
            # Keep the prior pair for in-flight requests. Never touch other paths.
            for entry in root.glob("pair-*"):
                if (entry not in (live.parent, directory) and not entry.is_symlink()
                        and (entry / ".canvas-pair").is_file()):
                    shutil.rmtree(entry, ignore_errors=True)


def unpack(stream):
    # Read regular files only. Never invoke tar extraction on untrusted paths.
    with tarfile.open(fileobj=stream, mode="r|*") as archive:
        for item in archive:
            if item.isdir():
                continue
            if not item.isfile():
                raise ValueError("Unsupported web archive entry")
            name = item.name.removeprefix("./")
            yield name, archive.extractfile(item).read()


def parse_manifest(data):
    files = {}
    for row in data.decode().splitlines():
        digest, sep, name = row.partition("  ./")
        if not sep or name in files:
            raise ValueError("Malformed or duplicate manifest row")
        files[name] = digest
    return validated(files)


def check_site(fetch, backend, frontend, files):
    state = json.loads(fetch("/health"))
    if (state.get("status") != "ok" or state.get("commit") != backend
            or state.get("frontendCommit") != frontend
            or not all(state.get("checks", {}).get(k) == "ok" for k in ("database", "disk"))):
        raise ValueError("Wrong or unhealthy server/website revision")
    html = fetch("/")
    if hashlib.sha256(html).hexdigest() != files["index.html"]:
        raise ValueError("Unexpected live HTML")
    for path in sorted(references(html, files)):
        data = fetch(path)
        if path == "/config.js":
            if b'"PUBLIC_MODE":true' not in data:
                raise ValueError("Missing runtime config")
        elif hashlib.sha256(data).hexdigest() != files.get(path[1:]):
            raise ValueError("Unexpected live asset: " + path)


LOCAL = "http://127.0.0.1:" + os.environ.get("HOST_PORT", "3000")
ROOT = Path(os.environ.get("WEB_STORAGE_ROOT", "/var/lib/infinite-canvas-web"))
LOCK = os.environ.get("DEPLOY_LOCK_FILE", "/var/lock/infinite-canvas-deploy.lock")


def fetch(url):
    with urlopen(Request(url, headers={"Cache-Control": "no-cache"}), timeout=8) as response:
        if response.status != 200 or response.url != url:
            raise ValueError("Unexpected deployment response")
        return response.read()


def verify(backend, frontend, files, public):
    for base in dict.fromkeys([LOCAL, public]):
        for attempt in range(3):
            try:
                check_site(lambda path: fetch(base + path), backend, frontend, files)
                break
            except (OSError, ValueError):
                if attempt == 2:
                    raise
                time.sleep(2)


def bootstrap(root, revision, copy, previous, digest):
    entries = list(unpack(io.BytesIO(copy("/app/web.sha256"))))
    if len(entries) != 1:
        raise ValueError("Missing image manifest")
    files = parse_manifest(entries[0][1])
    initialize(root, revision, files, unpack(io.BytesIO(copy("/app/web/."))), digest)
    for name, data in unpack(io.BytesIO(previous)):
        if CHUNK.fullmatch(name) and name not in files:
            dest = current(root) / "site" / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)


def docker(*args):
    return subprocess.check_output(["docker", *args], timeout=60)


def expire(active, mounted):
    # This lives outside both the database volume and snapshot store. Keep the full
    # predecessor as well as any directory still referenced by a container.
    previous = (active / ".canvas-release").read_text()
    for folder in active.parent.glob("release-*"):
        if (folder == active or str(folder) == previous or folder.is_symlink()
                or not re.fullmatch(r"release-[a-z0-9_]+", folder.name)
                or not (folder / ".canvas-release").is_file()
                or any(path == str(folder) or path.startswith(str(folder) + "/") for path in mounted)):
            continue
        shutil.rmtree(folder)


def bootstrap_image(image, revision, previous_path, previous_root):
    ROOT.mkdir(mode=0o700, exist_ok=True)
    root = Path(tempfile.mkdtemp(prefix="release-", dir=ROOT))
    try:
        cid = docker("create", "--network", "none", image).decode().strip()
        try:
            previous = docker("cp", "infinite-canvas:" + previous_path + "/.", "-")
            bootstrap(root, revision, lambda path: docker("cp", cid + ":" + path, "-"), previous, image.split("@")[1])
        finally:
            docker("rm", "-v", cid)
        (root / ".canvas-release").write_text(previous_root)
        root.chmod(0o755)
        return root
    except BaseException:
        shutil.rmtree(root)
        raise


def manifest(root):
    return validated(json.loads((current(root) / "manifest.json").read_text()))


def probe():
    fmt = ('{{.Id}} {{.State.Health.Status}} {{.Image}} '
           '{{index .Config.Labels "org.opencontainers.image.revision"}} '
           '{{range .Mounts}}{{if eq .Destination "/run/canvas-web"}}{{.Source}}:{{.RW}}{{end}}{{end}}')
    cid, status, image, backend, mount = docker("inspect", "-f", fmt, "infinite-canvas").decode().strip("\n").split(" ", 4)
    state = json.loads(fetch(LOCAL + "/health"))
    if status != "healthy" or state.get("status") != "ok" or state.get("commit") != backend or not SHA.fullmatch(backend):
        raise ValueError("Cannot confirm a healthy running server")
    result = dict(container=cid, backend=backend, frontend=state.get("frontendCommit", backend), root="")
    if mount:
        root = Path(mount.removesuffix(":false"))
        if (root.parent != ROOT or not re.fullmatch(r"release-[a-z0-9_]+", root.name)
                or root.is_symlink() or current(root).name != result["frontend"]):
            raise ValueError("Unexpected web mount or website revision")
        result["root"] = str(root)
        result["webImage"] = image_of(current(root))
        result["layers"] = json.loads(docker("image", "inspect", "-f", "{{json .RootFS.Layers}}", image))
    return result


def install(expected, revision, files, stream, public, digest, inspect=probe):
    import fcntl
    with open(LOCK, "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = inspect()
        if state != expected or not state["root"]:
            raise ValueError("Live release changed, site unchanged")
        root = Path(state["root"])
        if shutil.disk_usage(root).free < 4096 * 1024**2 + 128 * 1024**2:
            raise ValueError("Not enough free space to stage a website")
        def check():
            verify(state["backend"], revision, files, public)
            active = inspect()
            if active["container"] != state["container"] or active["webImage"] != digest:
                raise ValueError("Unexpected container replacement")
        try:
            publish(root, state["frontend"], revision, files, unpack(stream), check, digest)
        except BaseException:
            if inspect() != state:
                raise RuntimeError("Could not confirm the previous release")
            verify(state["backend"], state["frontend"], manifest(root), public)
            print("Previous website verified after release failure", file=sys.stderr)
            raise


if __name__ == "__main__":
    os.umask(0o022)
    mode = sys.argv[1]
    if mode == "probe":
        state = probe()
        print(json.dumps([state, manifest(Path(state["root"])) if state["root"] else {}]))
    elif mode == "publish":
        import signal
        def interrupted(signum, frame):
            raise InterruptedError("Release interrupted")
        for event in (signal.SIGHUP, signal.SIGTERM):
            signal.signal(event, interrupted)
        data = sys.stdin.buffer
        expected, revision, files, public, digest = json.loads(data.readline())
        install(expected, revision, files, data, public, digest)
        print("Website verified, backend container unchanged:", revision)
    elif mode in ("bootstrap", "guard"):
        state = probe()
        if state["frontend"] != os.environ["EXPECTED_WEB_COMMIT"] or state["backend"] != os.environ["EXPECTED_LIVE_COMMIT"]:
            raise ValueError("Live release changed")
        if mode == "guard":
            sys.exit(0)
        old = "/run/canvas-web/current/site" if state["root"] else "/app/web"
        print(bootstrap_image(sys.argv[2], sys.argv[3], old, state["root"]))
    elif mode == "expire":
        active = probe()["root"]
        if not active or active != sys.argv[2]:
            raise ValueError("Skipping cleanup after a change of mount")
        ids = docker("ps", "-aq", "--no-trunc").decode().split()
        if ids:
            mounts = docker("inspect", "-f", "{{range .Mounts}}{{println .Source}}{{end}}", *ids)
            paths = set(mounts.decode().splitlines())
            if active in paths:
                expire(Path(active), paths)
    elif mode == "check":
        revision, public = sys.argv[2:]
        state = probe()
        if not state["root"] or state["webImage"] != os.environ["EXPECTED_IMAGE_DIGEST"]:
            raise ValueError("Unverified website mount")
        verify(revision, revision, manifest(Path(state["root"])), public)
    else:
        raise ValueError("Unknown release action")
