import hashlib
import io
import tarfile
import tempfile
import unittest
from pathlib import Path

import deploy_release as ship


class FrontendEligibility(unittest.TestCase):
    def test_allow_ui_only_and_fail_closed_on_non_ui_changes(self):
        ui = ["web/src/pages/cultivation/new.tsx", "web/src/pages/a.css", "web/src/constant/release-notes.ts",
              "web/public/realm.webp", "CHANGELOG.md", "docs/content/update.mdx"]
        self.assertTrue(ship.only_ui(ui))
        for path in ["ops/deploy-pinned.sh", "web/src/stores/preferences.ts", "server/index.ts", "shared/api.ts",
                     "Dockerfile", "web/vite.config.ts", "web/bun.lock", "web/public/config.js",
                     "web/src/services/api/jobs.ts", ".github/workflows/docker-image.yml", "web/src/../other.ts"]:
            with self.subTest(path=path):
                self.assertFalse(ship.only_ui(ui + [path]))
        self.assertFalse(ship.only_ui([]))
        self.assertFalse(ship.only_ui(["README.md"]))

    def test_pull_only_changed_image_layers_and_send_only_changed_files(self):
        old = {"logo.svg": b"shared", "index.html": b"old"}
        new = {"logo.svg": b"shared", "index.html": b"new", "assets/a.js": b"module"}
        def hashes(files):
            return {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}
        def layer(content):
            buf = io.BytesIO()
            with tarfile.open(mode="w:gz", fileobj=buf) as archive:
                for name, body in content.items():
                    item = tarfile.TarInfo(name)
                    item.size = len(body)
                    archive.addfile(item, io.BytesIO(body))
            return buf.getvalue()
        manifest = "".join(f"{value}  ./{key}\n" for key, value in hashes(new).items())
        blobs = {"bundle": layer({"app/web/" + k:v for k,v in new.items()}),
                 "files":layer({"app/web.sha256":manifest.encode()})}
        layers = ["lut", "images", "public", "bundle", "files"]
        files, delta = ship.delta(layers, hashes(old), blobs.__getitem__)
        self.assertEqual(files, hashes(new))
        self.assertEqual(dict(ship.web.unpack(io.BytesIO(delta))), {"index.html": b"new", "assets/a.js": b"module"})
        blobs["bundle"] = layer({"app/web/index.html": b"invalid"})
        with self.assertRaises(ValueError):
            ship.delta(layers, hashes(old), blobs.__getitem__)

    def test_refuse_incorrect_registry_response(self):
        raw = b"blob"
        descriptor = {"size": len(raw), "digest": "sha256:" + hashlib.sha256(raw).hexdigest()}
        self.assertEqual(ship.checked(raw, descriptor), raw)
        for data in (b"blo", b"blab"):
            with self.assertRaises(ValueError):
                ship.checked(data, descriptor)

    def test_remote_command_reads_exact_script_bytes_before_binary_delta(self):
        import subprocess
        import sys
        program = b'import sys;sys.stdout.buffer.write(sys.argv[1].encode()+b" "+sys.stdin.buffer.read())\n'
        cmd, data = ship.remote_program(program, "publish", b"data\x00\xaa\n")
        result = subprocess.check_output(["/bin/sh","-c",cmd],input=data)
        self.assertEqual(result,b"publish data\x00\xaa\n")

    def test_verify_raw_runtime_layers_and_revision(self):
        layers = ["base", "server", "dep", "w1", "w2", "w3", "w4", "manifest"]
        self.assertTrue(ship.same_runtime(layers, layers[:-2]+["new", "newmanifest"]))
        self.assertFalse(ship.same_runtime(layers, ["other"] + layers[1:]))
        self.assertFalse(ship.same_runtime([], []))
        self.assertFalse(ship.same_runtime(layers, layers[:-1]))

    def test_reject_image_from_unrelated_commit_before_shipping(self):
        version = "a"*40
        config = {"config": {"Labels": {"org.opencontainers.image.revision": version}, "Env": ["APP_COMMIT="+version]}}
        ship.verify_image(config,version)
        with self.assertRaises(ValueError):
            ship.verify_image(config,"f"*40)
        config["config"]["Env"] = []
        with self.assertRaises(ValueError):
            ship.verify_image(config,version)

    def test_no_remote_switch_if_an_advancing_branch_was_observed(self):
        old, target = "a" * 40, "b" * 40
        state = {"backend":old, "frontend":old, "container":"test", "root":"/example", "layers":["base"]*7}
        self.assertEqual(ship.plan(state, target, True), "web")
        self.assertEqual(ship.plan(state, target, False), "safe")
        self.assertEqual(ship.plan(dict(state,root=""), target, True), "safe")
        self.assertEqual(ship.plan(dict(state,frontend=target), target, True), "current")
        with self.assertRaisesRegex(ValueError, "main"):
            ship.assert_target(target, target, old, "")
        with self.assertRaisesRegex(ValueError, "checkout"):
            ship.assert_target(target, old, target, "")
        with self.assertRaisesRegex(ValueError, "checkout"):
            ship.assert_target(target, target, target, "?? new-file")

    def test_full_release_pins_image_and_requires_live_site_and_backup(self):
        state = {"backend":"a"*40, "frontend":"b"*40}
        target, digest = "c"*40, "sha256:"+"d"*64
        opts = ship.settings(state, target, digest, "https://example.test")
        self.assertEqual(opts["EXPECTED_LIVE_COMMIT"], state["backend"])
        self.assertEqual(opts["EXPECTED_WEB_COMMIT"], state["frontend"])
        self.assertEqual(opts["EXPECTED_IMAGE_DIGEST"], digest)
        self.assertEqual(opts["IMAGE_TAG"], target)
        self.assertEqual(opts["DEPLOY_MODE"], "safe")
        self.assertEqual(opts["REQUIRE_HTTPS"], "1")
        self.assertNotIn("ALLOW_ACTIVE_JOBS", opts)

    def test_public_actions_fallback_only_accepts_the_matching_push(self):
        import json
        commit = "e" * 40
        ref = "/zdtzn/infinite-canvas"
        run = {"id":"42","runNumber":4,"workflowFilePath":".github/workflows/docker-image.yml",
               "runUrl":"https://github.com"+ref+"/actions/runs/42",
               "description":{"action":"pushed","linkUrl":ref+"/commit/"+commit},
               "branch":{"name":"refs/heads/main"},
               "state":{"status":"WORKFLOW_RUN_STATUS_COMPLETED","conclusion":"WORKFLOW_RUN_CONCLUSION_SUCCESS"}}
        def parse(rows):
            body = json.dumps({"payload":{"workflowRunsRoute":{"workflowRuns":rows}}})
            return ship.public_runs(f'<script type="application/json" data-target="react-app.embeddedData">{body}</script>',commit)
        self.assertEqual(parse([run])[0]["conclusion"], "success")
        self.assertEqual(parse([dict(run, branch={"name":"refs/heads/other"}),
                                dict(run, workflowFilePath="docs-docker-image.yml"),
                                dict(run, description={"action":"pushed","linkUrl":ref+"/commit/"+commit[:7]})]), [])
        self.assertNotEqual(parse([dict(run,state={"status":"WORKFLOW_RUN_STATUS_IN_PROGRESS"})])[0]["status"],"completed")
        self.assertNotEqual(parse([dict(run,state={"status":"WORKFLOW_RUN_STATUS_COMPLETED",
                                                     "conclusion":"WORKFLOW_RUN_CONCLUSION_FAILURE"})])[0]["conclusion"],"success")
