"""Deploy automation: the gate, release tagging, the API release script (with fakes) and workflow safety rules."""
import datetime
import importlib.machinery
import importlib.util
import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("pipeline", ROOT / "deploy/ci/pipeline.py")
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

SHA, OTHER = "a" * 40, "b" * 40
REPO = "me/app"


def gh(tip=SHA, conclusion="success", markers="", changed=""):
    def runner(*cmd):
        if cmd[0] == "git":
            return {"tag": markers, "rev-list": "1", "diff": changed}[cmd[1]]
        if cmd[2].endswith("/commits/main"):
            return tip
        return json.dumps({"workflow_runs": [{"head_sha": SHA, "conclusion": conclusion}]})
    return runner


def ci_event(**over):
    run = {"event": "push", "head_branch": "main", "head_sha": SHA, "conclusion": "success",
           "head_repository": {"full_name": REPO}}
    run.update(over)
    return {"workflow_run": run}


AUTO = {"GITHUB_REPOSITORY": REPO, "GITHUB_EVENT_NAME": "workflow_run", "AUTO_DEPLOY": "true", "TARGET": "api"}
MANUAL = {"GITHUB_REPOSITORY": REPO, "GITHUB_EVENT_NAME": "workflow_dispatch",
          "GITHUB_REF": "refs/heads/main", "GITHUB_SHA": SHA}


class Gate(unittest.TestCase):
    def test_successful_push_deploys(self):
        self.assertTrue(p.gate(AUTO, ci_event(), gh())[0])

    def test_blocked_automatic_cases(self):
        for event in (ci_event(conclusion="failure"), ci_event(conclusion="cancelled"),
                      ci_event(event="pull_request"), ci_event(head_branch="feature"),
                      ci_event(head_repository={"full_name": "fork/app"})):
            self.assertFalse(p.gate(AUTO, event, gh())[0], event)

    def test_switch_off_by_default(self):
        for value in ("", "false", "TRUE "):
            self.assertFalse(p.gate({**AUTO, "AUTO_DEPLOY": value}, ci_event(), gh())[0])

    def test_older_commit_is_skipped(self):
        self.assertFalse(p.gate(AUTO, ci_event(), gh(tip=OTHER))[0])

    def test_manual_needs_main_tip_and_ci(self):
        self.assertTrue(p.gate(MANUAL, {}, gh())[0])
        for env, runner in (({**MANUAL, "GITHUB_REF": "refs/heads/x"}, gh()),
                            (MANUAL, gh(tip=OTHER)), (MANUAL, gh(conclusion="failure"))):
            with self.assertRaises(p.Refused):
                p.gate(env, {}, runner)

    def test_rollback_is_main_only(self):
        self.assertTrue(p.gate({**MANUAL, "ROLLBACK": "true"}, {}, gh(conclusion="failure"))[0])
        with self.assertRaises(p.Refused):
            p.gate({**MANUAL, "ROLLBACK": "true", "GITHUB_REF": "refs/heads/x"}, {}, gh())


class Paths(unittest.TestCase):
    def check(self, path, api, web):
        got = (bool(p.relevant("api", [path])), bool(p.relevant("web", [path])))
        self.assertEqual(got, (api, web), path)

    def test_rules(self):
        for path in ("README.md", "apps/api/HARDENING.md", "plan/05.txt", "apps/mobile/app/x.tsx",
                     "deploy/oracle/tc-db/tc-pg-offsite", "deploy/oracle/docs/x.js", ".github/workflows/ci.yml",
                     "deploy/oracle/tests/t.py"):
            self.check(path, False, False)
        for path in ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json", "turbo.json",
                     ".dockerignore", ".nvmrc", "packages/contracts/src/a.ts", "packages/core/src/a.ts",
                     "deploy/ci/pipeline.py", "something/new.cfg"):
            self.check(path, True, True)
        for path in ("apps/api/src/server.ts", "apps/api/Dockerfile", "deploy/oracle/release.sh",
                     "deploy/oracle/tc-app/docker-compose.yml", "deploy/oracle/tc-app/tc-switch",
                     "deploy/oracle/tc-app/tc-ci-gate", "deploy/ci/deploy-api.sh", ".github/workflows/deploy-api.yml"):
            self.check(path, True, False)
        for path in ("apps/web/src/app/page.tsx", "apps/web/.env.production", "apps/web/wrangler.jsonc",
                     "packages/ui-web/src/a.tsx", "packages/crypto/src/a.ts", "packages/eslint-config/next.js",
                     ".github/workflows/deploy-web.yml"):
            self.check(path, False, True)

    def test_gate_uses_changes_since_last_deployment(self):
        marked = {"markers": "deployed/api/1-1"}
        self.assertFalse(p.gate(AUTO, ci_event(), gh(changed="README.md\napps/web/a.ts", **marked))[0])
        self.assertTrue(p.gate(AUTO, ci_event(), gh(changed="README.md\napps/api/a.ts", **marked))[0])
        self.assertTrue(p.gate(AUTO, ci_event(), gh())[0])  # nothing recorded yet
        self.assertTrue(p.gate(MANUAL, {}, gh(changed="README.md", **marked))[0])


