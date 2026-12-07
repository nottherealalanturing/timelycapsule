#!/usr/bin/env python3
"""Decisions made by the deploy workflows. Standard library plus the `gh` and `git` commands.

  pipeline.py gate   may this run deploy? writes deploy=true|false and sha=... to $GITHUB_OUTPUT
  pipeline.py tip    exit 0 only if $SHA is still the newest commit on main
  pipeline.py tag    print the release tag vYYYY.M.N of $SHA, creating and pushing it if it has none
"""
import datetime
import json
import os
import re
import subprocess
import sys

TAG_RE = re.compile(r"^v(\d{4})\.(\d{1,2})\.(\d+)$")


# Which changes can NOT affect a deployment. This is a deny-list on purpose: a path nobody thought about deploys.
# apps/api uses packages/contracts and packages/core; apps/web uses those plus crypto, ui-web and eslint-config.
NEITHER = (r".*\.md$", r"plan/", r"apps/mobile/", r"deploy/oracle/docs/", r"deploy/oracle/tc-db/",
           r"deploy/oracle/tests/", r"deploy/backup/", r"deploy/Caddyfile$", r"docker-compose(\.prod)?\.yml$",
           r"\.env\.production\.example$", r"\.github/workflows/(ci|deploy)\.yml$")
IRRELEVANT = {
    "api": NEITHER + (r"apps/web/", r"packages/(ui-web|crypto|eslint-config)/", r"\.github/workflows/deploy-web\.yml$",
                      # server files the pipeline does not ship
                      r"deploy/oracle/tc-app/(Caddyfile|tc-health-watch|update-cloudflare-ips\.sh)$",
                      r"deploy/oracle/tc-secret$"),
    "web": NEITHER + (r"apps/api/", r"deploy/oracle/", r"deploy/ci/deploy-api\.sh$",
                      r"\.github/workflows/deploy-api\.yml$"),
}


def relevant(target, files):
    return [f for f in files if not any(re.match(rule, f) for rule in IRRELEVANT[target])]


class Refused(Exception):
    """The run must fail: it asked for something that is not allowed."""


def run(*cmd):
    return subprocess.run(cmd, check=True, capture_output=True, text=True).stdout.strip()


def changed_since_deploy(target, sha, runner=run):
    """(base, relevant files) since the nearest recorded deployment, or (None, None) if there is none."""
    markers = runner("git", "tag", "--merged", sha, "--list", f"deployed/{target}/*").split()
    if not markers:
        return None, None
    base = min(markers, key=lambda t: int(runner("git", "rev-list", "--count", f"{t}..{sha}")))
    files = runner("git", "diff", "--name-only", "--no-renames", base, sha).splitlines()
    return base, relevant(target, files)


def main_tip(repo, runner=run):
    return runner("gh", "api", f"repos/{repo}/commits/main", "--jq", ".sha")


def ci_passed(repo, sha, runner=run):
    out = runner("gh", "api",
                 f"repos/{repo}/actions/workflows/ci.yml/runs?head_sha={sha}&event=push&branch=main&per_page=50")
    return any(r.get("conclusion") == "success" and r.get("head_sha") == sha
               for r in json.loads(out).get("workflow_runs", []))


def gate(env, event, runner=run):
    """Return (deploy, sha, reason). `event` is the GitHub event payload."""
    repo, name = env["GITHUB_REPOSITORY"], env["GITHUB_EVENT_NAME"]
    if name == "workflow_run":
        wr = event.get("workflow_run") or {}
        sha = wr.get("head_sha", "")
        # A fork's pull request can come from a branch that is also called "main".
        if (wr.get("event") != "push" or wr.get("head_branch") != "main"
                or (wr.get("head_repository") or {}).get("full_name") != repo):
            return False, sha, "the CI run was not a push to this repository's main"
        if wr.get("conclusion") != "success":
            return False, sha, f"CI did not pass (conclusion: {wr.get('conclusion')})"
        if env.get("AUTO_DEPLOY") != "true":
            return False, sha, "automatic deployment is switched off (repository variable is not 'true')"
        if main_tip(repo, runner) != sha:
            return False, sha, "main has moved on; the newer commit's own run deploys"
        target = env["TARGET"]
        base, files = changed_since_deploy(target, sha, runner)
        if base is None:
            return True, sha, f"CI passed; no earlier {target} deployment is recorded"
        if not files:
            return False, sha, f"nothing that affects the {target} changed since {base}"
        shown = ", ".join(files[:5]) + (f" and {len(files) - 5} more" if len(files) > 5 else "")
        return True, sha, f"CI passed; changed since {base}: {shown}"
    if name == "workflow_dispatch":
        sha = env["GITHUB_SHA"]
        if env.get("GITHUB_REF") != "refs/heads/main":
            raise Refused("manual deployment is allowed from main only")
        if env.get("ROLLBACK") == "true":
            return True, sha, "manual promotion of an already uploaded version"
        if main_tip(repo, runner) != sha:
            raise Refused("this is not the newest commit of main; start the run again")
        if not ci_passed(repo, sha, runner):
            raise Refused(f"no successful CI run on main for {sha}")
        return True, sha, "manual run; CI passed for this commit"
    raise Refused(f"unsupported event: {name}")


def release_tag(sha, today, runner=run):
    here = [t for t in runner("git", "tag", "--points-at", sha).split() if TAG_RE.match(t)]
    if here:
        return max(here, key=lambda t: tuple(map(int, TAG_RE.match(t).groups())))
    numbers = [int(m.group(3)) for m in map(TAG_RE.match, runner("git", "tag", "--list").split())
               if m and (int(m.group(1)), int(m.group(2))) == (today.year, today.month)]
    tag = f"v{today.year}.{today.month}.{max(numbers, default=0) + 1}"
    runner("git", "tag", tag, sha)
    runner("git", "push", "origin", f"refs/tags/{tag}")
    return tag


def main(argv, env=os.environ):
    command = argv[1] if len(argv) > 1 else ""
    try:
        if command == "gate":
            with open(env["GITHUB_EVENT_PATH"]) as f:
                deploy, sha, reason = gate(env, json.load(f))
            line = f"{'Deploying' if deploy else 'Not deploying'} {sha}: {reason}"
            print(line)
            with open(env["GITHUB_OUTPUT"], "a") as f:
                f.write(f"deploy={'true' if deploy else 'false'}\nsha={sha}\n")
            with open(env["GITHUB_STEP_SUMMARY"], "a") as f:
                f.write(line + "\n")
        elif command == "tip":
            if main_tip(env["GITHUB_REPOSITORY"]) != env["SHA"]:
                raise Refused("main has moved on; not releasing an older commit")
        elif command == "tag":
            print(release_tag(env["SHA"], datetime.datetime.now(datetime.timezone.utc)))
        else:
            print(__doc__)
            return 2
    except Refused as e:
        print(f"::error::{e}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
