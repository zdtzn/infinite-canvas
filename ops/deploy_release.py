"""Publish a CI-verified main revision, using a static delta only for compatible UI changes."""
import argparse
import uuid
import hashlib
import io
import json
from pathlib import Path
import re
import shlex
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
import subprocess
import tarfile

import web_release as web


UI = re.compile(
    r"web/src/(?:[^/]+/)*[^/]+\.css|"
    r"web/src/(?:pages|features|components|layouts)/.+\.(?:tsx|ts)|"
    r"web/src/constant/release-notes\.ts|"
    r"web/public/.+\.(?:webp|avif|png|jpg|jpeg|woff|woff2)"
)
NOT_SHIPPED = re.compile(
    r"CHANGELOG\.md|README\.md|docs/.+\.mdx?|web/qa/.+\.tsx?|ops/[\w-]+-browser-smoke\.mjs"
)


def only_ui(paths):
    return bool(paths) and any(UI.fullmatch(p) for p in paths) and all(
        ".." not in p.split("/") and (UI.fullmatch(p) or NOT_SHIPPED.fullmatch(p)) for p in paths
    )


def eligible(repo, live, target):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(repo), *args], timeout=30)
    try:
        git("merge-base", "--is-ancestor", live, target)
        paths = git("diff", "--name-only", "--no-renames", "-z", live, target)
        return only_ui(paths.decode().rstrip("\0").split("\0"))
    except (subprocess.CalledProcessError, UnicodeDecodeError):
        return False


def checked(data, ref):
    if len(data) != ref["size"] or "sha256:" + hashlib.sha256(data).hexdigest() != ref["digest"]:
        raise ValueError("Image descriptor mismatch")
    return data


def delta(layers, previous, read):
    # The final five image layers are LUTs, images, other static files, bundle, manifest.
    rows = list(web.unpack(io.BytesIO(read(layers[-1]))))
    if len(rows) != 1 or rows[0][0] != "app/web.sha256":
        raise ValueError("Missing website manifest")
    files = web.parse_manifest(rows[0][1])
    missing = {name for name, digest in files.items() if previous.get(name) != digest}
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", compresslevel=4) as out:
        for layer in reversed(layers[:-1]):
            if not missing:
                break
            for key, data in web.unpack(io.BytesIO(read(layer))):
                name = key.removeprefix("app/web/")
                if name not in missing:
                    continue
                if key == name or hashlib.sha256(data).hexdigest() != files[name]:
                    raise ValueError("Web archive checksum mismatch")
                item = tarfile.TarInfo(name)
                item.size = len(data)
                out.addfile(item, io.BytesIO(data))
                missing.remove(name)
    if missing:
        raise ValueError("Incomplete web archive")
    return files, buf.getvalue()


def same_runtime(live, target):
    return len(live) == len(target) and len(live) > 5 and live[:-5] == target[:-5]


def remote_program(program, action, data=b""):
    loader = f"import sys;exec(compile(sys.stdin.buffer.read({len(program)}),'web_release.py','exec'))"
    return shlex.join(["python3", "-B", "-c", loader, action]), program + data


def remote(ssh, action, data=b""):
    command, body = remote_program(Path(web.__file__).read_bytes(), action, data)
    return subprocess.check_output([*ssh, command], input=body, timeout=180)


REPOSITORY = "zdtzn/infinite-canvas"
MEDIA = ", ".join(["application/vnd.oci.image.index.v1+json", "application/vnd.oci.image.manifest.v1+json",
                   "application/vnd.docker.distribution.manifest.list.v2+json",
                   "application/vnd.docker.distribution.manifest.v2+json"])


def request(url, token=None):
    req = Request(url, headers={"User-Agent": "Infinite-Canvas-Release",
                                "Accept": MEDIA if "/manifests/" in url else "*/*", "Cache-Control": "no-cache"})
    if token:
        req.add_unredirected_header("Authorization", "Bearer " + token)
    for attempt in range(2):
        try:
            with urlopen(req, timeout=60 if "/blobs/" in url else 15) as result:
                if not result.url.startswith("https://"):
                    raise ValueError("Unexpected redirect")
                data = result.read()
                recorded = result.headers.get("Docker-Content-Digest")
                if recorded and recorded != "sha256:" + hashlib.sha256(data).hexdigest():
                    raise ValueError("Registry digest mismatch")
                return data
        except OSError as exc:
            if isinstance(exc, HTTPError) and exc.code in (403, 429) and exc.headers.get("X-RateLimit-Remaining") == "0":
                raise
            if attempt:
                raise RuntimeError("Registry or GitHub unavailable after two attempts") from None
            time.sleep(2)


def verify_image(config, commit):
    settings = config["config"]
    if (settings["Labels"].get("org.opencontainers.image.revision") != commit
            or "APP_COMMIT=" + commit not in settings["Env"]):
        raise ValueError("Image revision mismatch")