class Tag(unittest.TestCase):
    def fake(self, here, every):
        self.calls = []

        def runner(*cmd):
            self.calls.append(cmd)
            if "--points-at" in cmd:
                return here
            return every if "--list" in cmd else ""
        return runner

    def test_next_number_in_month(self):
        r = self.fake("", "v2026.12.1\nv2026.12.9\nv2026.11.30\nother")
        self.assertEqual(p.release_tag(SHA, datetime.date(2026, 12, 4), r), "v2026.12.10")
        self.assertIn(("git", "push", "origin", "refs/tags/v2026.12.10"), self.calls)

    def test_reuses_tag_on_commit(self):
        r = self.fake("v2026.12.2", "")
        self.assertEqual(p.release_tag(SHA, datetime.date(2027, 1, 1), r), "v2026.12.2")
        self.assertEqual(len(self.calls), 1)


FAKE_SSH = r'''#!/bin/bash
c="$1"; echo "$c" >> "$LOG"
case "$c" in
  ci-hashes) for f in docker-compose.yml tc-switch tc-ci-gate; do
      h=$(shasum -a 256 "$ROOT/deploy/oracle/tc-app/$f" | cut -d' ' -f1); [ -n "$STALE" ] && h=0; echo "$h /x/$f"; done ;;
  ci-revision*) echo "$HAVE" ;;
  ci-switch*) exit "${SWITCH_RC:-0}" ;;
  ci-status) for s in api worker scheduler; do echo "$s ${STATE:-timelycapsule-api:v2026.12.2 running 0}"; done ;;
esac
'''


class DeployApi(unittest.TestCase):
    def run_script(self, *args, **env):
        d = Path(tempfile.mkdtemp())
        for name, body in (("ssh", FAKE_SSH), ("release", '#!/bin/bash\necho "release $1" >> "$LOG"\nexit ${RELEASE_RC:-0}\n'),
                           ("curl", '#!/bin/bash\necho \'{"status":"ok"}\'\n')):
            (d / name).write_text(body)
            (d / name).chmod(0o755)
        log = d / "log"
        log.touch()
        full = {**os.environ, "LOG": str(log), "ROOT": str(ROOT), "STALE": "", "HAVE": "", "TC_SSH": str(d / "ssh"),
                "TC_RELEASE": str(d / "release"), "TC_TIP_CHECK": "true", "TC_CURL": str(d / "curl"),
                "TC_SETTLE_S": "0", **env}
        r = subprocess.run([str(ROOT / "deploy/ci/deploy-api.sh"), "v2026.12.2", SHA, *args], env=full,
                           capture_output=True, text=True)
        return r.returncode, log.read_text()

    def test_success_order(self):
        rc, log = self.run_script()
        self.assertEqual(rc, 0)
        self.assertLess(log.index("release v2026.12.2"), log.index("ci-switch v2026.12.2"))
        self.assertIn("ci-status", log)

    def test_failures_stop_before_switch(self):
        for env, code in (({"STALE": "1"}, 3), ({"HAVE": OTHER}, 4), ({"RELEASE_RC": "1"}, 1),
                          ({"TC_TIP_CHECK": "false"}, 1)):
            rc, log = self.run_script(**env)
            self.assertEqual(rc, code, env)
            self.assertNotIn("ci-switch", log)

    def test_same_commit_already_loaded_is_not_rebuilt(self):
        rc, log = self.run_script(HAVE=SHA)
        self.assertEqual(rc, 0)
        self.assertNotIn("release ", log)

    def test_check_mode_changes_nothing(self):
        rc, log = self.run_script("--check", HAVE=SHA)
        self.assertEqual(rc, 0)
        self.assertNotIn("ci-switch", log)
        self.assertNotIn("release ", log)
        self.assertEqual(self.run_script("--check")[0], 4)

    def test_switch_and_verify_failures_fail_the_run(self):
        self.assertEqual(self.run_script(SWITCH_RC="10")[0], 10)
        self.assertEqual(self.run_script(STATE="timelycapsule-api:v2026.12.1 running 0")[0], 5)


