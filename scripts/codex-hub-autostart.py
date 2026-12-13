#!/usr/bin/env python3
"""Auto-start & screen-unlock watcher for Finna Autonomous 3-Account Codex Hub.

Designed for Pop!_OS COSMIC / GNOME / systemd user sessions:
  - On login / boot: ensures Finna Hub (8787), Live Monitor HUD (8788), and
    Overall Max Explanations Auto-Pilot are all running.
  - On every computer unlock (systemd-logind LockedHint yes -> no): ensures both
    services are up, resumes Overall Max Auto-Pilot if not already running, and
    shows a concise desktop notification.
  - Safe with existing instances: never kills or duplicates a running Hub/Monitor.
  - Pause autostart anytime with:
      touch ~/.local/share/finna-codex-hub/autostart.disabled
"""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from datetime import datetime
from pathlib import Path

HUB_BIN = Path("/home/hruaia/workspace/projects/personal/finna/dist/finna-codex-hub")
HUB_SCRIPT = Path("/home/hruaia/workspace/projects/personal/finna/scripts/codex-solver-hub.py")
MONITOR_SCRIPT = Path("/home/hruaia/workspace/projects/personal/finna/scripts/codex-hub-monitor.py")
STATE_DIR = Path.home() / ".local/share/finna-codex-hub"
DISABLE_FLAG = STATE_DIR / "autostart.disabled"
LOG_PATH = STATE_DIR / "autostart.log"
HUB_URL = "http://127.0.0.1:8787"
MONITOR_URL = "http://127.0.0.1:8788"
NOTIFY_BIN = shutil.which("notify-send")

DEFAULT_MAX_PAYLOAD = {
    "lane": "missing-explanation",
    "mode": "autopilot",
    "target_count": 0,
    "per_account": 33,
    "concurrency": 3,
    "auto_wait_cooldowns": True,
    "auto_advance_lane": True,
    "subject_id": "",
    "paper_id": "",
    "model": "auto",
    "effort": "auto",
    "custom_note": "",
    "include_held": False,
    "release_holds": False,
    "accounts": ["acct1", "acct2", "acct3"],
}


def log(msg: str):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    line = f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] {msg}\n"
    try:
        with LOG_PATH.open("a") as f:
            f.write(line)
    except Exception:
        pass
    print(line, end="", flush=True)


def notify(title: str, body: str):
    if not NOTIFY_BIN:
        return
    env = os.environ.copy()
    env.setdefault("DISPLAY", ":1")
    try:
        subprocess.run(
            [NOTIFY_BIN, "-u", "low", "-a", "Finna Codex Hub", title, body],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
    except Exception:
        pass


def port_open(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False


def ensure_hub_and_monitor(trigger: str):
    if DISABLE_FLAG.exists():
        log(f"Skipping ({trigger}): {DISABLE_FLAG} exists.")
        return

    env = os.environ.copy()
    nvm_node = Path.home() / ".nvm/versions/node/v20.20.2/bin"
    if nvm_node.is_dir() and str(nvm_node) not in env.get("PATH", ""):
        env["PATH"] = f"{nvm_node}:{env.get('PATH', '')}"

    if not port_open(8787):
        cmd = [str(HUB_BIN), "--no-browser"] if HUB_BIN.is_file() else ["python3", str(HUB_SCRIPT), "--no-browser"]
        log(f"Launching Finna Codex Hub ({trigger}): {' '.join(cmd)}")
        subprocess.Popen(
            cmd,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        for _ in range(30):
            if port_open(8787):
                break
            time.sleep(0.5)

    if not port_open(8788) and MONITOR_SCRIPT.is_file():
        log(f"Launching Live Monitor HUD ({trigger})")
        subprocess.Popen(
            ["python3", str(MONITOR_SCRIPT)],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )

    if not port_open(8787):
        log(f"Hub port 8787 did not open after {trigger}.")
        return

    try:
        with urllib.request.urlopen(f"{HUB_URL}/api/state?lane=missing-explanation", timeout=15) as resp:
            state = json.loads(resp.read().decode("utf-8"))
        orch = state.get("orchestrator") or {}
        status = orch.get("status")
        pub_total = ((state.get("ledger") or {}).get("counts") or {}).get("published", 0)
        ov_counts = (state.get("overview") or {}).get("counts") or {}
        rem_expl = int(ov_counts.get("missing_explanation", 0) or 0)
        rem_cls = int(ov_counts.get("missing_classification", 0) or 0)

        if status == "running":
            active_lane = orch.get("lane") or "missing-explanation"
            log(f"Hub already running ({trigger}, lane={active_lane}) — {pub_total} published, {rem_expl} expl / {rem_cls} tags remaining.")
            if trigger == "unlock":
                notify("Finna Hub Running ✓", f"Active on 8787 ({active_lane}) · {pub_total:,} published · HUD: {MONITOR_URL}")
            return

        payload = dict(DEFAULT_MAX_PAYLOAD)
        recovery_enabled = (STATE_DIR / 'recovery-enabled.json').exists()
        if rem_expl == 0:
            if rem_cls > 0:
                payload["lane"] = "classify"
            else:
                log("No remaining missing explanations or tags — leaving Hub idle.")
                return

        req = urllib.request.Request(
            f"{HUB_URL}/api/recover" if recovery_enabled else f"{HUB_URL}/api/start",
            data=json.dumps(payload).encode("utf-8"),
            headers={"content-type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            res = json.loads(resp.read().decode("utf-8"))
        log(f"Auto-started {'recovery' if recovery_enabled else 'Overall Max'} ({payload['lane']}, {trigger}): {res}")
        notify("Finna Hub Auto-Started ⚡", f"Overall Max ({payload['lane']}) active · Live HUD: {MONITOR_URL}")
    except Exception as exc:
        log(f"Error ensuring Auto-Pilot ({trigger}): {exc}")


def is_session_locked() -> bool | None:
    """Query systemd-logind for active graphical session lock state (works on COSMIC Wayland & GNOME)."""
    try:
        out = subprocess.run(
            ["loginctl", "list-sessions", "--no-legend"],
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout.strip().splitlines()
        user = os.environ.get("USER", "")
        sessions = []
        for line in out:
            parts = line.split()
            if len(parts) >= 3 and (not user or parts[2] == user):
                sessions.append(parts[0])
        if not sessions:
            return None
        for sid in sessions:
            info = subprocess.run(
                ["loginctl", "show-session", sid, "-p", "Active", "-p", "LockedHint"],
                capture_output=True,
                text=True,
                timeout=5,
            ).stdout
            if "Active=yes" in info:
                return "LockedHint=yes" in info
        # Fallback to first user session
        info = subprocess.run(
            ["loginctl", "show-session", sessions[0], "-p", "LockedHint"],
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout
        return "LockedHint=yes" in info
    except Exception:
        return None


def main():
    log("Finna Auto-Start & Unlock Watcher started.")
    # Give network/SSH a moment on fresh boot before checking Oracle
    if not port_open(8787):
        time.sleep(5)
    ensure_hub_and_monitor("login/start")

    was_locked = is_session_locked()
    while True:
        time.sleep(3.0)
        locked = is_session_locked()
        if locked is False and was_locked is True:
            log("Screen unlock detected — ensuring Hub, Monitor & Overall Max run.")
            time.sleep(2.0)
            ensure_hub_and_monitor("unlock")
        if locked is not None:
            was_locked = locked


if __name__ == "__main__":
    main()
