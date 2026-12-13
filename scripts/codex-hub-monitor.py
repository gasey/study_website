#!/usr/bin/env python3
"""Live Health Indicator, Floating Status HUD & Desktop Notifier for Finna Codex Hub.

Connects read-only to http://127.0.0.1:8787/api/state without interrupting any active run:
  - Serves a sleek compact Live Status HUD at http://127.0.0.1:8788 with:
      * Pulsing status beacon (RUNNING WELL / COOLING DOWN / PUBLISHING / STALLED / ERROR)
      * Dynamic browser tab title & SVG favicon dot (visible from any pinned tab)
      * Live throughput sparkline (Qs/min), per-account cooldown countdowns, stream pulses,
        Oracle disk gauge, and streaming log tail
  - Sends Linux desktop notifications (notify-send) on atomic publishes, cooldown sleep/resume,
    and stalls/errors.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import socket
import subprocess
import threading
import time
import urllib.request
from collections import deque
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HUB_URL = os.environ.get("FINNA_HUB_URL", "http://127.0.0.1:8787")
MONITOR_HOST = "127.0.0.1"
MONITOR_PORT = int(os.environ.get("FINNA_MONITOR_PORT", "8788"))
NOTIFY_BIN = shutil.which("notify-send")
INHIBIT_BIN = shutil.which("systemd-inhibit")


def _find_codex_bin() -> str:
    found = shutil.which("codex")
    if found:
        return found
    for c in sorted((Path.home() / ".nvm/versions/node").glob("*/bin/codex"), reverse=True):
        if c.is_file():
            return str(c)
    return "codex"


CODEX_BIN = _find_codex_bin()
CODEX_HOMES = {
    "acct1": str(Path.home() / ".codex"),
    "acct2": str(Path.home() / ".codex-2"),
    "acct3": str(Path.home() / ".codex-3"),
}

state_lock = threading.Lock()
history_rate: deque[dict] = deque(maxlen=60)
_inhibit_proc: subprocess.Popen | None = None
usage_by_acct: dict[str, dict] = {}


def _query_one_account_usage(codex_home: str) -> dict | None:
    if not (Path(codex_home) / "auth.json").exists():
        return None
    env = os.environ.copy()
    env["CODEX_HOME"] = codex_home
    if "/" in CODEX_BIN:
        env["PATH"] = str(Path(CODEX_BIN).parent) + ":" + env.get("PATH", "")
    reqs = "\n".join(
        [
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "finna-monitor", "version": "1.0"}}}),
            json.dumps({"jsonrpc": "2.0", "method": "initialized", "params": {}}),
            json.dumps({"jsonrpc": "2.0", "id": 2, "method": "account/rateLimits/read", "params": {}}),
        ]
    ) + "\n"
    proc = None
    try:
        proc = subprocess.Popen(
            [CODEX_BIN, "--no-daemon", "app-server"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            env=env,
        )
        assert proc.stdin is not None and proc.stdout is not None
        proc.stdin.write(reqs)
        proc.stdin.flush()
        for _ in range(15):
            line = proc.stdout.readline()
            if not line:
                break
            try:
                msg = json.loads(line)
            except Exception:
                continue
            if msg.get("id") == 2:
                rl = (msg.get("result") or {}).get("rateLimits") or {}
                prim = rl.get("primary") or {}
                sec = rl.get("secondary") or {}
                p_reset = int(prim.get("resetsAt") or 0)
                s_reset = int(sec.get("resetsAt") or 0)
                return {
                    "allowed": bool((msg.get("result") or {}).get("ordinaryUsageAllowed", True)),
                    "five_hour_pct": round(float(prim.get("usedPercent") or 0.0), 1),
                    "five_hour_reset": datetime.fromtimestamp(p_reset).strftime("%-I:%M %p") if p_reset else "",
                    "weekly_pct": round(float(sec.get("usedPercent") or 0.0), 1),
                    "weekly_reset": datetime.fromtimestamp(s_reset).strftime("%b %-d") if s_reset else "",
                    "updated_at": datetime.now().strftime("%H:%M:%S"),
                }
    except Exception:
        return None
    finally:
        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=2)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
    return None


def usage_poller_loop():
    while True:
        snap: dict[str, dict] = {}
        for aid, home in CODEX_HOMES.items():
            u = _query_one_account_usage(home)
            if u:
                snap[aid] = u
        if snap:
            with state_lock:
                usage_by_acct.update(snap)
        time.sleep(60.0)
latest: dict = {
    "hub_ok": False,
    "awake_lock": False,
    "health": "connecting",  # running | publishing | cooldown | idle | stalled | error | offline
    "health_label": "Connecting to Hub…",
    "health_detail": "",
    "last_ok_ts": 0.0,
    "last_progress_ts": time.monotonic(),
    "last_solved": None,
    "last_published": None,
    "last_notify": "",
    "raw": None,
}


def set_awake_lock(should_hold: bool) -> bool:
    """Hold a systemd-inhibit idle+sleep lock while solving/publishing/cooling down so the PC never suspends."""
    global _inhibit_proc
    if not INHIBIT_BIN:
        return False
    alive = _inhibit_proc is not None and _inhibit_proc.poll() is None
    if should_hold and not alive:
        try:
            _inhibit_proc = subprocess.Popen(
                [
                    INHIBIT_BIN,
                    "--what=idle:sleep",
                    "--mode=block",
                    "--who=Finna Codex Hub",
                    "--why=Autonomous Codex solving and live Finna bank sync",
                    "python3",
                    "-c",
                    "import signal; signal.pause()",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return True
        except Exception:
            _inhibit_proc = None
            return False
    if not should_hold and alive:
        try:
            _inhibit_proc.terminate()
            _inhibit_proc.wait(timeout=3)
        except Exception:
            pass
        _inhibit_proc = None
        return False
    return alive


def send_desktop_notify(title: str, body: str, urgency: str = "normal"):
    if not NOTIFY_BIN:
        return
    env = os.environ.copy()
    env.setdefault("DISPLAY", ":1")
    try:
        subprocess.run(
            [NOTIFY_BIN, "-u", urgency, "-a", "Finna Codex Hub", title, body],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
    except Exception:
        pass


LANE_BACKLOG_KEY = {
    "missing-explanation": "missing_explanation",
    "classify": "missing_classification",
    "missing": "missing_answer",
    "needs-review": "needs_review",
    "official-audit": "official_key",
}


def poller_loop(lane: str, notify_enabled: bool):
    prev_pub_total: int | None = None
    prev_health: str | None = None
    prev_solved: int | None = None
    prev_lane: str = lane
    active_lane: str = lane
    consecutive_errors = 0
    last_progress_ts = time.monotonic()
    last_stall_alert_ts = 0.0

    while True:
        try:
            url = f"{HUB_URL}/api/state?lane={active_lane}"
            with urllib.request.urlopen(url, timeout=25) as resp:
                data = json.loads(resp.read().decode("utf-8"))

            consecutive_errors = 0
            now = time.monotonic()
            orch = data.get("orchestrator") or {}
            orch_lane = str(orch.get("lane") or active_lane)
            orch_status = str(orch.get("status") or "idle")
            if orch_status == "running" and orch_lane and orch_lane != active_lane:
                active_lane = orch_lane
                # Re-fetch immediately so ledger counts & backlog match the new active lane
                with urllib.request.urlopen(f"{HUB_URL}/api/state?lane={active_lane}", timeout=25) as resp2:
                    data = json.loads(resp2.read().decode("utf-8"))
                orch = data.get("orchestrator") or {}
                prev_pub_total = None

            pub = data.get("publish_state") or {}
            accts = data.get("accounts") or []
            ledger = (data.get("ledger") or {}).get("counts") or {}
            ov = data.get("overview") or {}
            ov_counts = ov.get("counts") or {}
            backlog_key = LANE_BACKLOG_KEY.get(active_lane, "missing_explanation")
            backlog = int(ov_counts.get(backlog_key, 0) or 0)

            solved = int(orch.get("session_solved") or 0)
            pub_total = int(ledger.get("published") or 0)
            rate = float(orch.get("qs_per_min") or 0.0)
            pub_status = str(pub.get("status") or "idle")

            if prev_solved is None or solved != prev_solved or (prev_pub_total is not None and pub_total != prev_pub_total):
                last_progress_ts = now

            active_accts = [a for a in accts if a.get("logged_in") and int(a.get("cooldown_seconds") or 0) == 0]
            cooling_accts = [a for a in accts if a.get("logged_in") and int(a.get("cooldown_seconds") or 0) > 0]
            min_cd = min((int(a["cooldown_seconds"]) for a in cooling_accts), default=0)
            running_workers = [w for w in (orch.get("workers") or {}).values() if w.get("status") == "running"]

            idle_for = int(now - last_progress_ts)
            if pub_status == "running":
                health = "publishing"
                label = "PUBLISHING TO ORACLE"
                detail = pub.get("message") or "Running atomic sync-bank.sh…"
            elif orch_status == "running":
                if not active_accts and cooling_accts:
                    health = "cooldown"
                    label = "COOLING DOWN · AUTO-RESUME ON"
                    detail = f"All {len(cooling_accts)} accounts waiting for limit reset · next check in {min_cd // 60}m {min_cd % 60}s"
                elif idle_for > 360 and running_workers:
                    health = "stalled"
                    label = "POSSIBLE STALL"
                    detail = f"No new completions for {idle_for // 60}m {idle_for % 60}s ({len(running_workers)} active streams)"
                else:
                    health = "running"
                    label = "RUNNING WELL"
                    detail = f"{len(running_workers)} active stream(s) · {len(active_accts)}/{len(accts)} accounts live · {rate:.1f} Qs/min"
            elif orch_status in ("error", "paused_limit"):
                health = "error"
                label = "PAUSED / NEEDS ATTENTION"
                detail = orch.get("error") or f"Status: {orch_status}"
            else:
                health = "idle"
                label = "READY / IDLE"
                detail = f"{ledger.get('ready', 0)} ready · {pub_total} published · {backlog:,} remaining"

            history_rate.append(
                {
                    "t": datetime.now().strftime("%H:%M:%S"),
                    "rate": round(rate, 1),
                    "solved": solved,
                    "published": pub_total,
                }
            )

            # Desktop notifications on meaningful milestones
            notify_msg = ""
            if notify_enabled:
                if active_lane != prev_lane:
                    notify_msg = f"Auto-advanced lane: {prev_lane} → {active_lane} ({backlog:,} remaining)"
                    send_desktop_notify("Finna Hub · Lane Auto-Advanced 🚀", notify_msg, "normal")
                elif prev_pub_total is not None and pub_total > prev_pub_total:
                    delta = pub_total - prev_pub_total
                    item_word = "tags" if active_lane == "classify" else "explanations"
                    notify_msg = f"+{delta} {item_word} published live (Total: {pub_total:,} · Remaining: {backlog:,})"
                    send_desktop_notify("Finna Hub · Atomic Publish ✓", notify_msg, "normal")
                elif prev_health is not None and health != prev_health:
                    if health == "cooldown":
                        notify_msg = f"All accounts hit limit — sleeping & auto-resuming in ~{max(1, min_cd // 60)}m."
                        send_desktop_notify("Finna Hub · Cooldown Sleep", notify_msg, "low")
                    elif prev_health == "cooldown" and health == "running":
                        notify_msg = f"Accounts reset! Resumed solving ({len(running_workers)} streams active)."
                        send_desktop_notify("Finna Hub · Resumed ⚡", notify_msg, "normal")
                    elif health == "error":
                        notify_msg = detail
                        send_desktop_notify("Finna Hub · Needs Attention", notify_msg, "critical")
                elif health == "stalled" and (now - last_stall_alert_ts) > 600:
                    last_stall_alert_ts = now
                    notify_msg = detail
                    send_desktop_notify("Finna Hub · Possible Stall", notify_msg, "critical")

            awake_active = set_awake_lock(health in ("running", "publishing", "cooldown", "stalled"))

            with state_lock:
                latest.update(
                    {
                        "hub_ok": True,
                        "awake_lock": awake_active,
                        "active_lane": active_lane,
                        "backlog": backlog,
                        "health": health,
                        "health_label": label,
                        "health_detail": detail,
                        "last_ok_ts": time.time(),
                        "last_progress_age": idle_for,
                        "last_solved": solved,
                        "last_published": pub_total,
                        "last_notify": notify_msg or latest.get("last_notify", ""),
                        "raw": data,
                    }
                )

            prev_pub_total = pub_total
            prev_solved = solved
            prev_health = health
            prev_lane = active_lane
        except Exception as exc:
            consecutive_errors += 1
            # Distinguish a slow Oracle SSH overview refresh from a genuinely dead Hub process:
            # require 3 consecutive failures (or immediate failure only if TCP port 8787 is actually refused twice).
            port_alive = False
            try:
                with socket.create_connection(("127.0.0.1", 8787), timeout=1.0):
                    port_alive = True
            except OSError:
                port_alive = False

            if port_alive and consecutive_errors < 4:
                # Hub is still alive and just busy refreshing Oracle overview — keep awake lock & don't false-alarm!
                time.sleep(3.0)
                continue
            if not port_alive and consecutive_errors < 2:
                time.sleep(3.0)
                continue

            set_awake_lock(False)
            with state_lock:
                latest.update(
                    {
                        "hub_ok": False,
                        "awake_lock": False,
                        "health": "offline",
                        "health_label": "HUB UNREACHABLE",
                        "health_detail": str(exc),
                    }
                )
            if notify_enabled and prev_health not in (None, "offline"):
                send_desktop_notify("Finna Hub · Offline", f"Cannot reach {HUB_URL}: {exc}", "critical")
            prev_health = "offline"

        time.sleep(3.0)


HUD_HTML = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Finna Live Monitor</title>
<link id="fav" rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='8' cy='8' r='7' fill='%23248046'/></svg>">
<style>
  :root {
    --bg: #171512; --card: #221F1B; --panel: #2B2721; --ink: #F5F0E6;
    --muted: #A99F8E; --line: #3B352C; --gold: #FFC83D;
    --green: #2ECC71; --amber: #F5A623; --red: #E74C3C; --blue: #4EA1FF;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 13.5px; padding: 14px; }
  .wrap { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
  .hero { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .beacon-row { display: flex; align-items: center; gap: 12px; }
  .beacon { width: 16px; height: 16px; border-radius: 50%; position: relative; flex-shrink: 0; }
  .beacon.running { background: var(--green); box-shadow: 0 0 0 0 rgba(46,204,113,0.7); animation: pulseGreen 1.8s infinite; }
  .beacon.publishing { background: var(--blue); box-shadow: 0 0 0 0 rgba(78,161,255,0.7); animation: pulseBlue 1.4s infinite; }
  .beacon.cooldown { background: var(--amber); animation: pulseAmber 2.4s infinite; }
  .beacon.idle { background: var(--muted); }
  .beacon.stalled, .beacon.error, .beacon.offline { background: var(--red); animation: pulseRed 1.2s infinite; }
  @keyframes pulseGreen { 0%{box-shadow:0 0 0 0 rgba(46,204,113,.7)} 70%{box-shadow:0 0 0 12px rgba(46,204,113,0)} 100%{box-shadow:0 0 0 0 rgba(46,204,113,0)} }
  @keyframes pulseBlue { 0%{box-shadow:0 0 0 0 rgba(78,161,255,.7)} 70%{box-shadow:0 0 0 12px rgba(78,161,255,0)} 100%{box-shadow:0 0 0 0 rgba(78,161,255,0)} }
  @keyframes pulseAmber { 0%{box-shadow:0 0 0 0 rgba(245,166,35,.6)} 70%{box-shadow:0 0 0 10px rgba(245,166,35,0)} 100%{box-shadow:0 0 0 0 rgba(245,166,35,0)} }
  @keyframes pulseRed { 0%{box-shadow:0 0 0 0 rgba(231,76,60,.8)} 70%{box-shadow:0 0 0 12px rgba(231,76,60,0)} 100%{box-shadow:0 0 0 0 rgba(231,76,60,0)} }
  .title { font-size: 16px; font-weight: 800; letter-spacing: 0.01em; }
  .sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
  @media (max-width: 640px) { .kpis { grid-template-columns: repeat(2, 1fr); } }
  .kpi { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 11px 13px; }
  .kpi .lbl { font-family: monospace; font-size: 10.5px; text-transform: uppercase; color: var(--muted); }
  .kpi .val { font-size: 21px; font-weight: 800; margin-top: 3px; color: var(--ink); }
  .kpi .val.gold { color: var(--gold); }
  .kpi .val.green { color: var(--green); }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; }
  .eyebrow { font-family: monospace; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin-bottom: 8px; display: flex; justify-content: space-between; }
  .streams { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  @media (max-width: 640px) { .streams { grid-template-columns: 1fr; } }
  .slot { background: var(--panel); border: 1px solid var(--line); border-radius: 9px; padding: 8px 10px; display: flex; justify-content: space-between; align-items: center; gap: 6px; }
  .acct-card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 9px 11px; display: flex; flex-direction: column; gap: 6px; }
  .u-row { display: flex; justify-content: space-between; font-family: monospace; font-size: 10.5px; color: var(--muted); }
  .u-bar { height: 6px; background: #181512; border-radius: 999px; overflow: hidden; }
  .u-fill { height: 100%; border-radius: 999px; transition: width 0.3s; }
  .pill { font-family: monospace; font-size: 10.5px; font-weight: 700; padding: 2px 8px; border-radius: 999px; text-transform: uppercase; }
  .pill.ok { background: rgba(46,204,113,.16); color: var(--green); }
  .pill.warn { background: rgba(245,166,35,.16); color: var(--amber); }
  .pill.bad { background: rgba(231,76,60,.18); color: var(--red); }
  .pill.info { background: rgba(78,161,255,.16); color: var(--blue); }
  .logs { background: #100E0C; border: 1px solid var(--line); border-radius: 8px; padding: 9px 10px; font-family: monospace; font-size: 11.5px; color: #DFD6C7; max-height: 180px; overflow: auto; white-space: pre-wrap; line-height: 1.45; }
  a.btn { color: var(--gold); text-decoration: none; font-weight: 700; font-size: 12px; border: 1px solid var(--line); padding: 6px 10px; border-radius: 8px; background: var(--panel); }
  .spark { width: 100%; height: 48px; display: block; }
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <div class="beacon-row">
      <div id="beacon" class="beacon idle"></div>
      <div>
        <div id="healthLabel" class="title">Connecting…</div>
        <div id="healthDetail" class="sub">Checking http://127.0.0.1:8787</div>
      </div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <span id="lanePill" class="pill info">lane: …</span>
      <span id="awakePill" class="pill info">awake: stand-by</span>
      <span id="hbAge" class="pill info">heartbeat …</span>
      <a class="btn" href="http://127.0.0.1:8787" target="_blank">Open Full Hub ↗</a>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="lbl">Speed</div><div id="kSpeed" class="val gold">0/m</div><div id="kEta" class="sub">ETA —</div></div>
    <div class="kpi"><div class="lbl">Session Solved</div><div id="kSolved" class="val">0</div><div id="kWave" class="sub">Wave 0</div></div>
    <div class="kpi"><div class="lbl">Published Live</div><div id="kPub" class="val green">0</div><div id="kReady" class="sub">0 ready</div></div>
    <div class="kpi"><div class="lbl">Remaining</div><div id="kRem" class="val">—</div><div id="kDisk" class="sub">Oracle: —</div></div>
  </div>

  <div class="card">
    <div class="eyebrow"><span>3 ChatGPT Accounts &amp; Parallel Streams</span><span id="streamSummary">—</span></div>
    <div id="acctsRow" class="streams" style="margin-bottom:8px;"></div>
    <div id="workersRow" class="streams"></div>
  </div>

  <div class="card">
    <div class="eyebrow"><span>Live Throughput Trend (Qs/min)</span><span id="progressAge">—</span></div>
    <svg id="spark" class="spark" viewBox="0 0 600 48" preserveAspectRatio="none"></svg>
  </div>

  <div class="card">
    <div class="eyebrow"><span>Live Activity Feed</span><span id="pubBannerTxt">Idle</span></div>
    <div id="logs" class="logs">Waiting for logs…</div>
  </div>
</div>

<script>
const COLORS = { running:'#2ECC71', publishing:'#4EA1FF', cooldown:'#F5A623', idle:'#A99F8E', stalled:'#E74C3C', error:'#E74C3C', offline:'#E74C3C' };
const DOTS = { running:'🟢', publishing:'🔵', cooldown:'🟡', idle:'⚪', stalled:'🔴', error:'🔴', offline:'🔴' };

function setFavicon(color) {
  document.getElementById('fav').href =
    `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='8' cy='8' r='7' fill='${encodeURIComponent(color)}'/></svg>`;
}

function fmtCd(s) {
  if (!s || s <= 0) return 'LIVE';
  const m = Math.floor(s / 60), r = s % 60;
  return `CD ${m}m ${String(r).padStart(2,'0')}s`;
}

async function tick() {
  try {
    const res = await fetch('/api/monitor');
    const m = await res.json();
    const raw = m.raw || {};
    const o = raw.orchestrator || {};
    const L = (raw.ledger && raw.ledger.counts) || {};
    const ov = raw.overview || {};
    const ps = raw.publish_state || {};
    const activeLane = m.active_lane || o.lane || 'missing-explanation';
    const rem = typeof m.backlog === 'number' ? m.backlog : ((ov.counts && ov.counts.missing_explanation) ?? '—');

    const h = m.health || 'idle';
    document.getElementById('beacon').className = 'beacon ' + h;
    document.getElementById('healthLabel').textContent = m.health_label || h;
    document.getElementById('healthDetail').textContent = m.health_detail || '';
    const lp = document.getElementById('lanePill');
    if (lp) lp.textContent = activeLane === 'classify' ? 'lane: Tags (classify)' : `lane: ${activeLane}`;
    const age = m.last_ok_ts ? Math.max(0, Math.round(Date.now()/1000 - m.last_ok_ts)) : 99;
    const hb = document.getElementById('hbAge');
    hb.textContent = m.hub_ok ? `heartbeat ${age}s ago` : 'offline';
    hb.className = 'pill ' + (m.hub_ok && age < 10 ? 'ok' : 'bad');
    const aw = document.getElementById('awakePill');
    aw.textContent = m.awake_lock ? '⚡ awake lock ON' : 'awake: auto';
    aw.className = 'pill ' + (m.awake_lock ? 'ok' : 'info');

    const rate = Number(o.qs_per_min || 0).toFixed(1);
    document.getElementById('kSpeed').textContent = `${rate}/m`;
    const eta = o.eta_minutes;
    document.getElementById('kEta').textContent = eta > 0 ? (eta >= 90 ? `ETA ~${(eta/60).toFixed(1)}h` : `ETA ~${eta}m`) : 'ETA —';
    document.getElementById('kSolved').textContent = (o.session_solved || 0).toLocaleString('en-IN');
    document.getElementById('kWave').textContent = `Wave ${o.wave || 0} · ${L.claimed || 0} in flight`;
    document.getElementById('kPub').textContent = (L.published || 0).toLocaleString('en-IN');
    document.getElementById('kReady').textContent = `${L.ready || 0} ready · ${L.needs_eyes || 0} eyes`;
    document.getElementById('kRem').textContent = typeof rem === 'number' ? rem.toLocaleString('en-IN') : rem;
    document.getElementById('kDisk').textContent = `Oracle free: ${ov.free_disk || '?'}`;

    document.title = `${DOTS[h] || '⚪'} ${rate}/m · ${L.published || 0} pub · Finna Live`;
    setFavicon(COLORS[h] || '#A99F8E');

    const accts = raw.accounts || [];
    const usageMap = m.usage || {};
    const barColor = p => p >= 95 ? '#E74C3C' : p >= 70 ? '#F5A623' : '#2ECC71';
    document.getElementById('acctsRow').innerHTML = accts.map(a => {
      const cd = a.cooldown_seconds || 0;
      const u = usageMap[a.id];
      const cls = !a.logged_in || a.duplicate_of ? 'bad' : cd > 0 ? 'warn' : 'ok';
      const pillTxt = !a.logged_in ? 'OUT' : a.duplicate_of ? 'DUP' : (cd > 0 && a.reset_label ? a.reset_label : fmtCd(cd));
      const usageHtml = u ? `
        <div>
          <div class="u-row"><span>5h window: <strong style="color:var(--ink)">${u.five_hour_pct}%</strong></span><span>${u.five_hour_reset ? 'resets ' + esc(u.five_hour_reset) : ''}</span></div>
          <div class="u-bar"><div class="u-fill" style="width:${Math.min(100, u.five_hour_pct)}%;background:${barColor(u.five_hour_pct)};"></div></div>
        </div>
        <div>
          <div class="u-row"><span>Weekly: <strong style="color:var(--ink)">${u.weekly_pct}%</strong></span><span>${u.weekly_reset ? 'resets ' + esc(u.weekly_reset) : ''}</span></div>
          <div class="u-bar"><div class="u-fill" style="width:${Math.min(100, u.weekly_pct)}%;background:${barColor(u.weekly_pct)};"></div></div>
        </div>
      ` : `<div class="u-row"><span>Usage: loading…</span></div>`;
      return `<div class="acct-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <span style="font-weight:700;font-size:12px;">${esc(a.label.replace('Account ', ''))}</span>
          <span class="pill ${cls}">${esc(pillTxt)}</span>
        </div>
        ${usageHtml}
      </div>`;
    }).join('');

    const workers = Object.values(o.workers || {});
    const activeW = workers.filter(w => w.status === 'running').length;
    document.getElementById('streamSummary').textContent = `${activeW}/${workers.length} streams running`;
    document.getElementById('workersRow').innerHTML = workers.map(w => {
      const cls = w.status === 'running' ? 'info' : w.status === 'done' ? 'ok' : w.status === 'cooldown' ? 'warn' : 'bad';
      return `<div class="slot">
        <span style="font-size:11.5px;color:var(--muted);">${esc(w.slot_id || w.label)}</span>
        <span class="pill ${cls}">${w.status} ${w.solved}/${w.assigned}</span>
      </div>`;
    }).join('');

    const pa = m.last_progress_age || 0;
    document.getElementById('progressAge').textContent = `Last completion ${pa < 60 ? pa + 's' : Math.floor(pa/60) + 'm ' + (pa%60) + 's'} ago`;
    document.getElementById('pubBannerTxt').textContent = ps.status === 'running' ? (ps.message || 'Publishing…') : (ps.message || 'Auto-publish armed');

    const pts = m.history || [];
    const svg = document.getElementById('spark');
    if (pts.length >= 2) {
      const maxR = Math.max(10, ...pts.map(p => p.rate));
      const coords = pts.map((p, i) => {
        const x = (i / (pts.length - 1)) * 600;
        const y = 44 - (p.rate / maxR) * 38;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      svg.innerHTML = `<polyline fill="none" stroke="${COLORS[h] || '#FFC83D'}" stroke-width="2.5" points="${coords}" />`;
    }

    const logEl = document.getElementById('logs');
    logEl.textContent = (o.logs || []).slice(-18).join('\n') || 'Waiting for logs…';
    logEl.scrollTop = logEl.scrollHeight;
  } catch (e) {
    document.getElementById('beacon').className = 'beacon offline';
    document.getElementById('healthLabel').textContent = 'MONITOR OFFLINE';
  }
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
tick();
setInterval(tick, 2500);
</script>
</body>
</html>
"""


class MonitorHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def do_GET(self):
        if self.path in ("/", "/index.html"):
            raw = HUD_HTML.encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        if self.path == "/api/monitor":
            with state_lock:
                payload = {**latest, "usage": dict(usage_by_acct), "history": list(history_rate)}
            raw = json.dumps(payload, default=str).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        self.send_response(HTTPStatus.NOT_FOUND)
        self.end_headers()


def main():
    parser = argparse.ArgumentParser(description="Finna Codex Hub Live Monitor & Desktop Notifier")
    parser.add_argument("--lane", default="missing-explanation")
    parser.add_argument("--port", type=int, default=MONITOR_PORT)
    parser.add_argument("--no-notify", action="store_true")
    args = parser.parse_args()

    try:
        with socket.create_connection((MONITOR_HOST, args.port), timeout=0.3):
            print(f"Finna Live Monitor already running at http://{MONITOR_HOST}:{args.port}")
            return
    except OSError:
        pass

    threading.Thread(target=poller_loop, args=(args.lane, not args.no_notify), daemon=True).start()
    threading.Thread(target=usage_poller_loop, daemon=True).start()
    if not args.no_notify:
        send_desktop_notify("Finna Live Monitor Active", f"Watching {HUB_URL} · HUD at http://{MONITOR_HOST}:{args.port}", "low")

    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer((MONITOR_HOST, args.port), MonitorHandler)
    print(f"Finna Live Monitor HUD running at http://{MONITOR_HOST}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        set_awake_lock(False)


if __name__ == "__main__":
    main()