gate_path = ROOT / "deploy/oracle/tc-app/tc-ci-gate"
loader = importlib.machinery.SourceFileLoader("gate", str(gate_path))
g = importlib.util.module_from_spec(importlib.util.spec_from_loader("gate", loader))
loader.exec_module(g)


class CiGate(unittest.TestCase):
    def test_every_command_release_sh_sends_is_allowed(self):
        text = (ROOT / "deploy/oracle/release.sh").read_text().split("cat <<MSG")[0]
        sent = [a or b for a, b in re.findall(r"""\$\(?\$?SSH (?:"([^"]*)"|(true))""", text)]
        sent += re.findall(r"""\| \$SSH '([^']*)'""", text)
        self.assertEqual(len(sent), 5, sent)
        for command in sent:
            command = command.replace("$IMG", "timelycapsule-api:v2026.12.2")
            self.assertIsNotNone(g.parse(command)[0], command)

    def test_everything_else_is_refused(self):
        for command in ("", "bash", "true; id", "true\nid", "sudo docker ps", "ci-switch v1 ; id", "ci-switch $(id)",
                        "ci-switch v2026.12.1\n", "ci-hashes /etc/shadow", "gunzip | sudo docker load; id",
                        "sudo docker image inspect 'caddy:2' --format '{{.Id}}'", "cat /opt/timelycapsule/.env.production"):
            self.assertEqual(g.parse(command), (None, None), command)
            self.assertEqual(g.main(["gate", command]), 126)


def workflow(name):
    return (ROOT / ".github/workflows" / name).read_text()


class Workflows(unittest.TestCase):
    def test_legacy_workflow_is_gone(self):
        self.assertFalse((ROOT / ".github/workflows/deploy.yml").exists())

    def test_triggers_and_serialisation(self):
        for name, group in (("deploy-api.yml", "deploy-api-production"), ("deploy-web.yml", "deploy-web-production")):
            text = workflow(name)
            self.assertIn("workflows: [CI]", text)
            self.assertIn("workflow_dispatch:", text)
            self.assertNotRegex(text, r"(?m)^  (push|pull_request|pull_request_target):")
            self.assertIn(f"group: {group}\n      cancel-in-progress: false", text)
            self.assertIn("needs: gate\n    if: needs.gate.outputs.deploy == 'true'", text)
            self.assertIn("environment: production", text)
            self.assertNotIn("continue-on-error", text)

    def test_web_order_and_failed_preview_blocks_promotion(self):
        text = workflow("deploy-web.yml")
        order = [text.index(s) for s in ("versions upload", "check-static-routing.mjs", "versions deploy \"$VERSION")]
        self.assertEqual(order, sorted(order))
        self.assertNotIn("always()", text)
        block = text.split("- name: Check the preview before anything goes live")[1].split("run: |\n")[1]
        script = "\n".join(line[10:] for line in block.split("\n      - name:")[0].splitlines())
        d = Path(tempfile.mkdtemp())
        for node_rc, headers, expected in (("1", "", False), ("0", "x-opennext: 1", False), ("0", "ok: 1", True)):
            (d / "node").write_text(f"#!/bin/sh\nexit {node_rc}\n")
            (d / "curl").write_text(f"#!/bin/sh\necho '{headers}'\n")
            for f in ("node", "curl"):
                (d / f).chmod(0o755)
            env = {"PATH": f"{d}:{os.environ['PATH']}", "URL": "u", "VID": "v", "SHA": SHA,
                   "GITHUB_STEP_SUMMARY": str(d / "summary")}
            rc = subprocess.run(["bash", "-e", "-c", script], env=env, capture_output=True).returncode
            self.assertEqual(rc == 0, expected, (node_rc, headers))

    def test_credentials_only_in_deploy_jobs(self):
        self.assertNotIn("secrets.", workflow("ci.yml"))
        self.assertIn("permissions:\n  contents: read", workflow("ci.yml"))
        for name in ("deploy-api.yml", "deploy-web.yml"):
            text = workflow(name)
            deploy = text.split("\n  deploy:\n")[1].split("\n  record:\n")[0]
            self.assertEqual(text.count("secrets."), deploy.count("secrets."))
            self.assertNotRegex(text, r"(?m)^  pull_request")
            self.assertIn("record:\n    needs: deploy", text.replace("\n  # Separate job: writes the marker the path conditions compare against, and holds no deployment secret.", ""))

    def test_secrets_are_not_echoed(self):
        self.assertFalse(re.search(r"echo[^\n]*\$\{?(WG_KEY|SSH_KEY|WG_ENDPOINT)\b", workflow("deploy-api.yml")))


if __name__ == "__main__":
    unittest.main()
