#!/usr/bin/env python3
"""agy-acp-skills: wrap `agy acp` so Tianshu's `$` skill menu gets real skills.

`agy acp` advertises skills as bare slash commands (`alpha-search`), while Tianshu's
ACP registry only puts `$`-prefixed names into `provider.skills` (see
normalizeAcpRegistryCommands). DSH's bridge already emits `$name`. This proxy is a
stdio pass-through that rewrites `available_commands_update` so each skill that
exists under the Antigravity skill roots becomes `$name`.

Skill roots (user): ~/.gemini/config/skills, ~/.gemini/antigravity-cli/skills
Plus (optional): ~/.agents/skills — only if SKILL.md is present.

Arguments: whatever follows the wrapper's own name is handed to `agy acp` unchanged, so Tianshu's
launch flags (`--dangerously-skip-permissions`, a probe's `--app-data-dir`) reach agy.

Environment:
  AGY_BIN — default `agy` on PATH, or absolute path
  AGY_ACP_ARGS — extra args after `acp` (space-separated), put before the ones passed on the command line.
    Tianshu cannot see these. Flags that decide where agy keeps its data (`--gemini-dir`,
    `--app-data-dir`) or its permissions belong in the command arguments instead.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path

HOME = Path.home()
SKILL_ROOTS = [
    HOME / ".gemini" / "config" / "skills",
    HOME / ".gemini" / "antigravity-cli" / "skills",
    HOME / ".agents" / "skills",
]


def log(*a):
    print("[agy-acp-skills]", *a, file=sys.stderr, flush=True)


def skill_names() -> set[str]:
    out: set[str] = set()
    for root in SKILL_ROOTS:
        if not root.is_dir():
            continue
        try:
            names = os.listdir(root)
        except OSError:
            continue
        for name in names:
            if name.startswith("."):
                continue
            sm = root / name / "SKILL.md"
            if sm.is_file() or sm.is_symlink():
                out.add(name)
    return out


def rewrite_commands(commands, skills: set[str]):
    """Promote bare skill names to $name; leave true slash commands alone."""
    if not isinstance(commands, list):
        return commands
    out = []
    seen = set()
    for cmd in commands:
        if not isinstance(cmd, dict):
            out.append(cmd)
            continue
        name = cmd.get("name")
        if not isinstance(name, str) or not name:
            out.append(cmd)
            continue
        bare = name[1:] if name.startswith("$") else name
        if bare in skills:
            new_name = f"${bare}"
            key = new_name.lower()
            if key in seen:
                continue
            seen.add(key)
            rewritten = dict(cmd)
            rewritten["name"] = new_name
            out.append(rewritten)
        else:
            key = name.lower()
            if key in seen:
                continue
            seen.add(key)
            out.append(cmd)
    return out


def maybe_rewrite(msg: dict, skills: set[str]) -> dict:
    if msg.get("method") != "session/update":
        return msg
    params = msg.get("params")
    if not isinstance(params, dict):
        return msg
    upd = params.get("update")
    if not isinstance(upd, dict):
        return msg
    if upd.get("sessionUpdate") != "available_commands_update":
        return msg
    cmds = upd.get("availableCommands")
    if not isinstance(cmds, list):
        return msg
    new_cmds = rewrite_commands(cmds, skills)
    if new_cmds is cmds:
        return msg
    new_upd = dict(upd)
    new_upd["availableCommands"] = new_cmds
    new_params = dict(params)
    new_params["update"] = new_upd
    out = dict(msg)
    out["params"] = new_params
    n_skills = sum(1 for c in new_cmds if isinstance(c, dict) and str(c.get("name", "")).startswith("$"))
    log(f"rewrote available_commands: {n_skills} skills as $name")
    return out


def pump(src, dst, transform=None):
    for line in src:
        if not line:
            continue
        if transform is None:
            dst.write(line if line.endswith("\n") else line + "\n")
            dst.flush()
            continue
        raw = line.strip()
        if not raw:
            continue
        try:
            msg = json.loads(raw)
        except ValueError:
            dst.write(line if line.endswith("\n") else line + "\n")
            dst.flush()
            continue
        if isinstance(msg, dict):
            msg = transform(msg)
        data = json.dumps(msg, ensure_ascii=False)
        dst.write(data + "\n")
        dst.flush()


def main() -> int:
    agy = os.environ.get("AGY_BIN") or shutil.which("agy") or str(HOME / ".local" / "bin" / "agy")
    extra = [a for a in (os.environ.get("AGY_ACP_ARGS") or "").split() if a]
    cmd = [agy, "acp", *extra, *sys.argv[1:]]
    skills = skill_names()
    log(f"spawn {' '.join(cmd)}; skill dirs hold {len(skills)} names")
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=sys.stderr,
            text=True,
            bufsize=1,
        )
    except OSError as e:
        log("failed to spawn:", e)
        return 1
    assert proc.stdin and proc.stdout

    def transform_out(msg: dict) -> dict:
        return maybe_rewrite(msg, skills)

    t_out = threading.Thread(target=pump, args=(proc.stdout, sys.stdout, transform_out), daemon=True)
    t_out.start()
    try:
        pump(sys.stdin, proc.stdin, None)
    finally:
        try:
            proc.stdin.close()
        except OSError:
            pass
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
    return proc.returncode or 0


if __name__ == "__main__":
    raise SystemExit(main())