class Image:
    def __init__(self, commit):
        params = urlencode({"service": "ghcr.io", "scope": "repository:" + REPOSITORY + ":pull"})
        self.token = json.loads(request("https://ghcr.io/token?" + params))["token"]
        self.url = "https://ghcr.io/v2/" + REPOSITORY
        index = request(self.url + "/manifests/" + commit, self.token)
        self.digest = "sha256:" + hashlib.sha256(index).hexdigest()
        descriptors = json.loads(index)["manifests"]
        amd = next(v for v in descriptors if v.get("platform", {}).get("os") == "linux"
                   and v["platform"]["architecture"] == "amd64")
        manifest = json.loads(checked(request(self.url + "/manifests/" + amd["digest"], self.token), amd))
        self.config = json.loads(self.blob(manifest["config"]))
        verify_image(self.config, commit)
        self.layers = manifest["layers"]
        self.diff_ids = self.config["rootfs"]["diff_ids"]

    def blob(self, ref):
        return checked(request(self.url + "/blobs/" + ref["digest"], self.token), ref)


def plan(state, target, ui):
    if state["frontend"] == target:
        return "current"
    return "web" if ui and state["root"] else "safe"


def assert_target(target, local, remote_head, dirty):
    if local != target or dirty:
        raise ValueError("Local checkout changed")
    if remote_head != target:
        raise ValueError("Remote main changed")


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], timeout=35, encoding="utf-8").strip()


def gate(repo, target):
    if git(repo, "branch", "--show-current") != "main" or git(repo, "remote", "get-url", "origin").removesuffix(".git") != "https://github.com/" + REPOSITORY:
        raise ValueError("Expected the official deployment checkout on main")
    head = git(repo, "ls-remote", "--exit-code", "origin", "refs/heads/main").split()[0]
    assert_target(target, git(repo, "rev-parse", "HEAD"), head, git(repo, "status", "--porcelain"))


def public_runs(page, target):
    # GitHub's public workflow list contains the full commit URLs and job conclusions.
    match = re.search(r'data-target="react-app.embeddedData">([^<]+)</script>', page)
    if not match:
        raise ValueError("Cannot verify the public Actions listing")
    rows = json.loads(match[1])["payload"]["workflowRunsRoute"]["workflowRuns"]
    found = []
    for r in rows:
        desc = r.get("description") or {}
        url = f"https://github.com/{REPOSITORY}/actions/runs/{int(r['id'])}"
        if (desc.get("action") != "pushed" or desc.get("linkUrl") != f"/{REPOSITORY}/commit/{target}"
                or (r.get("branch") or {}).get("name") != "refs/heads/main"
                or r.get("workflowFilePath") != ".github/workflows/docker-image.yml" or r.get("runUrl") != url):
            continue
        state = r["state"]
        found.append(dict(run_number=int(r["runNumber"]), html_url=url,
                          status="completed" if state["status"] == "WORKFLOW_RUN_STATUS_COMPLETED" else "waiting",
                          conclusion="success" if state.get("conclusion") == "WORKFLOW_RUN_CONCLUSION_SUCCESS" else "unconfirmed"))
    return found


def confirm_ci(target, minutes=15):
    api = f"https://api.github.com/repos/{REPOSITORY}/actions/workflows/docker-image.yml/runs"
    params = urlencode({"head_sha": target, "event": "push", "per_page": 10})
    website = f"https://github.com/{REPOSITORY}/actions/workflows/docker-image.yml?query=branch%3Amain+event%3Apush"
    end = time.monotonic() + minutes * 60
    limited = False
    while time.monotonic() < end:
        if not limited:
            try:
                rows = json.loads(request(api + "?" + params))["workflow_runs"]
                runs = [r for r in rows if r["head_sha"] == target and r["head_branch"] == "main" and r["event"] == "push"]
            except HTTPError as error:
                if error.code not in (403, 429) or error.headers.get("X-RateLimit-Remaining") != "0":
                    raise
                limited = True
                print("API rate limit reached. Verifying on the public Actions page.", flush=True)
        if limited:
            runs = public_runs(request(website).decode(), target)
        latest = max(runs, key=lambda r: r["run_number"], default=None)
        if latest and latest["status"] == "completed":
            if latest["conclusion"] != "success":
                raise ValueError("Docker image CI failed or was canceled: " + latest["html_url"])
            print("Verified CI:", latest["html_url"], flush=True)
            return
        print("Waiting for CI:", latest["html_url"] if latest else target, flush=True)
        time.sleep(20)
    raise TimeoutError("CI wait exceeded its deadline; live service unchanged")


def settings(state, target, digest, public):
    return {
        "EXPECTED_LIVE_COMMIT": state["backend"], "EXPECTED_WEB_COMMIT": state["frontend"],
        "EXPECTED_IMAGE_DIGEST": digest, "EXPECTED_COMMIT": target, "IMAGE_TAG": target,
        "DEPLOY_MODE": "safe", "AUTO_BACKUP_BASE": "1", "ENABLE_WEB_RELEASES": "1",
        "REQUIRE_HTTPS": "1", "PUBLIC_ORIGIN": public, "PYTHONDONTWRITEBYTECODE": "1",
    }


def full_release(repo, ssh, options):
    # Send exact files from the verified commit. No remote checkout, credentials or moving tag.
    lines = ['set -eu', 'umask 077', 'tmp=$(mktemp -d)', """trap 'rm -rf -- "$tmp"' EXIT"""]
    for name in ("deploy-commit.sh", "deploy-pinned.sh", "deploy-runtime.sh", "web_release.py", "snapshot_delta.py"):
        content = git(repo, "show", options["EXPECTED_COMMIT"] + ":ops/" + name)
        marker = "CANVAS_" + uuid.uuid4().hex
        lines.extend([f"""cat > "$tmp/{name}" <<'{marker}'""", content, marker])
    lines.append('chmod 700 "$tmp/deploy-pinned.sh"')
    env = " ".join(key + "=" + shlex.quote(value) for key, value in options.items())
    lines.append(env + ' sh "$tmp/deploy-commit.sh"')
    subprocess.run([*ssh, "sh -s"], input=("\n".join(lines) + "\n").encode(), check=True)


def release(repo, ssh, target, public, plan_only=False, minutes=15):
    if not web.SHA.fullmatch(target) or not re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?", public):
        raise ValueError("Expected a full commit and a public HTTPS origin")
    state, previous = json.loads(remote(ssh, "probe"))
    ui = all(eligible(repo, sha, target) for sha in {state["backend"], state["frontend"]})
    mode = plan(state, target, ui)
    print("Backend:", state["backend"], "Website:", state["frontend"], "Target:", target, "Plan:", mode, flush=True)
    if plan_only:
        return
    gate(repo, target)
    confirm_ci(target, minutes)
    if mode == "current":
        print("Already deployed")
        return
    image = Image(target)
    print("Verified image:", image.digest, flush=True)
    if mode == "web":
        if not same_runtime(state["layers"], image.diff_ids):
            print("Backend layers changed; using safe deployment", flush=True)
            mode = "safe"
        else:
            files, diff = delta(image.layers[-5:], previous, image.blob)
            if not web.compatible(previous, files):
                print("Conflicting asset names; using safe deployment", flush=True)
                mode = "safe"
    gate(repo, target)
    if mode == "web":
        body = json.dumps([state, target, files, public, image.digest], separators=(",", ":")).encode() + b"\n" + diff
        print("Publishing static files:", len(files), "delta bytes:", len(diff), "with metadata:", len(body), flush=True)
        print(remote(ssh, "publish", body).decode().strip(), flush=True)
    else:
        full_release(repo, ssh, settings(state, target, image.digest, public))
    expected_backend = state["backend"] if mode == "web" else target
    for attempt in range(3):
        try:
            health = json.loads(web.fetch(public + "/health"))
            if (health["status"] == "ok" and health["commit"] == expected_backend
                    and health.get("frontendCommit") == target and health["checks"]["database"] == "ok"):
                print("Public health verified:", mode, target, flush=True)
                return
        except (OSError, ValueError, KeyError):
            pass
        if attempt < 2:
            time.sleep(2)
    raise RuntimeError("Remote command ended. Public revision not confirmed, inspect before retrying")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for name in ("host", "identity", "health", "commit"):
        parser.add_argument("--" + name, required=True)
    parser.add_argument("--ssh", default="ssh")
    parser.add_argument("--plan", action="store_true")
    parser.add_argument("--minutes", type=int, choices=range(1, 61), default=15)
    parser.add_argument("--known-hosts")
    args = parser.parse_args()
    endpoint = urlsplit(args.health)
    if endpoint.path != "/health" or endpoint.scheme != "https" or not re.fullmatch(r"[A-Za-z0-9.-]+", args.host):
        parser.error("Expected a deployment hostname and HTTPS health endpoint")
    command = [args.ssh, "-T", "-i", args.identity, "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes",
               "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15",
               "-o", "ServerAliveCountMax=3", "root@" + args.host]
    if args.known_hosts:
        command[-1:-1] = ["-o", "UserKnownHostsFile=" + args.known_hosts, "-o", "GlobalKnownHostsFile=/dev/null",
                          "-o", "UpdateHostKeys=no", "-o", "HostKeyAlgorithms=ssh-ed25519"]
    release(Path(__file__).resolve().parents[1], command, args.commit, "https://" + endpoint.netloc, args.plan, args.minutes)
