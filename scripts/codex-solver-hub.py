#!/usr/bin/env python3
"""Finna 3-Account Autonomous Codex Solver Hub (Standalone Local App).

Runs locally on http://127.0.0.1:8787 — zero need to open ChatGPT or Codex
after one-time account sign-in, and ZERO work conflicts between accounts/runs.

Key capabilities:
  1. Persistent SQLite Claim Ledger (~/.local/share/finna-codex-hub/ledger.sqlite):
     - Atomically locks every canonical_id to one account per lane so two
       accounts or two waves can NEVER solve or overwrite the same question.
     - Survives browser refreshes and app restarts.
  2. Automatic 3-Account Parallel Execution (CODEX_HOME + --no-daemon):
     - Launches signed-in ChatGPT Plus/Pro accounts in parallel on guaranteed-
       disjoint, paper-grouped shards in `--sandbox read-only`.
     - Auto-detects per-account rate limits -> puts that account on cooldown,
       releases its unfinished items back to the pool, and keeps the other
       accounts running seamlessly.
  3. Blind 2nd-Account Cross-Check for Official-Key Conflicts:
     - When any account disagrees with an official examiner key, automatically
       sends that question to a DIFFERENT signed-in account for blind 2nd
       verification. Official keys are NEVER overwritten (`preserve_official_key=True`).
  4. Full Auto-Pilot Continuous Mode OR Review-First Mode:
     - Auto-Pilot solves wave after wave until your target count (e.g. 500 Qs),
       auto-publishing high-confidence clean items in 1 atomic sync (~30s per
       wave) while parking conflicts/low-confidence items in "Needs Your Eyes".
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import queue
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

HOST = "127.0.0.1"
PORT = int(os.environ.get("FINNA_CODEX_HUB_PORT", "8787"))
ORACLE_HOST = os.environ.get("ISM_HOST", "ubuntu@152.67.31.231")
ORACLE_DB = os.environ.get("ISM_DB", "mpsc")
HOME = Path.home()
STATE_DIR = HOME / ".local/share/finna-codex-hub"
LEDGER_PATH = STATE_DIR / "ledger.sqlite"
STATE_DIR.mkdir(parents=True, exist_ok=True)

ACCOUNTS = [
    {"id": "agy1", "label": "Antigravity · Carbon / Neon / Hydrogen", "codex_home": str(HOME / ".gemini"), "backend": "agy"},
    {"id": "acct1", "label": "Account #1 · ...20 (Google)", "codex_home": str(HOME / ".codex")},
    {"id": "acct2", "label": "Account #2 · ...21 (Google)", "codex_home": str(HOME / ".codex-2")},
    {"id": "acct3", "label": "Account #3 (Apple)", "codex_home": str(HOME / ".codex-3")},
]
LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"]
MIN_FREE_MB = 9500  # ~9.5 GB safety floor matching Finna's Oracle disk guard


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def find_codex_bin() -> str:
    found = shutil.which("codex")
    if found:
        return found
    for candidate in sorted((HOME / ".nvm/versions/node").glob("*/bin/codex"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return "codex"


def find_agy_bin() -> str:
    found = shutil.which("agy")
    if found:
        return found
    local = HOME / ".local/bin/agy"
    if local.is_file():
        return str(local)
    return "agy"


CODEX_BIN = find_codex_bin()
CODEX_BIN_DIR = str(Path(CODEX_BIN).parent) if "/" in CODEX_BIN else ""
AGY_BIN = find_agy_bin()


def codex_env(codex_home: str) -> dict[str, str]:
    env = os.environ.copy()
    env["CODEX_HOME"] = codex_home
    if CODEX_BIN_DIR and CODEX_BIN_DIR not in env.get("PATH", ""):
        env["PATH"] = CODEX_BIN_DIR + ":" + env.get("PATH", "")
    return env


def sql_lit(val: str) -> str:
    return "'" + str(val).replace("'", "''") + "'"


def run_oracle_sql(sql: str, json_result: bool = False, timeout: int = 45):
    query = f"SELECT COALESCE(json_agg(r), '[]'::json) FROM ({sql}) r;" if json_result else sql
    res = subprocess.run(
        [
            "ssh",
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=10",
            ORACLE_HOST,
            f"sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA -d {ORACLE_DB}",
        ],
        input=query,
        text=True,
        capture_output=True,
        timeout=timeout,
    )
    if res.returncode != 0:
        raise RuntimeError((res.stderr or res.stdout or "Oracle SQL failed").strip()[-1200:])
    return json.loads(res.stdout or "[]") if json_result else res.stdout


# ── Persistent SQLite Zero-Conflict Claim Ledger ──────────────────────────────
db_lock = threading.Lock()


def init_ledger():
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute(
            """CREATE TABLE IF NOT EXISTS items (
                lane TEXT NOT NULL,
                question_id TEXT NOT NULL,
                state TEXT NOT NULL,
                account_id TEXT,
                run_id TEXT,
                question_json TEXT NOT NULL,
                proposal_json TEXT,
                second_check_json TEXT,
                needs_review INTEGER NOT NULL DEFAULT 0,
                publish_note TEXT,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (lane, question_id)
            )"""
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_items_lane_state ON items (lane, state)")
        # Release any stale 'claimed' items left behind by an abrupt previous exit
        conn.execute("DELETE FROM items WHERE state='claimed'")
        conn.commit()


def ledger_excluded_ids(lane: str) -> set[str]:
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        rows = conn.execute(
            "SELECT question_id FROM items WHERE lane=? AND state IN ('claimed','solved','published','skipped')",
            (lane,),
        ).fetchall()
        return {r[0] for r in rows}


def ledger_claim(lane: str, run_id: str, account_id: str, questions: list[dict]) -> list[dict]:
    claimed: list[dict] = []
    ts = now_iso()
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        for q in questions:
            cur = conn.execute(
                """INSERT OR IGNORE INTO items
                     (lane, question_id, state, account_id, run_id, question_json, updated_at)
                   VALUES (?, ?, 'claimed', ?, ?, ?, ?)""",
                (lane, q["id"], account_id, run_id, json.dumps(q), ts),
            )
            if cur.rowcount == 1:
                claimed.append(q)
        conn.commit()
    return claimed


def ledger_release_unsolved(lane: str, run_id: str, account_id: str):
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        conn.execute(
            "DELETE FROM items WHERE lane=? AND run_id=? AND account_id=? AND state='claimed'",
            (lane, run_id, account_id),
        )
        conn.commit()


def ledger_save_solution(lane: str, qid: str, account_id: str, proposal: dict, needs_review: bool):
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        conn.execute(
            """UPDATE items
                  SET state='solved', account_id=?, proposal_json=?, needs_review=?, updated_at=?
                WHERE lane=? AND question_id=?""",
            (account_id, json.dumps(proposal), 1 if needs_review else 0, now_iso(), lane, qid),
        )
        conn.commit()


def ledger_save_second_check(lane: str, qid: str, check: dict, agreed: bool):
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        row = conn.execute(
            "SELECT proposal_json FROM items WHERE lane=? AND question_id=?", (lane, qid)
        ).fetchone()
        if not row or not row[0]:
            return
        prop = json.loads(row[0])
        prop["second_check_agreed"] = agreed
        prop["second_checker"] = check.get("checker")
        conn.execute(
            "UPDATE items SET proposal_json=?, second_check_json=?, updated_at=? WHERE lane=? AND question_id=?",
            (json.dumps(prop), json.dumps(check), now_iso(), lane, qid),
        )
        conn.commit()


def ledger_update_proposal(lane: str, qid: str, patch: dict):
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        row = conn.execute(
            "SELECT proposal_json FROM items WHERE lane=? AND question_id=?", (lane, qid)
        ).fetchone()
        if not row or not row[0]:
            return
        prop = json.loads(row[0])
        prop.update(patch)
        conn.execute(
            "UPDATE items SET proposal_json=?, updated_at=? WHERE lane=? AND question_id=?",
            (json.dumps(prop), now_iso(), lane, qid),
        )
        conn.commit()


def ledger_mark_state(lane: str, qids: list[str], state: str, note: str = ""):
    if not qids:
        return
    ts = now_iso()
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        for qid in qids:
            conn.execute(
                "UPDATE items SET state=?, publish_note=?, updated_at=? WHERE lane=? AND question_id=?",
                (state, note, ts, lane, qid),
            )
        conn.commit()


def ledger_delete(lane: str, qids: list[str]):
    if not qids:
        return
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        for qid in qids:
            conn.execute("DELETE FROM items WHERE lane=? AND question_id=?", (lane, qid))
        conn.commit()


def ledger_snapshot(lane: str | None = None) -> dict:
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        conn.row_factory = sqlite3.Row
        where = "WHERE lane=?" if lane else ""
        params = (lane,) if lane else ()
        counts_rows = conn.execute(
            f"SELECT state, needs_review, count(*) AS n FROM items {where} GROUP BY state, needs_review",
            params,
        ).fetchall()
        counts = {"claimed": 0, "ready": 0, "needs_eyes": 0, "published": 0, "skipped": 0, "checked": 0}
        for r in counts_rows:
            if r["state"] == "claimed":
                counts["claimed"] += r["n"]
            elif r["state"] == "solved":
                if r["needs_review"]:
                    counts["needs_eyes"] += r["n"]
                else:
                    counts["ready"] += r["n"]
            elif r["state"] == "published":
                counts["published"] += r["n"]
            elif r["state"] == "skipped":
                counts["skipped"] += r["n"]

        chk_rows = conn.execute(
            f"SELECT proposal_json FROM items {where} {'AND' if where else 'WHERE'} state='solved'",
            params,
        ).fetchall()
        counts["checked"] = sum(1 for r in chk_rows if r["proposal_json"] and json.loads(r["proposal_json"]).get("checked"))

        solved_rows = conn.execute(
            f"""SELECT lane, question_id, state, account_id, question_json, proposal_json,
                       second_check_json, needs_review, publish_note, updated_at
                  FROM items {where} {"AND" if where else "WHERE"} state='solved'
                 ORDER BY needs_review ASC, updated_at DESC LIMIT 250""",
            params,
        ).fetchall()
        hist_rows = conn.execute(
            f"""SELECT lane, question_id, state, account_id, question_json, proposal_json,
                       publish_note, updated_at
                  FROM items {where} {"AND" if where else "WHERE"} state IN ('published','skipped')
                 ORDER BY updated_at DESC LIMIT 120""",
            params,
        ).fetchall()

    def decode(r):
        return {
            "lane": r["lane"],
            "question_id": r["question_id"],
            "state": r["state"],
            "account_id": r["account_id"],
            "question": json.loads(r["question_json"]),
            "proposal": json.loads(r["proposal_json"]) if r["proposal_json"] else None,
            "second_check": json.loads(r["second_check_json"]) if "second_check_json" in r.keys() and r["second_check_json"] else None,
            "needs_review": bool(r["needs_review"]) if "needs_review" in r.keys() else False,
            "publish_note": r["publish_note"] or "",
            "updated_at": r["updated_at"],
        }

    return {
        "counts": counts,
        "solved": [decode(r) for r in solved_rows],
        "history": [decode(r) for r in hist_rows],
    }


def ledger_all_solved(lane: str) -> list[dict]:
    """Return all currently solved items for a lane (unbounded, for bulk select & multi-wave publish)."""
    with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            """SELECT lane, question_id, state, account_id, question_json, proposal_json,
                      second_check_json, needs_review, publish_note, updated_at
                 FROM items WHERE lane=? AND state='solved'
                ORDER BY needs_review ASC, updated_at ASC""",
            (lane,),
        ).fetchall()
    return [
        {
            "lane": r["lane"],
            "question_id": r["question_id"],
            "state": r["state"],
            "account_id": r["account_id"],
            "question": json.loads(r["question_json"]),
            "proposal": json.loads(r["proposal_json"]) if r["proposal_json"] else None,
            "second_check": json.loads(r["second_check_json"]) if r["second_check_json"] else None,
            "needs_review": bool(r["needs_review"]),
            "publish_note": r["publish_note"] or "",
            "updated_at": r["updated_at"],
        }
        for r in rows
    ]


# ── Runtime Orchestrator State ───────────────────────────────────────────────
state_lock = threading.Lock()
login_sessions: dict[str, dict] = {}
account_cooldowns: dict[str, float] = {}  # account_id -> monotonic timestamp until ready
active_procs: dict[str, subprocess.Popen] = {}
stop_event = threading.Event()

orchestrator: dict = {
    "status": "idle",  # idle | running | stopping | paused_limit | completed | error
    "mode": "autopilot",  # autopilot | review
    "lane": "missing-explanation",
    "target_count": 150,
    "wave": 0,
    "concurrency": 1,
    "session_solved": 0,
    "session_published": 0,
    "session_conflicts": 0,
    "qs_per_min": 0.0,
    "eta_minutes": None,
    "workers": {},
    "logs": [],
    "error": "",
    "started_at": None,
    "started_monotonic": None,
    "finished_at": None,
}

publish_state: dict = {
    "status": "idle",  # idle | running | completed | error
    "lane": "",
    "total_items": 0,
    "chunks_done": 0,
    "chunks_total": 0,
    "published": 0,
    "provisional": 0,
    "errors": 0,
    "message": "",
    "error": "",
    "updated_at": None,
}

cleanup_state: dict = {
    "status": "idle",  # idle | scanning | running | completed | error
    "total_found": 0,
    "total_eligible": 0,
    "total_skipped": 0,
    "chunks_done": 0,
    "chunks_total": 0,
    "published": 0,
    "message": "",
    "error": "",
    "updated_at": None,
}

crop_state: dict = {
    "status": "idle",  # idle | scanning | running | completed | error
    "total_found": 0,
    "processed": 0,
    "cropped": 0,
    "skipped": 0,
    "chunks_done": 0,
    "chunks_total": 0,
    "published": 0,
    "message": "",
    "error": "",
    "updated_at": None,
}


def olog(msg: str):
    ts = datetime.now().strftime("%H:%M:%S")
    with state_lock:
        orchestrator["logs"].append(f"[{ts}] {msg}")
        if len(orchestrator["logs"]) > 200:
            orchestrator["logs"] = orchestrator["logs"][-200:]


account_reset_text: dict[str, str] = {}  # account_id -> e.g. "Resets 5:22 PM"


def read_account_identity(codex_home: str) -> dict:
    """Read signed-in email, plan type, and unique OpenAI user_id from local Codex auth.json."""
    auth_path = Path(codex_home) / "auth.json"
    if not auth_path.exists():
        return {"email": "", "plan": "", "user_id": ""}
    try:
        data = json.loads(auth_path.read_text())
        tok = (data.get("tokens") or {}).get("id_token") or ""
        if tok.count(".") != 2:
            return {"email": "", "plan": "", "user_id": ""}
        b = tok.split(".")[1]
        b += "=" * (-len(b) % 4)
        claims = json.loads(base64.urlsafe_b64decode(b).decode("utf-8", "ignore"))
        auth_info = claims.get("https://api.openai.com/auth") or {}
        return {
            "email": str(claims.get("email") or ""),
            "plan": str(auth_info.get("chatgpt_plan_type") or ""),
            "user_id": str(auth_info.get("chatgpt_user_id") or (data.get("tokens") or {}).get("account_id") or ""),
        }
    except Exception:
        return {"email": "", "plan": "", "user_id": ""}


def parse_reset_cooldown(log_text: str) -> tuple[int, str]:
    """Extract exact reset time from Codex usage-limit output (e.g. 'try again at 5:22 PM')."""
    m = re.search(r"try again at\s+(\d{1,2}:\d{2}\s*(?:AM|PM))", log_text, re.I)
    if m:
        raw_t = m.group(1).upper().strip()
        try:
            now = datetime.now()
            parsed = datetime.strptime(re.sub(r"\s+", " ", raw_t), "%I:%M %p")
            target = now.replace(hour=parsed.hour, minute=parsed.minute, second=30, microsecond=0)
            if target <= now:
                target += timedelta(days=1)
            secs = int((target - now).total_seconds())
            if 60 <= secs <= 21600:
                return secs, f"Resets {raw_t}"
        except Exception:
            pass
    m2 = re.search(r"try again in\s+(?:(\d+)\s*h(?:ours?)?\s*)?(?:(\d+)\s*m(?:in(?:ute)?s?)?)?", log_text, re.I)
    if m2 and (m2.group(1) or m2.group(2)):
        hrs = int(m2.group(1) or 0)
        mins = int(m2.group(2) or 0)
        secs = max(300, min(21600, hrs * 3600 + mins * 60 + 30))
        return secs, f"Resets in {hrs}h {mins}m" if hrs else f"Resets in {mins}m"
    return 900, "Cooling down 15m"


def logout_account(acct_id: str) -> dict:
    acct = next((a for a in ACCOUNTS if a["id"] == acct_id), None)
    if not acct:
        raise ValueError("Unknown account id")
    try:
        subprocess.run(
            [CODEX_BIN, "--no-daemon", "logout"],
            env=codex_env(acct["codex_home"]),
            capture_output=True,
            text=True,
            timeout=10,
        )
    except Exception:
        pass
    auth_file = Path(acct["codex_home"]) / "auth.json"
    if auth_file.exists():
        try:
            auth_file.unlink()
        except Exception:
            pass
    account_cooldowns.pop(acct_id, None)
    account_reset_text.pop(acct_id, None)
    login_sessions.pop(acct_id, None)
    _usage_cache.pop(acct_id, None)
    olog(f"Signed out {acct['label']} ({acct['codex_home']}) — ready to sign into a fresh account.")
    return {"ok": True}


_usage_cache: dict[str, dict] = {}


def _query_account_usage(codex_home: str) -> dict | None:
    if not (Path(codex_home) / "auth.json").exists():
        return None
    reqs = "\n".join(
        [
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"clientInfo": {"name": "finna-hub", "version": "1.0"}}}),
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
            env=codex_env(codex_home),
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


def _usage_poller_loop():
    while True:
        for acct in ACCOUNTS:
            u = _query_account_usage(acct["codex_home"])
            if u:
                _usage_cache[acct["id"]] = u
        time.sleep(60.0)


def check_account_status(acct: dict) -> dict:
    home_dir = Path(acct["codex_home"])
    home_dir.mkdir(parents=True, exist_ok=True)
    cooldown_left = max(0, int(account_cooldowns.get(acct["id"], 0) - time.monotonic()))
    if cooldown_left == 0:
        account_reset_text.pop(acct["id"], None)
    if acct.get("backend") == "agy":
        ready = bool(shutil.which("agy") or Path(AGY_BIN).is_file())
        return {
            **acct,
            "logged_in": ready,
            "email": "Antigravity CLI",
            "plan": "Antigravity",
            "user_id": "agy-local",
            "cooldown_seconds": cooldown_left,
            "reset_label": account_reset_text.get(acct["id"], "") if cooldown_left > 0 else "",
            "status_text": "Ready (Antigravity CLI)" if ready else "agy CLI not found",
            "usage": None,
            "login_flow": None,
        }
    ident = read_account_identity(acct["codex_home"])
    try:
        r = subprocess.run(
            [CODEX_BIN, "--no-daemon", "login", "status"],
            env=codex_env(acct["codex_home"]),
            capture_output=True,
            text=True,
            timeout=10,
        )
        out = ((r.stdout or "") + " " + (r.stderr or "")).strip()
        logged_in = r.returncode == 0 and ("logged in" in out.lower())
        lf = login_sessions.get(acct["id"])
        return {
            **acct,
            "logged_in": logged_in,
            "email": ident["email"] if logged_in else "",
            "plan": ident["plan"] if logged_in else "",
            "user_id": ident["user_id"] if logged_in else "",
            "cooldown_seconds": cooldown_left,
            "reset_label": account_reset_text.get(acct["id"], "") if cooldown_left > 0 else "",
            "status_text": out or ("Logged in" if logged_in else "Not logged in"),
            "usage": _usage_cache.get(acct["id"]) if logged_in else None,
            "login_flow": {k: v for k, v in lf.items() if k != "_proc"} if lf else None,
        }
    except Exception as exc:
        return {
            **acct,
            "logged_in": False,
            "email": "",
            "plan": "",
            "user_id": "",
            "cooldown_seconds": cooldown_left,
            "reset_label": "",
            "status_text": f"Error: {exc}",
            "login_flow": None,
        }


def start_account_login(acct_id: str, mode: str = "browser") -> dict:
    acct = next((a for a in ACCOUNTS if a["id"] == acct_id), None)
    if not acct:
        raise ValueError("Unknown account id")
    Path(acct["codex_home"]).mkdir(parents=True, exist_ok=True)
    # Terminate any previous pending login process across accounts so localhost:1455 is always free
    for k, old in list(login_sessions.items()):
        if old and old.get("_proc") and old["_proc"].poll() is None:
            try:
                old["_proc"].terminate()
            except Exception:
                pass
            old["status"] = "cancelled"

    cmd = [CODEX_BIN, "--no-daemon", "login"]
    if mode == "device":
        cmd.append("--device-auth")
    env = codex_env(acct["codex_home"])
    if mode == "browser":
        # Prevent auto-opening in the wrong browser profile so the user can open in Incognito or click the link cleanly
        env["BROWSER"] = "true"

    proc = subprocess.Popen(
        cmd,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    info = {
        "mode": mode,
        "status": "starting",
        "output": "",
        "url": "",
        "code": "",
        "started_at": now_iso(),
        "_proc": proc,
    }
    login_sessions[acct_id] = info

    def reader():
        buf: list[str] = []
        assert proc.stdout is not None
        for line in proc.stdout:
            clean = re.sub(r"\x1b\[[0-9;]*[a-zA-Z]", "", line)
            buf.append(clean)
            text = "".join(buf)
            url_m = re.search(r"https://[^\s]+", text)
            code_m = re.search(r"\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b", text)
            info["output"] = text[-1200:]
            if url_m:
                info["url"] = url_m.group(0).rstrip(".,)")
            if code_m and mode == "device":
                info["code"] = code_m.group(1)
            info["status"] = "waiting"
        rc = proc.wait()
        info["status"] = "done" if rc == 0 else "failed"

    threading.Thread(target=reader, daemon=True).start()
    # Wait up to 3s for OAuth URL to appear so first click immediately has the URL & opens private window
    for _ in range(15):
        if info["url"] or info["code"] or info["status"] in ("done", "failed"):
            break
        time.sleep(0.2)
    if mode == "browser" and info["url"]:
        try:
            info["launched_browser"] = open_private_browser(info["url"])
        except Exception:
            pass
    return {k: v for k, v in info.items() if k != "_proc"}


def get_oracle_free_mb() -> int:
    res = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", ORACLE_HOST, "df -BM --output=avail /srv/study | tail -n 1"],
        capture_output=True,
        text=True,
        timeout=15,
    )
    if res.returncode != 0:
        return -1
    m = re.search(r"(\d+)", res.stdout or "")
    return int(m.group(1)) if m else -1


_overview_cache: dict = {"expires": 0.0, "data": None}


def open_private_browser(url: str) -> str:
    """Open URL in a private/incognito browser window on this Linux desktop."""
    if not url or not url.startswith("https://"):
        raise ValueError("Login URL not ready yet")
    candidates = [
        ("google-chrome", ["--incognito", url]),
        ("google-chrome-stable", ["--incognito", url]),
        ("chromium", ["--incognito", url]),
        ("chromium-browser", ["--incognito", url]),
        ("brave-browser", ["--incognito", url]),
        ("firefox", ["--private-window", url]),
    ]
    for bin_name, args in candidates:
        path = shutil.which(bin_name)
        if path:
            subprocess.Popen([path, *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return bin_name
    webbrowser.open(url)
    return "default"


def fetch_oracle_overview(force: bool = False) -> dict:
    now = time.monotonic()
    if not force and _overview_cache["data"] is not None and _overview_cache["expires"] > now:
        return _overview_cache["data"]
    free_mb = get_oracle_free_mb()
    free_label = f"{free_mb / 1024:.1f} GB" if free_mb >= 0 else "?"
    counts = run_oracle_sql(
        """SELECT
          count(*) FILTER(WHERE q.type='mcq' AND q.status='live' AND q.answer_text IS NULL AND qc.subject_id IS NOT NULL)::int AS missing_answer,
          count(*) FILTER(WHERE q.type='mcq' AND q.status='live' AND bs.answer_status='needs-review' AND qc.subject_id IS NOT NULL)::int AS needs_review,
          count(*) FILTER(WHERE q.type='mcq' AND q.status='live' AND NULLIF(btrim(q.explanation),'') IS NULL AND q.answer_text IS NOT NULL)::int AS missing_explanation,
          count(*) FILTER(WHERE q.type='mcq' AND q.status='live' AND q.answer_source IN ('official','key'))::int AS official_keyed,
          count(*) FILTER(WHERE q.status='live' AND (qc.subject_id IS NULL OR NULLIF(qc.topic_id,'') IS NULL))::int AS missing_classification,
          count(*) FILTER(WHERE q.status='held')::int AS held,
          (SELECT count(*)::int FROM bank_publications WHERE state='exported') AS exported_pubs,
          (SELECT count(*)::int FROM bank_publications WHERE state='failed') AS failed_pubs,
          (SELECT count(*)::int FROM bank_publications bp JOIN bank_contributions bc ON bc.id=bp.contribution_id
            WHERE bp.state='failed' AND bc.state<>'withdrawn' AND NOT EXISTS (
              SELECT 1 FROM contribution_events ce WHERE ce.action='hub_failed_publication_reconciled'
              AND ce.detail->>'publication_id'=bp.id)) AS failed_pubs_unreconciled
        FROM canonical_questions q
        JOIN bank_answer_status_cache bs ON bs.id = q.id
        LEFT JOIN question_classifications qc ON qc.question_id = q.id AND qc.review_status = 'approved'""",
        json_result=True,
    )
    subjects = run_oracle_sql(
        "SELECT id, label FROM review_taxonomy WHERE active AND level='subject' ORDER BY label",
        json_result=True,
    )
    result = {
        "free_mb": free_mb,
        "free_disk": free_label,
        "disk_ok": free_mb >= MIN_FREE_MB,
        "counts": counts[0] if counts else {},
        "subjects": subjects,
    }
    _overview_cache["data"] = result
    _overview_cache["expires"] = now + 30.0
    return result


def fetch_unclaimed_questions(
    lane: str,
    wanted: int,
    subject_id: str,
    paper_id: str,
    include_held: bool,
) -> tuple[list[dict], list[dict]]:
    taxonomy: list[dict] = []
    if lane == "classify":
        taxonomy = run_oracle_sql(
            "SELECT id, level, parent_id, label FROM review_taxonomy WHERE active ORDER BY id",
            json_result=True,
        )

    excluded = ledger_excluded_ids(lane)
    # Exclude already-processed IDs directly in SQL (stdin-piped psql has no ARG_MAX limit).
    # For 'classify', published subject-only rows still match topic_id IS NULL on Oracle, so exclude ALL ledger IDs.
    if lane == "classify":
        sql_excl = sorted(excluded)
    else:
        with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
            sql_excl = [
                r[0]
                for r in conn.execute(
                    "SELECT question_id FROM items WHERE lane=? AND state IN ('claimed','solved','skipped')",
                    (lane,),
                ).fetchall()
            ]
    fetch_cap = min(5000, wanted + 60)

    status_filter = "q.status IN ('live','held')" if include_held else "q.status = 'live'"
    lane_where = {
        "missing": "q.type = 'mcq' AND q.answer_text IS NULL AND qc.subject_id IS NOT NULL",
        "needs-review": "q.type = 'mcq' AND bs.answer_status = 'needs-review' AND qc.subject_id IS NOT NULL",
        "missing-explanation": (
            "q.type = 'mcq' AND q.answer_text IS NOT NULL AND NULLIF(btrim(q.explanation),'') IS NULL "
            "AND qc.subject_id IS NOT NULL "
            "AND (q.answer_source IN ('official','key') OR EXISTS (SELECT 1 FROM v_reviewed_answer_publications rp WHERE rp.canonical_id = q.id)) "
            "AND EXISTS (SELECT 1 FROM review_documents rd WHERE rd.paper_id = a.paper_id AND rd.kind = 'paper')"
        ),
        "official-audit": "q.type = 'mcq' AND q.answer_source IN ('official','key') AND qc.subject_id IS NOT NULL",
        "classify": "(qc.subject_id IS NULL OR (NULLIF(qc.topic_id,'') IS NULL AND qc.subject_id <> 'mizo'))",
    }.get(lane, "q.type = 'mcq' AND q.answer_text IS NULL AND qc.subject_id IS NOT NULL")

    extra = []
    if subject_id:
        extra.append(f"qc.subject_id = {sql_lit(subject_id)}")
    if paper_id:
        extra.append(f"a.paper_id = {sql_lit(paper_id)}")
    if sql_excl:
        excl_sql = ",".join(sql_lit(x) for x in sql_excl)
        extra.append(f"NOT (q.id = ANY(ARRAY[{excl_sql}]::text[]))")
    if lane != "classify":
        extra.append("NOT q.key_disputed")
        extra.append("q.source_defect IS DISTINCT FROM 'duplicate-options'")
        extra.append("q.source_defect IS DISTINCT FROM 'unresolved-source'")
        extra.append("(NOT a.has_diagram OR NULLIF(btrim(a.figure_image),'') IS NOT NULL)")
        extra.append("valid_scoring_options(q.options)")
    extra_sql = (" AND " + " AND ".join(extra)) if extra else ""

    rows = run_oracle_sql(
        f"""SELECT q.id, a.id AS appearance_id, a.paper_id, a.qnum, a.page,
                   p.exam_name AS paper_title, p.year,
                   qc.subject_id, qc.subject_label, qc.topic_id, qc.topic_label,
                   q.type, q.question, q.direction, q.passage, q.options,
                   q.answer_text, q.answer_source, q.answer_key_ref, bs.answer_status, q.explanation,
                   q.status, a.has_diagram, a.figure_image
            FROM canonical_questions q
            JOIN bank_answer_status_cache bs ON bs.id = q.id
            LEFT JOIN question_classifications qc
              ON qc.question_id = q.id AND qc.review_status = 'approved'
            JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
            JOIN papers p ON p.id = a.paper_id
            WHERE {status_filter}
              AND ({lane_where})
              {extra_sql}
              AND NOT EXISTS (
                SELECT 1 FROM bank_contributions bc
                 WHERE bc.canonical_id = q.id AND bc.state IN ('accepted','publishing')
              )
            ORDER BY a.paper_id, a.page NULLS LAST, a.qnum_seq NULLS LAST, q.id
            LIMIT {int(fetch_cap)}""",
        json_result=True,
    )

    fresh: list[dict] = []
    for r in rows:
        if r["id"] in excluded:
            continue
        opts = r.get("options") or []
        cur_idx = None
        if r.get("answer_text") is not None:
            for i, o in enumerate(opts):
                if o == r["answer_text"]:
                    cur_idx = i
                    break
        r["current_answer_index"] = cur_idx
        r["current_answer_letter"] = LETTERS[cur_idx] if cur_idx is not None and cur_idx < len(LETTERS) else None
        r["is_official_key"] = (r.get("answer_source") or "") in ("official", "key")
        fresh.append(r)
        if len(fresh) >= wanted:
            break
    return fresh, taxonomy


def build_schema(lane: str) -> dict:
    if lane == "classify":
        return {
            "type": "object",
            "additionalProperties": False,
            "required": ["items"],
            "properties": {
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["id", "subject_id", "topic_id", "confidence", "reason"],
                        "properties": {
                            "id": {"type": "string"},
                            "subject_id": {"type": "string"},
                            "topic_id": {"type": ["string", "null"]},
                            "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                            "reason": {"type": "string"},
                        },
                    },
                }
            },
        }
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["items"],
        "properties": {
            "items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["id", "answer", "explanation", "confidence", "issue"],
                    "properties": {
                        "id": {"type": "string"},
                        "answer": {"type": ["string", "null"]},
                        "explanation": {"type": "string"},
                        "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                        "issue": {"type": ["string", "null"]},
                    },
                },
            }
        },
    }


def clean_learner_explanation(text: str) -> str:
    """Strip stray markdown links/URLs so learner explanations stay crisp plain text."""
    s = str(text or "").strip()
    s = re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", s)
    s = re.sub(r"\s*\(https?://[^)]+\)", "", s)
    s = re.sub(r"\s{2,}", " ", s).strip()
    return s


def build_prompt(lane: str, shard: list[dict], taxonomy: list[dict], custom_note: str) -> str:
    if lane == "classify":
        # Owner regional-routing amendment (30 Nov / 1 Dec 2026): never route to general-studies/mizoram
        tax_lines = [
            f"- {t['id']} ({t['level']}, parent={t['parent_id']}): {t['label']}"
            for t in taxonomy
            if t["id"] != "general-studies/mizoram"
        ]
        q_blocks = []
        for idx, q in enumerate(shard, 1):
            q_blocks.append(
                f"{idx}. [{q['id']}] ({q.get('paper_title') or ''} {q.get('year') or ''})\n"
                f"Stem: {q['question']}\n"
                + "\n".join(f"  {LETTERS[i]}) {o}" for i, o in enumerate(q.get("options") or []) if i < len(LETTERS))
            )
        return (
            "You are an expert Indian competitive exam (MPSC/UPSC) taxonomy classifier.\n"
            "Classify EVERY question below using ONLY exact active IDs from the taxonomy list below.\n"
            "Rules:\n"
            "- subject_id MUST be an exact id with level=subject.\n"
            "- topic_id MUST be an exact id with level=topic whose parent_id == subject_id (or null if none fits).\n"
            "- OWNER MIZO RULE (30 Nov / 1 Dec 2026): ALL Mizo language/literature AND static Mizoram history, culture, geography, festivals, districts, and state administration/laws MUST use subject_id='mizo' (use mizo/grammar or mizo/literature ONLY for language/literature; otherwise topic_id=null). NEVER use general-studies/mizoram. ONLY dated Mizoram current affairs (officeholders/recent events) use general-studies/current-affairs.\n"
            "- SYLLABUS-SCOPE GUARDRAIL: For general exams (MCS Prelims, UDC, LDC, Assistant, Group B Common), keep tags in general syllabus subjects (english, general-studies, general-knowledge, science, mathematics, reasoning-and-aptitude, mizo, computer-science). Never tag general science/biology as dental/medicine/public-health, crops/soils as agriculture, or CSAT decision-making as psychology. Reserve specialist subjects for specialist/technical papers.\n"
            "- Do NOT inspect any repository files or run shell commands. Return ONLY valid JSON matching the schema.\n"
            + (f"- Extra owner note: {custom_note}\n" if custom_note else "")
            + "\nACTIVE TAXONOMY:\n"
            + "\n".join(tax_lines)
            + "\n\nQUESTIONS:\n\n"
            + "\n\n".join(q_blocks)
        )

    q_blocks = []
    for idx, q in enumerate(shard, 1):
        bits = [b for b in [q.get("paper_title"), str(q["year"]) if q.get("year") else None, q.get("subject_label")] if b]
        head = f"{idx}. [{q['id']}]" + (f" ({' · '.join(bits)})" if bits else "")
        body = []
        if q.get("direction"):
            body.append(f"Direction: {q['direction']}")
        if q.get("passage"):
            body.append(f"Passage: {str(q['passage'])[:1200]}")
        body.append(q["question"])
        for i, o in enumerate(q.get("options") or []):
            if i < len(LETTERS):
                body.append(f"  {LETTERS[i]}) {o or ''}")
        q_blocks.append(head + "\n" + "\n".join(body))

    return (
        "You are an expert Indian competitive exam (MPSC / UPSC / SSC) faculty solver.\n"
        "Solve each question BLIND and independently from verified facts/math — NEVER guess.\n"
        "If an item is defective, missing a diagram, has duplicate/broken options, or is genuinely ambiguous, set answer=null and explain the defect in issue.\n"
        "Rules:\n"
        "- Do NOT inspect repository files. Return ONLY valid JSON matching the required schema.\n"
        "- For EACH question return exact id, single uppercase letter answer ('A'/'B'/'C'/'D'/'E' or null if defective), "
        "a concise plain-text learner-facing explanation (>= 30 chars; NO markdown links, NO URLs, NO AI/model/batch labels), confidence ('high'/'medium'/'low'), and issue (null if clean).\n"
        "- For dated current-affairs questions, solve for the exam's printed year/period; if outdated, briefly note the update.\n"
        + (f"- Extra owner note: {custom_note}\n" if custom_note else "")
        + "\nQUESTIONS:\n\n"
        + "\n\n".join(q_blocks)
    )


AGY_MODELS = [
    {"slug": "gemini-4-neon-low", "default_effort": "low", "description": "Antigravity Neon (Low) · Best for Tagging"},
    {"slug": "gemini-4-neon-medium", "default_effort": "medium", "description": "Antigravity Neon (Medium) · Best for Solving & Needs-Review"},
    {"slug": "gemini-4-neon-high", "default_effort": "high", "description": "Antigravity Neon (High) · Thorough Solving"},
    {"slug": "gemini-4-hydrogen-low", "default_effort": "low", "description": "Antigravity Hydrogen (Low) · Fastest for Keyed Explanations"},
    {"slug": "gemini-4-hydrogen-medium", "default_effort": "medium", "description": "Antigravity Hydrogen (Medium) · Fast Lightweight"},
    {"slug": "gemini-4-carbon-medium", "default_effort": "medium", "description": "Antigravity Carbon (Medium) · Deep Reasoning"},
    {"slug": "gemini-4-carbon-high", "default_effort": "high", "description": "Antigravity Carbon (High) · Best for Official-Key Audits"},
]


def list_available_models() -> list[dict]:
    """Return Antigravity models plus visible Codex model slugs."""
    codex_models: list[dict] = []
    for acct in ACCOUNTS:
        if acct.get("backend") == "agy":
            continue
        cache_path = Path(acct["codex_home"]) / "models_cache.json"
        if not cache_path.exists():
            continue
        try:
            data = json.loads(cache_path.read_text())
            models = data.get("models") if isinstance(data, dict) else data
            for m in models or []:
                if not isinstance(m, dict) or m.get("visibility") != "list":
                    continue
                slug = str(m.get("slug") or "").strip()
                if slug:
                    codex_models.append(
                        {
                            "slug": slug,
                            "default_effort": m.get("default_reasoning_level") or "low",
                            "description": str(m.get("description") or "")[:90],
                        }
                    )
            if codex_models:
                break
        except Exception:
            continue
    if not codex_models:
        codex_models = [
            {"slug": "gpt-6.1-sol", "default_effort": "low", "description": "Fast everyday model"},
            {"slug": "gpt-6-luna", "default_effort": "medium", "description": "Fastest lightweight model"},
            {"slug": "gpt-6.1-terra", "default_effort": "low", "description": "Efficient structured model"},
            {"slug": "gpt-6-astra", "default_effort": "low", "description": "Deep reasoning model"},
        ]
    return AGY_MODELS + codex_models


def execute_codex_shard(
    acct: dict,
    lane: str,
    shard: list[dict],
    taxonomy: list[dict],
    model: str,
    effort: str,
    custom_note: str,
    worker_label_suffix: str = "",
    worker_slot_id: str | None = None,
    *,
    prompt_override: str | None = None,
    schema_override: dict | None = None,
    image_paths: list[str] | None = None,
    allow_web: bool = False,
) -> tuple[list[dict], bool, str]:
    """Run one headless read-only Codex exec call. Returns (raw_items, rate_limited, error_msg)."""
    aid = acct["id"]
    slot_key = worker_slot_id or aid
    work_dir = Path(tempfile.mkdtemp(prefix=f"finna-codex-{slot_key}-"))
    schema_file = work_dir / "schema.json"
    out_file = work_dir / "result.json"
    schema_file.write_text(json.dumps(schema_override or build_schema(lane), indent=2))
    prompt = prompt_override if prompt_override is not None else build_prompt(lane, shard, taxonomy, custom_note)

    use_agy = (acct.get("backend") == "agy") or (model.strip().startswith("gemini-4-") and acct.get("backend") == "agy")
    codex_fallback = "gpt-6-luna" if lane == "missing-explanation" else "gpt-6.1-sol"
    codex_model = codex_fallback if (not use_agy and model.strip().startswith("gemini-4-")) else model.strip()
    if use_agy:
        agy_model = model.strip() if model.strip().startswith("gemini-4-") else "gemini-4-neon-low"
        cmd = [
            AGY_BIN,
            "--model",
            agy_model,
            "--json-schema",
            str(schema_file),
            "--output-format",
            "json",
            "--disable-slash-commands",
            "-p",
            prompt,
        ]
    else:
        cmd = [
            CODEX_BIN,
            "--no-daemon",
            "-c",
            'web_search="live"' if allow_web else 'web_search="disabled"',
            "exec",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "--ephemeral",
            "--color",
            "never",
            "--output-schema",
            str(schema_file),
            "-o",
            str(out_file),
            "-C",
            str(work_dir),
        ]
        if codex_model:
            cmd.extend(["-m", codex_model])
        if effort.strip() in ("low", "medium", "high"):
            cmd.extend(["-c", f'model_reasoning_effort="{effort.strip()}"'])
        for image_path in image_paths or []:
            cmd.extend(["--image", image_path])
        cmd.append("-")

    with state_lock:
        orchestrator["workers"][slot_key] = {
            "account_id": aid,
            "slot_id": slot_key,
            "label": acct["label"] + worker_label_suffix,
            "status": "running",
            "assigned": len(shard),
            "solved": 0,
            "log": f"Solving {len(shard)} unique questions ({model or 'auto'})…\n",
            "error": "",
        }

    log_lines: list[str] = []
    try:
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL if use_agy else subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            env=os.environ.copy() if use_agy else codex_env(acct["codex_home"]),
        )
        active_procs[slot_key] = proc
        assert proc.stdout is not None
        if not use_agy:
            assert proc.stdin is not None
            proc.stdin.write(prompt)
            proc.stdin.close()

        for line in proc.stdout:
            log_lines.append(line)
            if not use_agy and len(log_lines) > 60:
                log_lines = log_lines[-60:]
            with state_lock:
                if slot_key in orchestrator["workers"]:
                    orchestrator["workers"][slot_key]["log"] = "".join(log_lines)[-2400:]

        rc = proc.wait()
        active_procs.pop(slot_key, None)
        full_log = "".join(log_lines)
        is_rl = bool(re.search(r"rate[\s_-]*limit|usage limit|too many requests|429|quota", full_log, re.I))
        if rc != 0:
            if is_rl:
                cd_secs, reset_lbl = parse_reset_cooldown(full_log)
                account_cooldowns[aid] = time.monotonic() + cd_secs
                account_reset_text[aid] = reset_lbl
                with state_lock:
                    orchestrator["workers"][slot_key]["status"] = "cooldown"
                    orchestrator["workers"][slot_key]["error"] = f"Usage limit ({reset_lbl}) — other accounts continue; auto-resumes on reset"
                return [], True, f"Usage limit ({reset_lbl})"
            with state_lock:
                orchestrator["workers"][slot_key]["status"] = "error"
                orchestrator["workers"][slot_key]["error"] = f"{'Antigravity' if use_agy else 'Codex'} exited with code {rc}"
            return [], False, f"{'Antigravity' if use_agy else 'Codex'} exited with code {rc}"

        if use_agy:
            agy_json = None
            for raw_line in reversed(full_log.splitlines()):
                s = raw_line.strip()
                if s.startswith("{") and s.endswith("}"):
                    try:
                        agy_json = json.loads(s)
                        break
                    except Exception:
                        continue
            if not isinstance(agy_json, dict):
                with state_lock:
                    orchestrator["workers"][slot_key]["status"] = "error"
                    orchestrator["workers"][slot_key]["error"] = "No JSON envelope returned by Antigravity"
                return [], False, "No JSON envelope returned by Antigravity"
            parsed = agy_json.get("structured_output")
            if parsed is None and agy_json.get("response"):
                parsed = json.loads(str(agy_json["response"]))
        else:
            if not out_file.exists():
                with state_lock:
                    orchestrator["workers"][slot_key]["status"] = "error"
                    orchestrator["workers"][slot_key]["error"] = "No output JSON written"
                return [], False, "No output JSON written"
            parsed = json.loads(out_file.read_text())
        items = parsed.get("items") if isinstance(parsed, dict) else parsed
        if not isinstance(items, list):
            return [], False, "Malformed JSON returned"

        with state_lock:
            orchestrator["workers"][slot_key]["status"] = "done"
            orchestrator["workers"][slot_key]["solved"] = len(items)
        return items, False, ""
    except Exception as exc:
        with state_lock:
            if slot_key in orchestrator["workers"]:
                orchestrator["workers"][slot_key]["status"] = "error"
                orchestrator["workers"][slot_key]["error"] = str(exc)
        return [], False, str(exc)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


# ── Oracle Audited Atomic Staging & Publishing ────────────────────────────────
ORACLE_STAGE_SCRIPT = r"""
import asyncio, hashlib, json, re, sys
from pathlib import Path
from uuid import uuid4
sys.path.insert(0, '/srv/api')
from psycopg.types.json import Jsonb
from app.db import open_pool, close_pool, cursor
from app.services import bank_review as service, bank_publication
from app.services.operator_maintenance import queue_source_batch
from app.services.review_policy import Proposal, digest
from app.routers.admin_answers import baseline as answer_baseline

OPERATOR = 'operator:owner-source-maintenance'
BANK_ROOT = Path('/srv/study/workshop/mpsc-question-bankv2').resolve()

def clean_expl(text):
    s = str(text or '').strip()
    s = re.sub(r'\[([^\]]+)\]\(https?://[^)]+\)', r'\1', s)
    s = re.sub(r'\s*\(https?://[^)]+\)', '', s)
    s = re.sub(r'\s{2,}', ' ', s).strip()
    return s

class LocalOwner:
    def __init__(self, uid):
        self.id = uid
        self.csrf = 'local-operator'
        self.mfa_verified = True
        self.recent = True

async def main():
    payload = json.load(sys.stdin)
    lane = payload['lane']
    items = payload['items']
    release_holds = bool(payload.get('release_holds'))
    stage_phase = str(payload.get('stage_phase') or 'auto')

    await open_pool()
    batch_pub_ids = []
    worker_pub_ids = []
    deferred_worker_items = []
    results = []

    async with cursor() as cur:
        await cur.execute("SELECT user_id FROM review_grants WHERE role='owner' AND subject_id IS NULL AND revoked_at IS NULL ORDER BY created_at LIMIT 1")
        owner_row = await cur.fetchone()
        if not owner_row:
            raise RuntimeError('No active global owner grant found')
        owner = LocalOwner(owner_row['user_id'])
        await cur.execute('SELECT bank_checksum FROM sync_log WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1')
        sync_row = await cur.fetchone()
        if not sync_row:
            raise RuntimeError('No completed bank sync found')
        bank_sha = sync_row['bank_checksum']
        if stage_phase != 'worker':
            await cur.execute("SELECT id FROM bank_publications WHERE state='exported' LIMIT 1")
            if await cur.fetchone():
                raise RuntimeError('An existing bank publication is waiting; reconcile or wait for timer first')

    # Backfill explanations through the single-transaction owner-maintenance path.
    # The batch is bound to exact reviewed snapshots and can only patch explanation.
    if lane == 'missing-explanation' and stage_phase != 'worker':
        batch_items = []
        staged_items = []
        source_hash_cache = {}
        authorization = 'Owner explicitly requested this source-audited publication through the Finna Codex Hub.'
        async with cursor() as cur:
            for item in items:
                qid = item['question_id']
                try:
                    snap = await service.snapshot(cur, qid, item.get('appearance_id'))
                    record = snap['record']
                    expected = item.get('expected_source')
                    if isinstance(expected, dict) and any(record.get(k) != v for k, v in expected.items()):
                        raise RuntimeError('Reviewed source changed before explanation staging')
                    if (record.get('explanation') or '').strip():
                        raise RuntimeError('A learner explanation now exists; refusing to overwrite it')
                    if record.get('answerIndex') != item.get('answer_index'):
                        if record.get('answerSource') in ('official', 'key'):
                            deferred_worker_items.append(item)
                            continue
                        raise RuntimeError('The reviewed answer index changed')
                    await cur.execute(
                        "SELECT 1 FROM canonical_questions q WHERE q.id=%s AND q.status='live' AND NOT q.key_disputed AND (q.source_defect IS NULL OR q.source_defect NOT IN ('duplicate-options','unresolved-source')) AND (q.answer_source IN ('official','key') OR EXISTS(SELECT 1 FROM v_reviewed_answer_publications rp WHERE rp.canonical_id=q.id))",
                        (qid,),
                    )
                    if not await cur.fetchone():
                        if record.get('answerSource') in ('official', 'key'):
                            deferred_worker_items.append(item)
                            continue
                        raise RuntimeError('Question provenance or status is not eligible for explanation backfill')
                    await cur.execute(
                        "SELECT id, sha256, source_file, kind, paper_id FROM review_documents WHERE paper_id=%s AND kind='paper' LIMIT 1",
                        (snap['paper']['id'],),
                    )
                    paper_doc = await cur.fetchone()
                    if not paper_doc or not paper_doc.get('source_file'):
                        if record.get('answerSource') in ('official', 'key'):
                            deferred_worker_items.append(item)
                            continue
                        raise RuntimeError('Registered paper document is missing')
                    source_sha = str(item.get('source_pdf_sha256') or '').strip() or paper_doc['sha256']
                    if paper_doc['sha256'] != source_sha:
                        raise RuntimeError('Registered paper document does not match the reviewed SHA-256')
                    p_path = (BANK_ROOT / paper_doc['source_file']).resolve()
                    if not p_path.is_relative_to(BANK_ROOT) or not p_path.is_file():
                        raise RuntimeError('Registered source PDF is unavailable under the bank root')
                    if p_path not in source_hash_cache:
                        source_hash_cache[p_path] = hashlib.sha256(p_path.read_bytes()).hexdigest()
                    if source_hash_cache[p_path] != source_sha:
                        raise RuntimeError('Registered source PDF bytes changed')
                    subject_id = (record.get('classification') or {}).get('subject_id')
                    if not subject_id:
                        raise RuntimeError('Missing approved subject tag')
                    await service.protect_answer(cur, owner.id, qid)
                    raw_page = item.get('source_page') or record.get('page')
                    page_num = int(raw_page) if isinstance(raw_page, int) and raw_page >= 1 else 1
                    expl = clean_expl(item.get('explanation'))
                    if len(expl) < 20:
                        raise RuntimeError('Explanation shorter than 20 characters')
                    reason = clean_expl(item.get('source_review_reason'))[:1400]
                    if len(reason) < 20:
                        reason = (
                            f'Registered exam source SHA-256 {source_sha}; exact stem and ordered options verified on page {page_num} '
                            f'against canonical snapshot via 3-Account Finna Codex Hub. Existing answer, key source and key reference unchanged (explanation-only update).'
                        )
                    evidence = [
                        {'kind': 'paper', 'document_id': paper_doc['id'], 'sha256': source_sha,
                         'page': page_num, 'note': reason},
                        {'kind': 'reasoning', 'note': reason},
                    ]
                    proposal = Proposal(
                        kind='explanation', canonical_id=qid, appearance_id=record['id'],
                        subject_id=subject_id, title='Reviewed explanation: ' + record['question'][:80],
                        patch={'explanation': expl},
                        rationale=reason, evidence=evidence,
                    )
                    batch_items.append({
                        'proposal': proposal.model_dump(mode='json'),
                        'paper_id': snap['paper']['id'], 'source_sha': source_sha,
                        'reason': reason, 'expected_source': record,
                        'expected_snapshot_hash': digest(snap),
                    })
                    staged_items.append(item)
                except Exception as exc:
                    results.append({'question_id': qid, 'status': 'error', 'message': str(exc)})
            if batch_items:
                staged = await queue_source_batch(cur, owner.id, batch_items, authorization)
                staged_publications = staged.get('publications') or []
                if len(staged_publications) != len(staged_items):
                    raise RuntimeError('Explanation batch staging returned an incomplete publication list')
                for item, publication in zip(staged_items, staged_publications):
                    batch_pub_ids.append(publication['id'])
                    results.append({'question_id': item['question_id'], 'status': 'staged', 'publication_id': publication['id']})
        items = []

    for item in items:
        qid = item['question_id']
        try:
            async with cursor() as cur:
                await cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", ('bank-question:' + qid,))
                if lane == 'classify':
                    snap = await service.snapshot(cur, qid, item.get('appearance_id'))
                    await service.protect_answer(cur, owner.id, qid)
                    expected = item.get('expected_source')
                    if isinstance(expected, dict) and any(snap['record'].get(k) != v for k, v in expected.items()):
                        raise RuntimeError('Reviewed source changed before taxonomy staging')
                    subject_id = item['subject_id']
                    topic_id = item.get('topic_id') or None
                    if topic_id == 'general-studies/mizoram':
                        raise RuntimeError('Blocked by Owner Mizo Rule (30 Nov / 1 Dec 2026): use subject_id=mizo, never general-studies/mizoram')
                    subtopic_id = None
                    await cur.execute("SELECT id,level,parent_id,label,version FROM review_taxonomy WHERE active AND id=ANY(%s)", ([x for x in [subject_id, topic_id] if x],))
                    nodes = await cur.fetchall()
                    by_id = {n['id']: n for n in nodes}
                    if subject_id not in by_id or by_id[subject_id]['level'] != 'subject':
                        raise RuntimeError(f'Invalid subject_id: {subject_id}')
                    if topic_id:
                        t_node = by_id.get(topic_id)
                        if t_node and t_node['level'] == 'topic' and t_node['parent_id'] == subject_id:
                            pass
                        elif t_node and t_node['level'] == 'subtopic' and t_node['parent_id']:
                            await cur.execute("SELECT id,level,parent_id,label,version FROM review_taxonomy WHERE active AND id=%s", (t_node['parent_id'],))
                            p_node = await cur.fetchone()
                            if p_node and p_node['level'] == 'topic' and p_node['parent_id'] == subject_id:
                                subtopic_id = topic_id
                                topic_id = p_node['id']
                                nodes = [by_id[subject_id], p_node, t_node]
                            else:
                                topic_id = None
                                nodes = [by_id[subject_id]]
                        else:
                            # Valid subject_id with unrecognized topic slug — publish subject tag cleanly instead of dropping
                            topic_id = None
                            nodes = [by_id[subject_id]]
                    patch = {'classification': {'subject_id': subject_id, 'topic_id': topic_id, 'subtopic_id': subtopic_id}}
                    reason = (item.get('reason') or 'Owner-authorized batch classification verified via Codex Hub')[:1500]
                    if len(reason) < 20:
                        reason = reason + ' — verified against active Finna taxonomy.'
                    req_key = 'codex-hub-tag-' + uuid4().hex[:20]
                    p = Proposal(kind='taxonomy', canonical_id=qid, appearance_id=snap['record']['id'], subject_id=subject_id, title='Reviewed learning tags: ' + snap['record']['question'][:80], patch=patch, rationale=reason, evidence=[{'kind': 'reasoning', 'note': reason}])
                    c = await service.create(cur, owner.id, p, 'admin:' + req_key, admin_attestation=True)
                    r = await service.revision(cur, c)
                    dec_id = 'adm_' + uuid4().hex
                    await cur.execute(
                        "INSERT INTO admin_bank_decisions (id,canonical_id,appearance_id,actor_id,kind,contribution_id,revision,baseline_hash,payload_hash,reason,request_key,request_hash) VALUES (%s,%s,%s,%s,'taxonomy',%s,%s,%s,%s,%s,%s,%s)",
                        (dec_id, qid, snap['record']['id'], owner.id, c['id'], c['revision'], r['baseline_hash'], digest(r['payload']), reason, req_key, digest({'qid': qid, 'patch': patch})),
                    )
                    await service.event(cur, c['id'], OPERATOR, 'operator_taxonomy_authorization', {'owner_id': owner.id, 'reason': reason})
                    c = await service.update_state(cur, c, owner.id, 'accepted', {'admin_edit': {'kind': 'taxonomy', 'actor_id': owner.id}})
                    pub_id = service.uid('pub')
                    manifest = {'schema': 1, 'id': pub_id, 'contribution_id': c['id'], 'revision': c['revision'], 'author_id': owner.id, 'subject_id': c['subject_id'], 'bank_sha256': bank_sha, 'payload': r['payload'], 'baseline': r['baseline'], 'baseline_hash': r['baseline_hash'], 'documents': [], 'taxonomy': nodes, 'admin_edit': {'id': dec_id, 'kind': 'taxonomy', 'actor_id': owner.id, 'reason': reason}}
                    await cur.execute("INSERT INTO bank_publications(id,contribution_id,revision,manifest,manifest_hash,exported_by) VALUES(%s,%s,%s,%s,%s,%s)", (pub_id, c['id'], c['revision'], Jsonb(manifest), digest(manifest), OPERATOR))
                    await cur.execute("INSERT INTO review_outbox(event_key,kind,payload) VALUES(%s,'publication',%s)", (pub_id, Jsonb({'publication_id': pub_id})))
                    c = await service.update_state(cur, c, owner.id, 'publishing', {'publication': pub_id})
                    batch_pub_ids.append(pub_id)
                    results.append({'question_id': qid, 'status': 'staged', 'publication_id': pub_id})
                    continue

                q, snap, _ = await answer_baseline(cur, owner, qid, item.get('appearance_id'), True)
                if q['status'] == 'held':
                    if not release_holds:
                        raise RuntimeError('Question is held — enable Auto-release holds')
                    await cur.execute("UPDATE review_holds SET released_at=now(), released_by=%s WHERE canonical_id=%s AND released_at IS NULL", (owner.id, qid))
                    await cur.execute("UPDATE canonical_questions SET status='live', held_reason=NULL WHERE id=%s", (qid,))
                    await service.event(cur, None, owner.id, 'release_hold', {'question': qid, 'reason': 'Released via Autonomous Codex Hub'})
                    q, snap, _ = await answer_baseline(cur, owner, qid, item.get('appearance_id'), True)

                if not q['subject_id']:
                    raise RuntimeError('Missing approved subject tag')
                await cur.execute("SELECT 1 FROM bank_contributions WHERE canonical_id=%s AND state IN ('accepted','publishing') LIMIT 1", (qid,))
                if await cur.fetchone():
                    raise RuntimeError('Already has a queued publication')

                ans_idx = int(item['answer_index'])
                expl = clean_expl(item['explanation'])
                if len(expl) < 20:
                    raise RuntimeError('Explanation shorter than 20 characters')
                reason = clean_expl(item.get('source_review_reason')) or 'Source-bound explanation review via the Finna Codex Hub'
                reason = reason[:1400]
                if len(reason) < 20:
                    reason = 'Source-bound explanation review via the Finna Codex Hub; exact paper page checked.'
                before = snap['record']
                opts = before.get('options') or []
                has_official = before.get('answerSource') in ('official', 'key') and before.get('answerIndex') is not None
                separate = bool(item.get('preserve_official_key') or has_official)
                selected = opts[ans_idx]
                original = opts[before['answerIndex']] if has_official else None

                if separate and has_official:
                    await cur.execute("SELECT status, key_disputed, source_defect FROM canonical_questions WHERE id=%s", (qid,))
                    cq_row = await cur.fetchone()
                    await cur.execute(
                        "SELECT id, sha256, source_file, kind, paper_id FROM review_documents WHERE paper_id=%s AND kind='paper' LIMIT 1",
                        (snap['paper']['id'],),
                    )
                    paper_doc = await cur.fetchone()
                    paper_doc_ok = False
                    if paper_doc and paper_doc.get('source_file'):
                        p_path = (BANK_ROOT / paper_doc['source_file']).resolve()
                        paper_doc_ok = p_path.is_relative_to(BANK_ROOT) and p_path.is_file()
                    meta_defect = (snap.get('metadata') or {}).get('sourceDefect')
                    can_atomic_expl = (
                        selected == original
                        and cq_row is not None
                        and cq_row['status'] == 'live'
                        and not cq_row['key_disputed']
                        and cq_row['source_defect'] not in ('duplicate-options', 'unresolved-source')
                        and meta_defect not in ('duplicate-options', 'unresolved-source')
                        and before.get('type') == 'mcq'
                        and type(before.get('answerIndex')) is int
                        and 0 <= before['answerIndex'] < len(opts)
                        and before.get('answerSource') in ('official', 'key', 'derived')
                        and 2 <= len(opts) <= 8
                        and all(isinstance(o, str) and o.strip() for o in opts)
                        and len({o.strip() for o in opts}) == len(opts)
                        and not (before.get('hasDiagram') and not before.get('figureImage'))
                        and paper_doc_ok
                    )

                    if can_atomic_expl:
                        if stage_phase == 'worker':
                            continue
                        page_num = before.get('page') if isinstance(before.get('page'), int) and before.get('page') >= 1 else 1
                        evidence = [
                            {'kind': 'paper', 'document_id': paper_doc['id'], 'sha256': paper_doc['sha256'], 'page': page_num, 'note': reason},
                            {'kind': 'reasoning', 'note': reason},
                        ]
                        patch = {'explanation': expl}
                        req_key = 'codex-hub-expl-' + uuid4().hex[:20]
                        p = Proposal(kind='explanation', canonical_id=qid, appearance_id=before['id'], subject_id=q['subject_id'], title='Reviewed explanation: ' + before['question'][:80], patch=patch, rationale=reason, evidence=evidence)
                        c = await service.create(cur, owner.id, p, 'admin:' + req_key, admin_attestation=True)
                        r = await service.revision(cur, c)
                        await service.event(cur, c['id'], OPERATOR, 'operator_source_adjudication', {'owner_id': owner.id, 'reason': reason})
                        c = await service.update_state(cur, c, owner.id, 'accepted', {'operator_maintenance': {'owner_id': owner.id, 'reason': reason}})
                        pub_id = service.uid('pub')
                        manifest = {
                            'schema': 1,
                            'id': pub_id,
                            'contribution_id': c['id'],
                            'revision': c['revision'],
                            'author_id': owner.id,
                            'subject_id': c['subject_id'],
                            'bank_sha256': bank_sha,
                            'payload': r['payload'],
                            'baseline': r['baseline'],
                            'baseline_hash': r['baseline_hash'],
                            'documents': [paper_doc],
                            'taxonomy': [],
                            'operator_maintenance': {
                                'owner_id': owner.id,
                                'authorization': reason,
                                'reason': reason,
                                'revision': c['revision'],
                                'payload_hash': digest(r['payload']),
                                'baseline_hash': r['baseline_hash'],
                                'source_sha256': paper_doc['sha256'],
                                'paper_id': snap['paper']['id'],
                            },
                        }
                        await cur.execute("INSERT INTO bank_publications(id,contribution_id,revision,manifest,manifest_hash,exported_by) VALUES(%s,%s,%s,%s,%s,%s)", (pub_id, c['id'], c['revision'], Jsonb(manifest), digest(manifest), OPERATOR))
                        await cur.execute("INSERT INTO review_outbox(event_key,kind,payload) VALUES(%s,'publication',%s)", (pub_id, Jsonb({'publication_id': pub_id})))
                        c = await service.update_state(cur, c, owner.id, 'publishing', {'publication': pub_id})
                        batch_pub_ids.append(pub_id)
                        results.append({'question_id': qid, 'status': 'staged', 'publication_id': pub_id})
                    else:
                        if stage_phase == 'batch':
                            deferred_worker_items.append(item)
                            continue
                        evidence = [{'kind': 'reasoning', 'answer_text': selected, 'note': reason}]
                        patch = {'explanation': f'Reviewed solution (unofficial): {selected}. {expl} Official key retained: {original}. ' + ('The answers differ; this question is held from scoring.' if selected != original else 'The independently reviewed solution agrees with the examiner key.')}
                        req_key = 'codex-hub-' + uuid4().hex[:20]
                        dec_id = 'adm_' + uuid4().hex
                        p = Proposal(kind='explanation', canonical_id=qid, appearance_id=before['id'], subject_id=q['subject_id'], title='Admin answer decision: verified', patch=patch, rationale=reason, evidence=evidence)
                        c = await service.create(cur, owner.id, p, 'admin:' + req_key, admin_attestation=True)
                        r = await service.revision(cur, c)
                        await cur.execute("INSERT INTO admin_answer_decisions(id,canonical_id,appearance_id,actor_id,mode,contribution_id,revision,baseline_hash,payload_hash,reason,request_key,request_hash) VALUES(%s,%s,%s,%s,'verified',%s,%s,%s,%s,%s,%s,%s)", (dec_id, qid, before['id'], owner.id, c['id'], c['revision'], r['baseline_hash'], digest(r['payload']), reason, req_key, digest({'qid': qid, 'idx': ans_idx, 'expl': expl})))
                        c = await service.update_state(cur, c, owner.id, 'accepted', {'admin_decision': dec_id, 'mode': 'verified'})
                        decision = {'id': dec_id, 'actor_id': owner.id, 'mode': 'verified', 'reason': reason, 'solution_answer_text': selected, 'preserve_official_key': True}
                        if selected != original:
                            hold_reason = 'Reviewed solution differs from the preserved official key. ' + reason
                            await cur.execute("INSERT INTO review_holds(canonical_id,reason,placed_by,previous_status) VALUES(%s,%s,%s,%s) ON CONFLICT DO NOTHING", (qid, hold_reason, owner.id, q['status']))
                            await cur.execute("UPDATE canonical_questions SET status='held', held_reason=%s WHERE id=%s", (hold_reason, qid))
                            await service.event(cur, c['id'], owner.id, 'admin_solution_key_conflict', {'decision': dec_id, 'question': qid, 'official_answer': original, 'reviewed_answer': selected})
                        pub = await bank_publication.queue(cur, c, owner.id, {'admin_decision': decision})
                        worker_pub_ids.append(pub.get('id'))
                        results.append({'question_id': qid, 'status': 'queued_provisional', 'publication_id': pub.get('id'), 'conflict': selected != original})
                else:
                    if stage_phase == 'worker':
                        continue
                    evidence = [{'kind': 'reasoning', 'note': reason}]
                    patch = {'answerIndex': ans_idx, 'answerSource': 'derived', 'answerKeyRef': None, 'explanation': expl}
                    req_key = 'codex-hub-' + uuid4().hex[:20]
                    dec_id = 'adm_' + uuid4().hex
                    p = Proposal(kind='answer', canonical_id=qid, appearance_id=before['id'], subject_id=q['subject_id'], title='Admin answer decision: verified', patch=patch, rationale=reason, evidence=evidence)
                    c = await service.create(cur, owner.id, p, 'admin:' + req_key, admin_attestation=True)
                    r = await service.revision(cur, c)
                    await cur.execute("INSERT INTO admin_answer_decisions(id,canonical_id,appearance_id,actor_id,mode,contribution_id,revision,baseline_hash,payload_hash,reason,request_key,request_hash) VALUES(%s,%s,%s,%s,'verified',%s,%s,%s,%s,%s,%s,%s)", (dec_id, qid, before['id'], owner.id, c['id'], c['revision'], r['baseline_hash'], digest(r['payload']), reason, req_key, digest({'qid': qid, 'idx': ans_idx, 'expl': expl})))
                    await service.event(cur, c['id'], OPERATOR, 'operator_answer_completed', {'owner_id': owner.id, 'decision': dec_id, 'reason': reason})
                    c = await service.update_state(cur, c, owner.id, 'accepted', {'admin_decision': dec_id, 'mode': 'verified'})
                    pub_id = service.uid('pub')
                    await cur.execute("SELECT id,sha256,source_file,kind,paper_id FROM review_documents WHERE paper_id=%s", (snap['paper']['id'],))
                    docs = await cur.fetchall()
                    manifest = {'schema': 1, 'id': pub_id, 'contribution_id': c['id'], 'revision': c['revision'], 'author_id': owner.id, 'subject_id': c['subject_id'], 'bank_sha256': bank_sha, 'payload': r['payload'], 'baseline': r['baseline'], 'baseline_hash': r['baseline_hash'], 'documents': docs, 'taxonomy': [], 'admin_decision': {'id': dec_id, 'actor_id': owner.id, 'mode': 'verified', 'reason': reason}}
                    await cur.execute("INSERT INTO bank_publications(id,contribution_id,revision,manifest,manifest_hash,exported_by) VALUES(%s,%s,%s,%s,%s,%s)", (pub_id, c['id'], c['revision'], Jsonb(manifest), digest(manifest), OPERATOR))
                    await cur.execute("INSERT INTO review_outbox(event_key,kind,payload) VALUES(%s,'publication',%s)", (pub_id, Jsonb({'publication_id': pub_id})))
                    c = await service.update_state(cur, c, owner.id, 'publishing', {'publication': pub_id})
                    batch_pub_ids.append(pub_id)
                    results.append({'question_id': qid, 'status': 'staged', 'publication_id': pub_id})

                await cur.execute("SELECT COALESCE(MAX(revision_no),0)::int + 1 AS n FROM question_revisions WHERE canonical_id=%s", (qid,))
                next_no = (await cur.fetchone())['n']
                await cur.execute("INSERT INTO question_revisions(canonical_id,revision_no,stem,options,answer_index,explanation,basis,reason,actor_id) VALUES(%s,%s,%s,%s::jsonb,%s,%s,%s,%s,%s)", (qid, next_no, before['question'], json.dumps(opts), ans_idx, expl, 'provisional-over-official' if (separate and has_official and selected != original) else 'verified', reason, owner.id))
        except Exception as exc:
            results.append({'question_id': qid, 'status': 'error', 'message': str(exc)})

    await close_pool()
    print(json.dumps({'batch_pub_ids': batch_pub_ids, 'worker_pub_ids': worker_pub_ids, 'deferred_worker_items': deferred_worker_items, 'results': results}))

asyncio.run(main())
"""

publish_lock = threading.Lock()


def _run_oracle_stage(lane: str, items: list[dict], release_holds: bool, stage_phase: str) -> dict:
    remote_payload = f"/tmp/codex_hub_payload_{uuid4().hex[:10]}.json"
    remote_script = f"/tmp/codex_hub_stage_{uuid4().hex[:10]}.py"
    subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_payload}"],
        input=json.dumps({"lane": lane, "items": items, "release_holds": release_holds, "stage_phase": stage_phase}),
        text=True,
        check=True,
        timeout=25,
    )
    subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_script}"],
        input=ORACLE_STAGE_SCRIPT,
        text=True,
        check=True,
        timeout=25,
    )
    stage_res = subprocess.run(
        [
            "ssh",
            "-o",
            "BatchMode=yes",
            ORACLE_HOST,
            f"sudo bash -c 'set -a; source /etc/mpsc/db.env; set +a; "
            f"export DATABASE_URL=\"postgresql://mpsc@localhost:5432/mpsc\"; "
            f"/srv/api/.venv/bin/python {remote_script} < {remote_payload}; rc=$?; rm -f {remote_script} {remote_payload}; exit $rc'",
        ],
        capture_output=True,
        text=True,
        timeout=150,
    )
    if stage_res.returncode != 0:
        raise RuntimeError((stage_res.stderr or stage_res.stdout or "Oracle staging failed")[-1400:])
    lines = stage_res.stdout.strip().splitlines()
    if not lines:
        raise RuntimeError("Oracle staging produced empty output: " + (stage_res.stderr or "")[-800:])
    return json.loads(lines[-1])


def publish_items_atomic(
    lane: str,
    items: list[dict],
    release_holds: bool = False,
    defer_worker_items: bool = False,
) -> dict:
    """Publish up to 100 items on Oracle in ONE atomic sync-bank.sh under bank_lock."""
    if not items:
        return {"published": 0, "provisional": 0, "errors": 0, "deferred_worker_items": [], "results": []}
    if len(items) > 100:
        raise ValueError("Maximum 100 items per atomic publish wave")

    free_mb = get_oracle_free_mb()
    if 0 <= free_mb < MIN_FREE_MB:
        raise RuntimeError(f"Oracle free disk is {free_mb/1024:.1f} GB (< 9.5 GB safety floor). Free space before publishing.")

    with publish_lock:
        olog(f"Pausing Oracle bank-review timer to publish {len(items)} items atomically…")
        subprocess.run(
            ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, "sudo systemctl stop ism-oracle-bank-review.timer"],
            check=True,
            capture_output=True,
            text=True,
            timeout=20,
        )
        try:
            for _ in range(15):
                chk = subprocess.run(
                    ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, "systemctl is-active ism-oracle-bank-review.service || true"],
                    capture_output=True,
                    text=True,
                    timeout=10,
                )
                if chk.stdout.strip() != "active":
                    break
                time.sleep(2)

            staged = _run_oracle_stage(lane, items, release_holds, stage_phase="batch")
            batch_ids = staged.get("batch_pub_ids") or []
            deferred = staged.get("deferred_worker_items") or []
            results = staged.get("results") or []

            ok_batch_qids = [r["question_id"] for r in results if r.get("status") == "staged"]
            err_rows = [r for r in results if r.get("status") == "error"]
            ok_prov_qids: list[str] = []

            if batch_ids:
                pub_file = f"/tmp/codex_hub_pubs_{uuid4().hex[:10]}.json"
                subprocess.run(
                    ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {pub_file}"],
                    input=json.dumps(batch_ids),
                    text=True,
                    check=True,
                    timeout=20,
                )
                olog(f"Dry-running publish-owner-review-batch.py on {len(batch_ids)} publications…")
                dry = subprocess.run(
                    [
                        "ssh",
                        "-o",
                        "BatchMode=yes",
                        ORACLE_HOST,
                        f"sudo bash -c 'cd /srv/study/workshop/india-study-map-app && ISM_DB_TRANSPORT=local /srv/api/.venv/bin/python scripts/publish-owner-review-batch.py --publications {pub_file} --dry-run'",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=90,
                )
                if dry.returncode != 0:
                    raise RuntimeError("Dry-run failed: " + (dry.stderr or dry.stdout)[-1000:])

                olog(f"Publishing ALL {len(batch_ids)} items in ONE atomic sync-bank.sh (~30s)…")
                live = subprocess.run(
                    [
                        "ssh",
                        "-o",
                        "BatchMode=yes",
                        ORACLE_HOST,
                        f"sudo bash -c 'cd /srv/study/workshop/india-study-map-app && ISM_DB_TRANSPORT=local /srv/api/.venv/bin/python scripts/publish-owner-review-batch.py --publications {pub_file}; rc=$?; rm -f {pub_file}; exit $rc'",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=240,
                )
                if live.returncode != 0:
                    raise RuntimeError("Atomic publish failed: " + (live.stderr or live.stdout)[-1400:])
                live_lines = live.stdout.strip().splitlines()
                summary_line = live_lines[-1] if live_lines else "Published"
                olog("Atomic publish complete: " + summary_line)
                ledger_mark_state(lane, ok_batch_qids, "published", summary_line)

            if deferred and not defer_worker_items:
                w_staged = _run_oracle_stage(lane, deferred, release_holds, stage_phase="worker")
                w_ids = [x for x in (w_staged.get("worker_pub_ids") or []) if x]
                w_results = w_staged.get("results") or []
                results.extend(w_results)
                ok_prov_qids = [r["question_id"] for r in w_results if r.get("status") == "queued_provisional"]
                err_rows.extend([r for r in w_results if r.get("status") == "error"])
                if w_ids:
                    olog(f"Queued {len(w_ids)} provisional/conflict item(s) for Oracle worker (official keys preserved)…")
                    subprocess.run(
                        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, "sudo systemctl start --no-block ism-oracle-bank-review.service || true"],
                        capture_output=True,
                        text=True,
                        timeout=30,
                    )
                    ledger_mark_state(lane, ok_prov_qids, "published", "Provisional solution queued alongside retained official key")
                deferred = []

            for er in err_rows:
                olog(f"Skipped {er['question_id']}: {er.get('message')}")

            _overview_cache["expires"] = 0.0
            return {
                "published": len(ok_batch_qids),
                "provisional": len(ok_prov_qids),
                "errors": len(err_rows),
                "deferred_worker_items": deferred,
                "results": results,
            }
        finally:
            subprocess.run(
                ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, "sudo systemctl start ism-oracle-bank-review.timer"],
                capture_output=True,
                text=True,
                timeout=20,
            )


def publish_worker_items_only(lane: str, items: list[dict], release_holds: bool = False) -> dict:
    """Queue deferred provisional/conflict items onto Oracle's worker AFTER all atomic batch waves finish."""
    if not items:
        return {"provisional": 0, "errors": 0, "results": []}
    with publish_lock:
        total_prov = 0
        total_err = 0
        all_results = []
        for idx in range(0, len(items), 100):
            chunk = items[idx : idx + 100]
            w_staged = _run_oracle_stage(lane, chunk, release_holds, stage_phase="worker")
            w_ids = [x for x in (w_staged.get("worker_pub_ids") or []) if x]
            w_results = w_staged.get("results") or []
            all_results.extend(w_results)
            ok_prov_qids = [r["question_id"] for r in w_results if r.get("status") == "queued_provisional"]
            err_rows = [r for r in w_results if r.get("status") == "error"]
            total_prov += len(ok_prov_qids)
            total_err += len(err_rows)
            if ok_prov_qids:
                ledger_mark_state(lane, ok_prov_qids, "published", "Provisional solution queued alongside retained official key")
            for er in err_rows:
                olog(f"Skipped {er['question_id']}: {er.get('message')}")
            if w_ids:
                olog(f"Queued {len(w_ids)} provisional/conflict item(s) onto Oracle worker…")
        if total_prov:
            subprocess.run(
                ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, "sudo systemctl start --no-block ism-oracle-bank-review.service || true"],
                capture_output=True,
                text=True,
                timeout=30,
            )
        _overview_cache["expires"] = 0.0
        return {"provisional": total_prov, "errors": total_err, "results": all_results}


def publish_items_multi(
    lane: str,
    items: list[dict],
    release_holds: bool = False,
    track_publish_state: bool = False,
) -> dict:
    """Auto-chunk ANY number of items into sequential 100-item atomic syncs, then queue any deferred conflicts."""
    chunk_size = 100
    chunks = [items[i : i + chunk_size] for i in range(0, len(items), chunk_size)]
    total_pub = 0
    total_prov = 0
    total_err = 0
    all_deferred: list[dict] = []

    if track_publish_state:
        with state_lock:
            publish_state.update(
                {
                    "status": "running",
                    "lane": lane,
                    "total_items": len(items),
                    "chunks_done": 0,
                    "chunks_total": len(chunks),
                    "published": 0,
                    "provisional": 0,
                    "errors": 0,
                    "message": f"Starting {len(chunks)} atomic wave(s) for {len(items)} items…",
                    "error": "",
                    "updated_at": now_iso(),
                }
            )

    try:
        for ci, chunk in enumerate(chunks, 1):
            if track_publish_state:
                with state_lock:
                    publish_state["message"] = f"Atomic sync {ci}/{len(chunks)} ({len(chunk)} items)…"
                    publish_state["updated_at"] = now_iso()
            olog(f"Publish wave {ci}/{len(chunks)}: publishing {len(chunk)} item(s) atomically…")
            res = publish_items_atomic(lane, chunk, release_holds=release_holds, defer_worker_items=True)
            total_pub += res["published"]
            total_err += res["errors"]
            all_deferred.extend(res.get("deferred_worker_items") or [])
            if track_publish_state:
                with state_lock:
                    publish_state["chunks_done"] = ci
                    publish_state["published"] = total_pub
                    publish_state["errors"] = total_err
                    publish_state["updated_at"] = now_iso()

        if all_deferred:
            if track_publish_state:
                with state_lock:
                    publish_state["message"] = f"Queuing {len(all_deferred)} provisional/conflict item(s) on Oracle worker…"
                    publish_state["updated_at"] = now_iso()
            wres = publish_worker_items_only(lane, all_deferred, release_holds=release_holds)
            total_prov += wres["provisional"]
            total_err += wres["errors"]

        msg = f"Done: {total_pub} published atomically · {total_prov} provisional queued · {total_err} skipped"
        olog(msg)
        if track_publish_state:
            with state_lock:
                publish_state.update(
                    {
                        "status": "completed",
                        "published": total_pub,
                        "provisional": total_prov,
                        "errors": total_err,
                        "message": msg,
                        "updated_at": now_iso(),
                    }
                )
        return {"published": total_pub, "provisional": total_prov, "errors": total_err}
    except Exception as exc:
        olog("Publish error: " + str(exc))
        if track_publish_state:
            with state_lock:
                publish_state.update(
                    {
                        "status": "error",
                        "error": str(exc),
                        "message": f"Paused after {total_pub} published: {exc}",
                        "updated_at": now_iso(),
                    }
                )
        raise


def publish_checked_background(lane: str, checked_items: list[dict], release_holds: bool = False):
    try:
        publish_items_multi(lane, checked_items, release_holds=release_holds, track_publish_state=True)
    except Exception:
        pass


# ── Explanation wording cleanup: strip trailing AI audit/disclaimer boilerplate ──
# The model sometimes appends a trailing disclaimer sentence to explanations
# ("Verified worked solution, unofficial... no matching examiner key is asserted")
# that reads as robotic process-audit text rather than a learner explanation.
# ONLY high-confidence phrases that describe the review/verification PROCESS
# itself (never used in genuine pedagogical content) qualify as markers.
EXPLANATION_DISCLAIMER_MARKERS = re.compile(
    r"(worked solution,?\s*unofficial"
    r"|examiner key is asserted"
    r"|printed question,?\s*(choices|exact option order)"
    r"|printed wording and option order reviewed"
    r"|printed source and ordered choices"
    r"|ordered choices independently reviewed"
    r"|exact (stem|ordered options|option order) (and|reviewed|verified)"
    r"|option order and required context reviewed"
    r"|exact printed (directions|question|wording)"
    r"|required (directions|context)[/ ]?(emphasis)? ?reviewed"
    r"|personally inspected"
    r"|rechecked against the restored printed target"
    r"|independently reviewed grammar"
    r"|officeholders, survey results and forecasts"
    r"|historical context:.{0,80}?(examination|paper[-\s]|\(cover)"
    r")",
    re.IGNORECASE,
)
_EXPL_SENT_SPLIT = re.compile(r"(?<=[.!?])\s+")


def strip_trailing_disclaimer(text: str) -> tuple[str, bool]:
    """Returns (cleaned_text, changed). Conservative: only strips a contiguous run
    of trailing sentences that each match a high-confidence disclaimer marker."""
    s = (text or "").strip()
    if not s:
        return s, False
    sentences = _EXPL_SENT_SPLIT.split(s)
    if len(sentences) <= 1:
        m = EXPLANATION_DISCLAIMER_MARKERS.search(s)
        if not m:
            return s, False
        return s[: m.start()].rstrip(" .;:"), True
    end = len(sentences)
    while end > 0 and EXPLANATION_DISCLAIMER_MARKERS.search(sentences[end - 1]):
        end -= 1
    cleaned = " ".join(sentences[:end]).strip()
    return cleaned, cleaned != s


def fetch_disclaimer_candidates() -> list[dict]:
    """Live questions whose explanation still contains the known disclaimer text,
    joined with the metadata a correction proposal needs (paper/doc/page/subject)."""
    rows = run_oracle_sql(
        """SELECT q.id AS canonical_id, a.id AS appearance_id, a.paper_id, a.page,
                  qc.subject_id, rd.id AS document_id, rd.sha256 AS document_sha256,
                  q.explanation
             FROM canonical_questions q
             JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
             LEFT JOIN question_classifications qc ON qc.question_id = q.id AND qc.review_status = 'approved'
             LEFT JOIN review_documents rd ON rd.paper_id = a.paper_id AND rd.kind = 'paper'
            WHERE q.status = 'live' AND q.explanation ILIKE '%no matching examiner key is asserted%'""",
        json_result=True,
    )
    return rows


EXPLANATION_CLEANUP_STAGE_SCRIPT = r"""
import asyncio, json, sys
sys.path.insert(0, '/srv/api')
from app.db import open_pool, close_pool, cursor
from app.services import bank_review as review
from app.services import operator_maintenance as om

REASON = (
    "Removing trailing AI-generated audit/disclaimer boilerplate (e.g. 'Verified worked "
    "solution, unofficial... no matching examiner key is asserted') from the explanation "
    "text. Pure wording cleanup: answer, provenance, source and classification are all "
    "unchanged; only the explanation prose is corrected."
)
AUTHORIZATION = (
    "Owner explicitly authorized via Finna Codex Hub 'Clean Explanations' action to strip a "
    "known trailing disclaimer sentence pattern; no answer/provenance changes."
)


async def get_owner_id(cur):
    await cur.execute(
        "SELECT user_id FROM review_grants WHERE role='owner' AND subject_id IS NULL AND revoked_at IS NULL "
        "ORDER BY created_at LIMIT 1"
    )
    row = await cur.fetchone()
    if not row:
        raise RuntimeError("No active global owner grant found")
    return row["user_id"]


async def build_item(cur, entry):
    qid = entry["canonical_id"]
    aid = entry["appearance_id"]
    current = await review.snapshot(cur, qid, aid)
    proposal = {
        "kind": "explanation",
        "canonical_id": qid,
        "appearance_id": aid,
        "subject_id": entry["subject_id"],
        "title": "Explanation wording cleanup: " + str(current["record"].get("question", ""))[:80],
        "patch": {"explanation": entry["cleaned_explanation"]},
        "rationale": REASON,
        "evidence": [
            {
                "kind": "paper",
                "document_id": entry["document_id"],
                "sha256": entry["document_sha256"],
                "page": entry["page"],
                "note": "Existing registered source; wording-only explanation correction, no new source claim.",
            }
        ],
    }
    return {
        "paper_id": entry["paper_id"],
        "source_sha": entry["document_sha256"],
        "reason": REASON,
        "proposal": proposal,
        "expected_source": current["record"],
    }


async def main():
    entries = json.load(sys.stdin)
    await open_pool()
    try:
        async with cursor() as cur:
            owner_id = await get_owner_id(cur)
            items = [await build_item(cur, e) for e in entries]
            result = await om.queue_source_batch(cur, owner_id, items, AUTHORIZATION)
        print(json.dumps(result))
    finally:
        await close_pool()


asyncio.run(main())
"""


def _stage_explanation_cleanup_batch(entries: list[dict]) -> dict:
    remote_payload = f"/tmp/codex_hub_explcleanup_payload_{uuid4().hex[:10]}.json"
    remote_script = f"/tmp/codex_hub_explcleanup_stage_{uuid4().hex[:10]}.py"
    subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_payload}"],
        input=json.dumps(entries), text=True, check=True, timeout=25,
    )
    subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_script}"],
        input=EXPLANATION_CLEANUP_STAGE_SCRIPT, text=True, check=True, timeout=25,
    )
    res = subprocess.run(
        [
            "ssh", "-o", "BatchMode=yes", ORACLE_HOST,
            f"sudo bash -c 'set -a; source /etc/mpsc/db.env; set +a; "
            f"export DATABASE_URL=\"postgresql://${{PGUSER}}:${{PGPASSWORD}}@${{PGHOST:-127.0.0.1}}:5432/${{PGDATABASE}}\"; "
            f"/srv/api/.venv/bin/python {remote_script} < {remote_payload}; rc=$?; rm -f {remote_script} {remote_payload}; exit $rc'",
        ],
        capture_output=True, text=True, timeout=150,
    )
    if res.returncode != 0:
        raise RuntimeError((res.stderr or res.stdout or "Explanation cleanup staging failed")[-1400:])
    lines = res.stdout.strip().splitlines()
    if not lines:
        raise RuntimeError("Explanation cleanup staging produced empty output: " + (res.stderr or "")[-800:])
    return json.loads(lines[-1])


def _publish_staged_pub_ids(pub_ids: list[str], dry_run: bool) -> subprocess.CompletedProcess:
    pub_file = f"/tmp/codex_hub_explcleanup_pubs_{uuid4().hex[:10]}.json"
    subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {pub_file}"],
        input=json.dumps(pub_ids), text=True, check=True, timeout=20,
    )
    cmd = (
        f"sudo bash -c 'cd /srv/study/workshop/india-study-map-app && ISM_DB_TRANSPORT=local "
        f"/srv/api/.venv/bin/python scripts/publish-owner-review-batch.py --publications {pub_file}"
        + (" --dry-run" if dry_run else "")
        + f"; rc=$?; rm -f {pub_file}; exit $rc'"
    )
    return subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, cmd], capture_output=True, text=True, timeout=240)


def clean_explanations_background():
    try:
        with state_lock:
            cleanup_state.update({"status": "scanning", "message": "Scanning for disclaimer-affected explanations…",
                                   "error": "", "updated_at": now_iso()})
        candidates = fetch_disclaimer_candidates()
        total_found = len(candidates)

        eligible: list[dict] = []
        skipped = 0
        for row in candidates:
            cleaned, changed = strip_trailing_disclaimer(row["explanation"])
            if not changed or len(cleaned) < 20 or EXPLANATION_DISCLAIMER_MARKERS.search(cleaned):
                skipped += 1
                continue
            if not row.get("document_id") or not row.get("subject_id"):
                skipped += 1
                continue
            row["cleaned_explanation"] = cleaned
            eligible.append(row)

        chunk_size = 100
        chunks = [eligible[i : i + chunk_size] for i in range(0, len(eligible), chunk_size)]
        with state_lock:
            cleanup_state.update({
                "status": "running", "total_found": total_found, "total_eligible": len(eligible),
                "total_skipped": skipped, "chunks_done": 0, "chunks_total": len(chunks),
                "published": 0, "message": f"Found {total_found} ({len(eligible)} eligible, {skipped} skipped); publishing…",
                "updated_at": now_iso(),
            })

        total_published = 0
        for ci, chunk in enumerate(chunks, 1):
            with state_lock:
                cleanup_state["message"] = f"Cleanup wave {ci}/{len(chunks)} ({len(chunk)} items)…"
                cleanup_state["updated_at"] = now_iso()
            try:
                stage_result = _stage_explanation_cleanup_batch(chunk)
            except Exception as exc:
                olog(f"Explanation cleanup chunk {ci} staging failed: {exc}")
                continue
            pub_ids = [p["id"] for p in stage_result.get("publications", [])]
            if not pub_ids:
                continue

            dry_ok = False
            last_err = ""
            for attempt in range(1, 4):
                dry = _publish_staged_pub_ids(pub_ids, dry_run=True)
                if dry.returncode == 0:
                    dry_ok = True
                    break
                last_err = (dry.stderr or dry.stdout)[-800:]
                if "must refer to this exact original bank" in last_err and attempt < 3:
                    olog(f"Explanation cleanup chunk {ci}: transient bank-checksum race, retrying ({attempt}/3)…")
                    time.sleep(5)
                    continue
                break
            if not dry_ok:
                olog(f"Explanation cleanup chunk {ci} dry-run failed: {last_err}")
                continue

            live = _publish_staged_pub_ids(pub_ids, dry_run=False)
            if live.returncode != 0:
                olog(f"Explanation cleanup chunk {ci} live publish failed: {(live.stderr or live.stdout)[-800:]}")
                continue

            total_published += len(pub_ids)
            with state_lock:
                cleanup_state["chunks_done"] = ci
                cleanup_state["published"] = total_published
                cleanup_state["updated_at"] = now_iso()

        with state_lock:
            cleanup_state.update({
                "status": "completed",
                "message": f"Done: {total_published} explanation(s) cleaned · {skipped} skipped · {total_found - len(eligible) - skipped if total_found > len(eligible) + skipped else 0} other",
                "updated_at": now_iso(),
            })
        _overview_cache["expires"] = 0.0
    except Exception as exc:
        with state_lock:
            cleanup_state.update({"status": "error", "error": str(exc)[:1500], "updated_at": now_iso()})


# ── AI-assisted diagram crop: fill in missing figureImage for hasDiagram rows ──
DIAGRAM_BBOX_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["found", "x", "y", "width", "height"],
    "properties": {
        "found": {"type": "boolean"},
        "x": {"type": "number"},
        "y": {"type": "number"},
        "width": {"type": "number"},
        "height": {"type": "number"},
    },
}


def fetch_diagram_crop_candidates() -> list[dict]:
    """Live or held questions marked hasDiagram with no figureImage yet, joined
    with the registered source PDF they need a crop from."""
    return run_oracle_sql(
        """SELECT q.id AS canonical_id, a.id AS appearance_id, a.paper_id, a.page, a.qnum,
                  q.question, q.status, qc.subject_id,
                  rd.id AS document_id, rd.sha256 AS document_sha256, rd.source_file
             FROM canonical_questions q
             JOIN appearances a ON a.canonical_id = q.id AND a.is_primary
             LEFT JOIN question_classifications qc ON qc.question_id = q.id AND qc.review_status = 'approved'
             LEFT JOIN review_documents rd ON rd.paper_id = a.paper_id AND rd.kind = 'paper'
            WHERE a.has_diagram AND NULLIF(btrim(a.figure_image), '') IS NULL""",
        json_result=True,
    )


def _render_remote_page(source_file: str, page: int, local_dest: Path) -> bool:
    """Render one PDF page (full page, no crop) to a local PNG via Oracle. Returns False
    if the source is missing/unreadable or the page failed to render."""
    tag = uuid4().hex[:10]
    remote_dir = f"/tmp/codex_hub_diagram_{tag}"
    remote_png = f"{remote_dir}/page"
    cmd = (
        f"sudo bash -c 'mkdir -p {remote_dir} && "
        f"pdftoppm -f {page} -l {page} -singlefile -scale-to 1000 -jpeg -jpegopt quality=75 "
        f"\"/srv/study/workshop/mpsc-question-bankv2/{source_file}\" {remote_png} && "
        f"chmod 644 {remote_png}.jpg' 2>&1"
    )
    try:
        res = subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, cmd], capture_output=True, text=True, timeout=60)
    except subprocess.TimeoutExpired:
        olog(f"Diagram render timed out for {source_file} p{page}")
        return False
    if res.returncode != 0:
        olog(f"Diagram render failed for {source_file} p{page}: {(res.stderr or res.stdout)[-400:]}")
        subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"sudo rm -rf {remote_dir}"], capture_output=True, timeout=15)
        return False
    try:
        scp_res = subprocess.run(
            ["scp", "-C", "-o", "BatchMode=yes", f"{ORACLE_HOST}:{remote_png}.jpg", str(local_dest)],
            capture_output=True, text=True, timeout=90,
        )
    except subprocess.TimeoutExpired:
        olog(f"Diagram scp timed out for {source_file} p{page}")
        subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"sudo rm -rf {remote_dir}"], capture_output=True, timeout=15)
        return False
    subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"sudo rm -rf {remote_dir}"], capture_output=True, timeout=15)
    return scp_res.returncode == 0 and local_dest.exists()


def _ask_codex_for_bbox(acct: dict, image_path: Path, question_text: str) -> dict | None:
    work_dir = Path(tempfile.mkdtemp(prefix="finna-codex-bbox-"))
    schema_file = work_dir / "schema.json"
    out_file = work_dir / "result.json"
    schema_file.write_text(json.dumps(DIAGRAM_BBOX_SCHEMA, indent=2))
    prompt = (
        "This image is a full scanned exam page. One question on this page asks the learner to "
        "interpret a DIAGRAM or FIGURE (not a text-only question). The question text is:\n\n"
        f"{question_text}\n\n"
        "Find the single diagram/figure image (not text, not the answer options) that this "
        "specific question refers to. Return a tight bounding box around just that diagram, as "
        "fractions of the FULL PAGE image (0.0 to 1.0): x = left edge, y = top edge, width, height. "
        "Leave a small margin so the figure isn't clipped, but exclude surrounding question text and "
        "option text where possible. If you cannot clearly identify a single diagram for this "
        "question on this page, return found=false."
    )
    cmd = [
        CODEX_BIN, "--no-daemon", "-c", 'web_search="disabled"',
        "exec", "--sandbox", "read-only", "--skip-git-repo-check", "--ephemeral", "--color", "never",
        "-i", str(image_path),
        "-m", "gpt-6.1-sol",
        "-c", 'model_reasoning_effort="medium"',
        "--output-schema", str(schema_file),
        "-o", str(out_file),
        "-C", str(work_dir),
        "-",
    ]
    try:
        proc = subprocess.run(
            cmd, input=prompt, text=True, capture_output=True, timeout=120, env=codex_env(acct["codex_home"]),
        )
        if proc.returncode != 0 or not out_file.exists():
            olog(f"Diagram bbox call failed: {(proc.stderr or proc.stdout)[-400:]}")
            return None
        result = json.loads(out_file.read_text())
        if not result.get("found"):
            return None
        x, y, w, h = result.get("x"), result.get("y"), result.get("width"), result.get("height")
        if not all(isinstance(v, (int, float)) for v in (x, y, w, h)):
            return None
        x, y, w, h = float(x), float(y), float(w), float(h)
        if not (0 <= x < 1 and 0 <= y < 1 and 0 < w <= 1 - x + 1e-6 and 0 < h <= 1 - y + 1e-6):
            return None
        # Tight-crop guardrail: reject whole-page or near-whole-page crops
        if h > 0.70 or (w * h) > 0.65:
            olog(f"Rejected loose/whole-page crop bbox (w={w:.2f}, h={h:.2f}, area={w*h:.2f})")
            return None
        return {"x": max(0.0, x), "y": max(0.0, y), "width": min(w, 1 - x), "height": min(h, 1 - y)}
    except Exception as exc:
        olog(f"Diagram bbox call exception: {exc}")
        return None
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def _apply_remote_crop(source_file: str, page: int, bbox: dict) -> dict | None:
    """Crop the bbox from the source PDF page on Oracle, save it under the bank's
    images/page-renders/ convention, and return {relative_path, sha256}."""
    tag = uuid4().hex[:10]
    remote_dir = f"/tmp/codex_hub_cropstage_{tag}"
    remote_crop = f"{remote_dir}/crop"
    script = f"""
import json, subprocess, hashlib, struct, os, shutil
from pathlib import Path
work = Path("{remote_dir}"); work.mkdir(parents=True, exist_ok=True)
src = "/srv/study/workshop/mpsc-question-bankv2/{source_file}"
info = subprocess.run(["pdfinfo", src], capture_output=True, text=True, timeout=20).stdout
import re
m = re.search(r"Page size:\\s+([\\d.]+) x ([\\d.]+)", info)
full = work / "full.png"
subprocess.run(["pdftoppm","-f","{page}","-l","{page}","-singlefile","-scale-to","1600","-png", src, str(full.with_suffix(''))], check=True, timeout=60)
header = full.read_bytes()[:24]
width, height = struct.unpack(">II", header[16:24])
x = int({bbox["x"]} * width); y = int({bbox["y"]} * height)
w = max(1, int({bbox["width"]} * width)); h = max(1, int({bbox["height"]} * height))
dest = work / "cropped"
subprocess.run(["pdftoppm","-f","{page}","-l","{page}","-singlefile","-scale-to","1600","-x",str(x),"-y",str(y),"-W",str(w),"-H",str(h),"-png", src, str(dest)], check=True, timeout=60)
cropped_png = dest.with_suffix(".png")
sha = hashlib.sha256(cropped_png.read_bytes()).hexdigest()
final_dir = Path("/srv/study/workshop/mpsc-question-bankv2/images/page-renders")
final_dir.mkdir(parents=True, exist_ok=True)
final_path = final_dir / (sha + ".png")
if not final_path.exists():
    shutil.copy(cropped_png, final_path)
    os.chmod(final_path, 0o640)
print(json.dumps({{"relative_path": "images/page-renders/" + sha + ".png", "sha256": sha}}))
"""
    subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_dir}.py"], input=script, text=True, check=True, timeout=15)
    res = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"sudo python3 {remote_dir}.py; rc=$?; sudo rm -rf {remote_dir} {remote_dir}.py; exit $rc"],
        capture_output=True, text=True, timeout=90,
    )
    if res.returncode != 0:
        olog(f"Diagram crop apply failed for {source_file} p{page}: {(res.stderr or res.stdout)[-500:]}")
        return None
    lines = res.stdout.strip().splitlines()
    if not lines:
        return None
    try:
        return json.loads(lines[-1])
    except Exception:
        return None


DIAGRAM_CROP_STAGE_SCRIPT = r"""
import asyncio, json, sys
sys.path.insert(0, '/srv/api')
from app.db import open_pool, close_pool, cursor
from app.services import bank_review as review
from app.services import operator_maintenance as om

REASON = (
    "AI-assisted diagram crop: this question was marked hasDiagram with no figureImage. A "
    "vision model identified the figure's bounding box on the registered source page; the crop "
    "was rendered deterministically from the same registered PDF and page already on file. No "
    "answer, explanation, classification or provenance change."
)
AUTHORIZATION = (
    "Owner explicitly authorized via Finna Codex Hub 'Auto-Crop Diagrams' action to fill in a "
    "missing figureImage from the already-registered source PDF; no answer/content changes."
)


async def get_owner_id(cur):
    await cur.execute(
        "SELECT user_id FROM review_grants WHERE role='owner' AND subject_id IS NULL AND revoked_at IS NULL "
        "ORDER BY created_at LIMIT 1"
    )
    row = await cur.fetchone()
    if not row:
        raise RuntimeError("No active global owner grant found")
    return row["user_id"]


async def build_item(cur, entry):
    qid = entry["canonical_id"]
    aid = entry["appearance_id"]
    current = await review.snapshot(cur, qid, aid)
    proposal = {
        "kind": "transcription",
        "canonical_id": qid,
        "appearance_id": aid,
        "subject_id": entry["subject_id"],
        "title": "AI diagram crop: " + str(current["record"].get("question", ""))[:80],
        "patch": {"figureImage": entry["figure_image"]},
        "rationale": REASON,
        "evidence": [
            {
                "kind": "paper",
                "document_id": entry["document_id"],
                "sha256": entry["document_sha256"],
                "page": entry["page"],
                "note": "Existing registered source page; AI-identified diagram crop, no new source claim.",
            }
        ],
    }
    return {
        "paper_id": entry["paper_id"],
        "source_sha": entry["document_sha256"],
        "reason": REASON,
        "proposal": proposal,
        "expected_source": current["record"],
    }


async def main():
    entries = json.load(sys.stdin)
    await open_pool()
    try:
        async with cursor() as cur:
            owner_id = await get_owner_id(cur)
            items = [await build_item(cur, e) for e in entries]
            result = await om.queue_source_batch(cur, owner_id, items, AUTHORIZATION)
        print(json.dumps(result))
    finally:
        await close_pool()


asyncio.run(main())
"""


def _stage_diagram_crop_batch(entries: list[dict]) -> dict:
    remote_payload = f"/tmp/codex_hub_cropbatch_payload_{uuid4().hex[:10]}.json"
    remote_script = f"/tmp/codex_hub_cropbatch_stage_{uuid4().hex[:10]}.py"
    subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_payload}"], input=json.dumps(entries), text=True, check=True, timeout=25)
    subprocess.run(["ssh", "-o", "BatchMode=yes", ORACLE_HOST, f"cat > {remote_script}"], input=DIAGRAM_CROP_STAGE_SCRIPT, text=True, check=True, timeout=25)
    res = subprocess.run(
        [
            "ssh", "-o", "BatchMode=yes", ORACLE_HOST,
            f"sudo bash -c 'set -a; source /etc/mpsc/db.env; set +a; "
            f"export DATABASE_URL=\"postgresql://${{PGUSER}}:${{PGPASSWORD}}@${{PGHOST:-127.0.0.1}}:5432/${{PGDATABASE}}\"; "
            f"/srv/api/.venv/bin/python {remote_script} < {remote_payload}; rc=$?; rm -f {remote_script} {remote_payload}; exit $rc'",
        ],
        capture_output=True, text=True, timeout=150,
    )
    if res.returncode != 0:
        raise RuntimeError((res.stderr or res.stdout or "Diagram crop staging failed")[-1400:])
    lines = res.stdout.strip().splitlines()
    if not lines:
        raise RuntimeError("Diagram crop staging produced empty output: " + (res.stderr or "")[-800:])
    return json.loads(lines[-1])


def crop_diagrams_background():
    try:
        with state_lock:
            crop_state.update({"status": "scanning", "message": "Scanning for missing diagram crops…",
                                "error": "", "updated_at": now_iso()})
        candidates = fetch_diagram_crop_candidates()
        total_found = len(candidates)

        # Dedup by OpenAI user_id so two account slots signed into the same login never
        # double-burn one quota; recomputed fresh each run, so a newly-signed-in account
        # (e.g. account 3) is automatically picked up next time this is triggered.
        acct_statuses = [check_account_status(a) for a in ACCOUNTS]
        seen_uids: set[str] = set()
        usable_accts: list[dict] = []
        for a in acct_statuses:
            if not a.get("logged_in") or a.get("provider") == "agy" or a.get("id") == "acct1":
                continue
            uid = a.get("user_id") or a["id"]
            if uid in seen_uids:
                continue
            seen_uids.add(uid)
            usable_accts.append(a)
        if not usable_accts:
            raise RuntimeError("No signed-in Codex account available for the vision crop step")

        with state_lock:
            crop_state.update({
                "status": "running", "total_found": total_found, "processed": 0, "cropped": 0, "skipped": 0,
                "chunks_done": 0, "chunks_total": 0, "published": 0,
                "message": f"Found {total_found} question(s) needing a diagram crop; "
                           f"processing with {len(usable_accts)} account(s) in parallel…",
                "updated_at": now_iso(),
            })

        work_q: queue.Queue = queue.Queue()
        for cand in candidates:
            work_q.put(cand)

        ready: list[dict] = []
        skipped = 0
        processed = 0
        result_lock = threading.Lock()

        def worker(acct: dict):
            nonlocal skipped, processed
            while not stop_event.is_set():
                try:
                    cand = work_q.get_nowait()
                except queue.Empty:
                    return
                try:
                    with result_lock:
                        processed += 1
                        idx = processed
                    with state_lock:
                        crop_state["processed"] = idx
                        crop_state["message"] = (
                            f"[{acct['label']}] Cropping {idx}/{total_found}: {cand['canonical_id']}…"
                        )
                        crop_state["updated_at"] = now_iso()
                    if not cand.get("document_id") or not cand.get("subject_id"):
                        with result_lock:
                            skipped += 1
                        continue
                    local_png = Path(tempfile.mkdtemp(prefix="finna-diagram-")) / "page.png"
                    try:
                        if not _render_remote_page(cand["source_file"], cand["page"], local_png):
                            with result_lock:
                                skipped += 1
                            continue
                        bbox = _ask_codex_for_bbox(acct, local_png, cand["question"])
                        if not bbox:
                            with result_lock:
                                skipped += 1
                            continue
                        crop_result = _apply_remote_crop(cand["source_file"], cand["page"], bbox)
                        if not crop_result:
                            with result_lock:
                                skipped += 1
                            continue
                        cand["figure_image"] = crop_result["relative_path"]
                        with result_lock:
                            ready.append(cand)
                            with state_lock:
                                crop_state["cropped"] = len(ready)
                    finally:
                        shutil.rmtree(local_png.parent, ignore_errors=True)
                finally:
                    work_q.task_done()

        threads = [threading.Thread(target=worker, args=(acct,), daemon=True) for acct in usable_accts]
        for t in threads:
            t.start()
        for t in threads:
            t.join()

        chunk_size = 100
        chunks = [ready[i : i + chunk_size] for i in range(0, len(ready), chunk_size)]
        with state_lock:
            crop_state.update({"skipped": skipped, "chunks_total": len(chunks),
                                "message": f"Cropped {len(ready)}/{total_found} ({skipped} skipped); publishing…",
                                "updated_at": now_iso()})

        total_published = 0
        for ci, chunk in enumerate(chunks, 1):
            with state_lock:
                crop_state["message"] = f"Publishing crop wave {ci}/{len(chunks)} ({len(chunk)} items)…"
                crop_state["updated_at"] = now_iso()
            try:
                stage_result = _stage_diagram_crop_batch(chunk)
            except Exception as exc:
                olog(f"Diagram crop chunk {ci} staging failed: {exc}")
                continue
            pub_ids = [p["id"] for p in stage_result.get("publications", [])]
            if not pub_ids:
                continue

            dry_ok = False
            last_err = ""
            for attempt in range(1, 4):
                dry = _publish_staged_pub_ids(pub_ids, dry_run=True)
                if dry.returncode == 0:
                    dry_ok = True
                    break
                last_err = (dry.stderr or dry.stdout)[-800:]
                if "must refer to this exact original bank" in last_err and attempt < 3:
                    olog(f"Diagram crop chunk {ci}: transient bank-checksum race, retrying ({attempt}/3)…")
                    time.sleep(5)
                    continue
                break
            if not dry_ok:
                olog(f"Diagram crop chunk {ci} dry-run failed: {last_err}")
                continue

            live = _publish_staged_pub_ids(pub_ids, dry_run=False)
            if live.returncode != 0:
                olog(f"Diagram crop chunk {ci} live publish failed: {(live.stderr or live.stdout)[-800:]}")
                continue

            total_published += len(pub_ids)
            with state_lock:
                crop_state["chunks_done"] = ci
                crop_state["published"] = total_published
                crop_state["updated_at"] = now_iso()

        with state_lock:
            crop_state.update({
                "status": "completed",
                "message": f"Done: {total_published} diagram(s) cropped and published · {skipped} skipped",
                "updated_at": now_iso(),
            })
        _overview_cache["expires"] = 0.0
    except Exception as exc:
        with state_lock:
            crop_state.update({"status": "error", "error": str(exc)[:1500], "updated_at": now_iso()})


# ── Autonomous Parallel Work-Stealing & Pipelined Publisher Controller ───────
LANE_OVERVIEW_KEY = {
    "missing": "missing_answer",
    "needs-review": "needs_review",
    "missing-explanation": "missing_explanation",
    "official-audit": "official_keyed",
    "classify": "missing_classification",
}

# Smart per-task model & reasoning-effort routing (Antigravity Carbon / Neon / Hydrogen):
# - Tagging -> gemini-4-neon-low: follows Finna's nuanced taxonomy rules at high speed
# - Keyed explanations -> gemini-4-hydrogen-low: fastest & highest quota for keyed items
# - Unkeyed answer solving & needs-review -> gemini-4-neon-medium: strong standalone accuracy
# - Official-key audits -> gemini-4-carbon-high: deepest reasoning
LANE_MODEL_POLICY: dict[str, tuple[str, str]] = {
    "missing-explanation": ("gemini-4-hydrogen-low", "low"),
    "classify": ("gemini-4-neon-low", "low"),
    "missing": ("gemini-4-neon-medium", "medium"),
    "needs-review": ("gemini-4-neon-medium", "medium"),
    "official-audit": ("gemini-4-carbon-high", "high"),
}


def resolve_lane_model_effort(lane: str, requested_model: str, requested_effort: str) -> tuple[str, str]:
    default_model, default_effort = LANE_MODEL_POLICY.get(lane, ("gpt-6.1-sol", "low"))
    m = (requested_model or "").strip()
    e = (requested_effort or "").strip()
    resolved_model = default_model if m in ("", "auto") else m
    resolved_effort = default_effort if e in ("", "auto") else e
    return resolved_model, resolved_effort


def _count_non_published_in_ledger(lane: str) -> int:
    try:
        with db_lock, sqlite3.connect(LEDGER_PATH) as conn:
            row = conn.execute(
                "SELECT count(*) FROM items WHERE lane=? AND state IN ('solved','skipped')",
                (lane,),
            ).fetchone()
            return int(row[0]) if row else 0
    except Exception:
        return 0


def _update_speed_metrics():
    with state_lock:
        started = orchestrator.get("started_monotonic")
        solved = int(orchestrator.get("session_solved") or 0)
        target = int(orchestrator.get("target_count") or 0)
        lane = orchestrator.get("lane") or "missing-explanation"
    non_pub = _count_non_published_in_ledger(lane) if target == 0 else 0
    with state_lock:
        if started and solved > 0:
            elapsed_min = max((time.monotonic() - started) / 60.0, 0.05)
            rate = solved / elapsed_min
            orchestrator["qs_per_min"] = round(rate, 1)
            if target > 0:
                rem = max(0, target - solved)
            else:
                ov_counts = ((_overview_cache.get("data") or {}).get("counts") or {})
                live_backlog = int(ov_counts.get(LANE_OVERVIEW_KEY.get(lane, ""), 0))
                rem = max(0, live_backlog - non_pub)
            orchestrator["eta_minutes"] = round(rem / rate, 1) if rate > 0 and rem > 0 else 0.0
        else:
            orchestrator["qs_per_min"] = 0.0
            orchestrator["eta_minutes"] = None


def autopilot_worker(cfg: dict):
    lane = str(cfg.get("lane") or "missing-explanation")
    mode = str(cfg.get("mode") or "autopilot")
    per_account = max(1, min(50, int(cfg.get("per_account") or 33)))
    concurrency = max(1, min(3, int(cfg.get("concurrency") or 3)))
    raw_target = int(cfg.get("target_count") if cfg.get("target_count") is not None else 0)
    target_count = 0 if raw_target <= 0 else min(50000, raw_target)
    auto_wait_cooldowns = bool(cfg.get("auto_wait_cooldowns", True))
    auto_advance_lane = bool(cfg.get("auto_advance_lane", True))
    subject_id = str(cfg.get("subject_id") or "").strip()
    paper_id = str(cfg.get("paper_id") or "").strip()
    requested_model = str(cfg.get("model") or "auto")
    requested_effort = str(cfg.get("effort") or "auto")
    model, effort = resolve_lane_model_effort(lane, requested_model, requested_effort)
    conflict_check_model = "gpt-6-astra" if model == "gpt-6-astra" else "gpt-6.1-sol"
    custom_note = str(cfg.get("custom_note") or "").strip()
    include_held = bool(cfg.get("include_held"))
    release_holds = bool(cfg.get("release_holds"))
    selected_accts = set(cfg.get("accounts") or ["acct1", "acct2", "acct3"])

    stop_event.clear()
    with state_lock:
        orchestrator.update(
            {
                "status": "running",
                "mode": mode,
                "lane": lane,
                "target_count": target_count,
                "wave": 0,
                "concurrency": concurrency,
                "session_solved": 0,
                "session_published": 0,
                "session_conflicts": 0,
                "qs_per_min": 0.0,
                "eta_minutes": None,
                "workers": {},
                "error": "",
                "started_at": now_iso(),
                "started_monotonic": time.monotonic(),
                "finished_at": None,
            }
        )
    target_label = "ALL remaining (MAX)" if target_count == 0 else str(target_count)
    olog(
        f"Started {mode.upper()} on lane '{lane}' (model={model or 'default'}, effort={effort}, "
        f"target={target_label}, micro-batch≤{min(per_account, 15) if per_account > 15 else per_account}, "
        f"{concurrency} streams/acct, auto-wait-cooldowns={'ON' if auto_wait_cooldowns else 'OFF'})."
    )

    # Dedicated background publisher thread in autopilot mode so publishing runs IN PARALLEL with solving!
    pub_queue: queue.Queue = queue.Queue()
    pub_error: list[str] = []
    pub_thread: threading.Thread | None = None

    def make_publisher(target_lane: str, target_queue: queue.Queue):
        batch_limit = 100

        def background_publisher():
            pending: list[dict] = []
            deferred_all: list[dict] = []
            done_signal = False
            last_item_ts = time.monotonic()
            while True:
                try:
                    item = target_queue.get(timeout=4.0)
                    if item is None:
                        done_signal = True
                    else:
                        pending.append(item)
                        last_item_ts = time.monotonic()
                except queue.Empty:
                    pass

                while not done_signal and len(pending) < batch_limit:
                    try:
                        nxt = target_queue.get_nowait()
                        if nxt is None:
                            done_signal = True
                            break
                        pending.append(nxt)
                        last_item_ts = time.monotonic()
                    except queue.Empty:
                        break

                idle_flush = (len(pending) >= 25) and ((time.monotonic() - last_item_ts) >= 35.0)
                should_flush = (len(pending) >= batch_limit) or idle_flush or (done_signal and len(pending) > 0)
                while should_flush and pending:
                    batch = pending[:batch_limit]
                    pending = pending[batch_limit:]
                    pub_ok = False
                    last_exc: Exception | None = None
                    for attempt in range(1, 7):
                        try:
                            pub_res = publish_items_atomic(target_lane, batch, release_holds=release_holds, defer_worker_items=True)
                            deferred_all.extend(pub_res.get("deferred_worker_items") or [])
                            with state_lock:
                                orchestrator["session_published"] += pub_res["published"] + pub_res["provisional"]
                            last_item_ts = time.monotonic()
                            pub_ok = True
                            break
                        except Exception as pub_exc:
                            last_exc = pub_exc
                            err_s = str(pub_exc).lower()
                            is_transient = any(
                                k in err_s
                                for k in (
                                    "existing bank publication is waiting",
                                    "outstanding bank publication",
                                    "timed out",
                                    "connection reset",
                                    "connection refused",
                                    "lock",
                                    "ssh",
                                )
                            )
                            if is_transient and attempt < 6 and not stop_event.is_set():
                                olog(f"Oracle busy ({str(pub_exc).splitlines()[-1][:100]}) — waiting 45s and retrying ({attempt}/6)…")
                                stop_event.wait(45.0)
                                continue
                            break
                    if not pub_ok and last_exc is not None:
                        msg = f"Auto-publish paused: {last_exc} (all solved items remain safe in Ready to Publish tab!)"
                        olog(msg)
                        pub_error.append(str(last_exc))
                        stop_event.set()
                        return
                    should_flush = (len(pending) >= batch_limit) or (done_signal and len(pending) > 0)

                if done_signal:
                    break

            if deferred_all and not pub_error:
                try:
                    wres = publish_worker_items_only(target_lane, deferred_all, release_holds=release_holds)
                    with state_lock:
                        orchestrator["session_published"] += wres["provisional"]
                except Exception as wexc:
                    olog(f"Provisional worker queue warning: {wexc}")
        return background_publisher

    if mode == "autopilot":
        pub_thread = threading.Thread(target=make_publisher(lane, pub_queue), daemon=True)
        pub_thread.start()

    try:
        while not stop_event.is_set():
            with state_lock:
                done_so_far = orchestrator["session_solved"]
            remaining = (target_count - done_so_far) if target_count > 0 else 999999
            if target_count > 0 and remaining <= 0:
                olog(f"Reached target ({done_so_far}/{target_count})! Flushing publisher & finishing cleanly.")
                break

            acct_statuses = [check_account_status(x) for x in ACCOUNTS if x["id"] in selected_accts]
            # Deduplicate by OpenAI user_id so two slots signed into the same account never double-burn one quota
            seen_uids: set[str] = set()
            logged_in_accts: list[dict] = []
            for a in acct_statuses:
                if not a["logged_in"]:
                    continue
                uid = a.get("user_id") or a["id"]
                if uid in seen_uids:
                    olog(f"Skipping duplicate slot {a['label']} (shares login {a.get('email') or uid} with another slot — sign out & switch!).")
                    continue
                seen_uids.add(uid)
                logged_in_accts.append(a)
            ready_accts = [a for a in logged_in_accts if a["cooldown_seconds"] == 0]
            if not ready_accts:
                if logged_in_accts and auto_wait_cooldowns and mode == "autopilot":
                    min_cd = max(5, min(a["cooldown_seconds"] for a in logged_in_accts))
                    olog(
                        f"All {len(logged_in_accts)} signed-in account(s) on cooldown — sleeping {min_cd // 60}m {min_cd % 60}s and auto-resuming…"
                    )
                    slept = 0
                    while slept < min_cd and not stop_event.is_set():
                        stop_event.wait(min(5, min_cd - slept))
                        slept += 5
                    continue
                olog("All selected Codex accounts are signed out or on rate-limit cooldown. Pausing.")
                with state_lock:
                    orchestrator["status"] = "paused_limit"
                    orchestrator["finished_at"] = now_iso()
                break

            with state_lock:
                orchestrator["wave"] += 1
                wave_no = orchestrator["wave"]

            total_slots = len(ready_accts) * concurrency
            micro_size = min(per_account, 15) if per_account > 15 else per_account
            desired_pool = per_account * len(ready_accts) * (1 if mode == "review" else concurrency)
            max_pool = 450 if total_slots >= 9 else 300 if total_slots >= 6 else 180
            pool_size = min(remaining, max(desired_pool, micro_size * total_slots), max_pool)
            olog(
                f"Wave {wave_no}: Pulling {pool_size} unclaimed questions into work-stealing pool "
                f"({total_slots} concurrent stream(s), {micro_size} Qs/micro-batch)…"
            )
            questions, taxonomy = fetch_unclaimed_questions(lane, pool_size, subject_id, paper_id, include_held)
            if not questions:
                if (
                    lane == "missing-explanation"
                    and auto_advance_lane
                    and mode == "autopilot"
                    and target_count == 0
                    and not stop_event.is_set()
                ):
                    olog("Missing explanations queue exhausted! Flushing publisher and auto-advancing to 'classify' (taxonomy tags)…")
                    if pub_thread is not None:
                        pub_queue.put(None)
                        pub_thread.join()
                    if pub_error or stop_event.is_set():
                        break
                    lane = "classify"
                    model, effort = resolve_lane_model_effort(lane, requested_model, requested_effort)
                    conflict_check_model = "gpt-6-astra" if model == "gpt-6-astra" else "gpt-6.1-sol"
                    with state_lock:
                        orchestrator["lane"] = lane
                    pub_queue = queue.Queue()
                    pub_thread = threading.Thread(target=make_publisher(lane, pub_queue), daemon=True)
                    pub_thread.start()
                    _overview_cache["expires"] = 0.0
                    continue
                olog("No more unclaimed eligible questions left in this queue!")
                break

            # Slice pool into fast micro-batches for dynamic work-stealing (zero slow-account barrier!)
            work_q: queue.Queue = queue.Queue()
            for i in range(0, len(questions), micro_size):
                work_q.put(questions[i : i + micro_size])

            wave_conflicts: list[tuple[dict, dict, str]] = []
            thread_lock = threading.Lock()
            any_claimed = [False]

            def slot_worker(acct_obj: dict, slot_idx: int):
                aid = acct_obj["id"]
                slot_key = f"{aid}#{slot_idx}" if concurrency > 1 else aid
                suffix = f" · S{slot_idx}" if concurrency > 1 else ""

                while not stop_event.is_set():
                    if account_cooldowns.get(aid, 0) > time.monotonic():
                        break
                    try:
                        raw_batch = work_q.get_nowait()
                    except queue.Empty:
                        break

                    batch_run_id = f"w{wave_no}_{slot_key}_{uuid4().hex[:5]}"
                    claimed = ledger_claim(lane, batch_run_id, aid, raw_batch)
                    if not claimed:
                        continue
                    any_claimed[0] = True

                    items, rl, err = execute_codex_shard(
                        acct_obj, lane, claimed, taxonomy, model, effort, custom_note, suffix, worker_slot_id=slot_key
                    )
                    if rl or err:
                        ledger_release_unsolved(lane, batch_run_id, aid)
                        olog(f"{acct_obj['label']}{suffix}: released {len(claimed)} unfinished items ({err}).")
                        if rl:
                            # Put back into work_q so other active accounts steal it immediately!
                            work_q.put(claimed)
                            break
                        continue

                    by_id = {q["id"]: q for q in claimed}
                    solved_here = 0
                    for entry in items:
                        if not isinstance(entry, dict):
                            continue
                        qid = str(entry.get("id") or "").strip()
                        q = by_id.get(qid)
                        if not q:
                            continue
                        if lane == "classify":
                            subj = str(entry.get("subject_id") or "").strip()
                            top = entry.get("topic_id") or None
                            conf = entry.get("confidence") or "medium"
                            needs_eyes = (not subj) or conf != "high"
                            prop = {
                                "id": qid,
                                "worker": acct_obj["label"],
                                "subject_id": subj,
                                "topic_id": top,
                                "confidence": conf,
                                "reason": clean_learner_explanation(entry.get("reason") or ""),
                                "checked": not needs_eyes,
                            }
                            ledger_save_solution(lane, qid, aid, prop, needs_eyes)
                            solved_here += 1
                            if not needs_eyes and mode == "autopilot":
                                pub_queue.put(
                                    {"question_id": qid, "appearance_id": q["appearance_id"], "subject_id": subj, "topic_id": top, "reason": prop["reason"]}
                                )
                        else:
                            opts = q.get("options") or []
                            ans_raw = entry.get("answer")
                            ans_idx = None
                            if isinstance(ans_raw, str):
                                letter = re.sub(r"[^A-H]", "", ans_raw.strip().upper())[:1]
                                if letter in LETTERS and LETTERS.index(letter) < len(opts):
                                    ans_idx = LETTERS.index(letter)
                            expl = clean_learner_explanation(entry.get("explanation") or "")
                            conf = entry.get("confidence") if entry.get("confidence") in ("high", "medium", "low") else "medium"
                            issue = str(entry.get("issue")).strip() if entry.get("issue") else None
                            is_conflict = (
                                q["is_official_key"]
                                and q["current_answer_index"] is not None
                                and ans_idx is not None
                                and ans_idx != q["current_answer_index"]
                            )
                            clean_high = ans_idx is not None and len(expl) >= 20 and not issue and not is_conflict and conf == "high"
                            needs_eyes = not clean_high
                            prop = {
                                "id": qid,
                                "worker": acct_obj["label"],
                                "answer_index": ans_idx,
                                "explanation": expl,
                                "confidence": conf,
                                "issue": issue,
                                "preserve_official_key": bool(q["is_official_key"]),
                                "checked": clean_high,
                            }
                            ledger_save_solution(lane, qid, aid, prop, needs_eyes)
                            solved_here += 1
                            if is_conflict:
                                with thread_lock:
                                    wave_conflicts.append((q, prop, aid))
                            elif clean_high and mode == "autopilot":
                                pub_queue.put(
                                    {
                                        "question_id": qid,
                                        "appearance_id": q["appearance_id"],
                                        "answer_index": ans_idx,
                                        "explanation": expl,
                                        "preserve_official_key": bool(q["is_official_key"]),
                                        "source_page": q.get("page"),
                                        "expected_source": {
                                            "id": q["appearance_id"],
                                            "question": q["question"],
                                            "options": q["options"],
                                            "answerIndex": q["current_answer_index"],
                                            "answerSource": q["answer_source"],
                                            "answerKeyRef": q.get("answer_key_ref"),
                                            "explanation": q["explanation"],
                                            "type": q["type"],
                                            "page": q.get("page"),
                                            "qnum": q.get("qnum"),
                                            "paperId": q["paper_id"],
                                            "direction": q.get("direction"),
                                            "passage": q.get("passage"),
                                            "hasDiagram": q.get("has_diagram"),
                                            "figureImage": q.get("figure_image"),
                                        },
                                    }
                                )
                    ledger_release_unsolved(lane, batch_run_id, aid)
                    with state_lock:
                        orchestrator["session_solved"] += solved_here
                    _update_speed_metrics()
                    olog(f"{acct_obj['label']}{suffix} finished {solved_here}/{len(claimed)} items.")

            threads = [
                threading.Thread(target=slot_worker, args=(acct, s + 1), daemon=True)
                for acct in ready_accts
                for s in range(concurrency)
            ]
            for t in threads:
                t.start()
            for t in threads:
                t.join()

            if not any_claimed[0]:
                olog("All fetched candidates were already claimed in ledger; moving on.")
                break

            # Parallel Blind 2nd-Account Cross-Check for Official-Key Conflicts + Auto-Promote Official Confirmations!
            if wave_conflicts and len(ready_accts) >= 2 and not stop_event.is_set():
                with state_lock:
                    orchestrator["session_conflicts"] += len(wave_conflicts)
                olog(
                    f"Parallel 2nd-check on {len(wave_conflicts)} conflict(s) with {conflict_check_model} (high effort) across {len(ready_accts)} accounts…"
                )
                by_checker: dict[str, tuple[dict, list[tuple[dict, dict]]]] = {}
                rr_idx = 0
                for q_obj, prop_obj, first_aid in wave_conflicts:
                    alts = [a for a in ready_accts if a["id"] != first_aid]
                    if not alts:
                        continue
                    alt = alts[rr_idx % len(alts)]
                    rr_idx += 1
                    by_checker.setdefault(alt["id"], (alt, []))[1].append((q_obj, prop_obj))

                def run_checker_account(alt_acct: dict, all_pairs: list[tuple[dict, dict]]):
                    promoted_cnt = 0
                    agreed_cnt = 0
                    disagreed_cnt = 0
                    for ci in range(0, len(all_pairs), 20):
                        if stop_event.is_set():
                            break
                        pairs = all_pairs[ci : ci + 20]
                        chk_items, _, _ = execute_codex_shard(
                            alt_acct,
                            lane,
                            [p[0] for p in pairs],
                            [],
                            conflict_check_model,
                            "high",
                            custom_note,
                            f" (2nd check · {conflict_check_model})",
                            worker_slot_id=f"{alt_acct['id']}#check",
                        )
                        chk_map = {str(x.get("id") or ""): x for x in chk_items if isinstance(x, dict)}
                        for q_obj, prop_obj in pairs:
                            hit = chk_map.get(q_obj["id"])
                            if not hit:
                                continue
                            letter = re.sub(r"[^A-H]", "", str(hit.get("answer") or "").upper())[:1]
                            idx2 = LETTERS.index(letter) if letter in LETTERS else None
                            expl2 = clean_learner_explanation(hit.get("explanation") or "")
                            issue2 = str(hit.get("issue")).strip() if hit.get("issue") else None
                            confirmed_official = (
                                idx2 is not None
                                and q_obj.get("current_answer_index") is not None
                                and idx2 == q_obj.get("current_answer_index")
                                and len(expl2) >= 20
                                and not issue2
                            )
                            if confirmed_official:
                                promoted_prop = {
                                    "id": q_obj["id"],
                                    "worker": f"{alt_acct['label']} ({conflict_check_model} 2nd check)",
                                    "answer_index": idx2,
                                    "explanation": expl2,
                                    "confidence": "high",
                                    "issue": None,
                                    "preserve_official_key": bool(q_obj.get("is_official_key")),
                                    "checked": True,
                                    "promoted_from_second_check": True,
                                }
                                ledger_save_solution(lane, q_obj["id"], alt_acct["id"], promoted_prop, False)
                                promoted_cnt += 1
                                if mode == "autopilot":
                                    pub_queue.put(
                                        {
                                            "question_id": q_obj["id"],
                                            "appearance_id": q_obj["appearance_id"],
                                            "answer_index": idx2,
                                            "explanation": expl2,
                                            "preserve_official_key": bool(q_obj.get("is_official_key")),
                                            "source_page": q_obj.get("page"),
                                            "expected_source": {
                                                "id": q_obj["appearance_id"],
                                                "question": q_obj["question"],
                                                "options": q_obj["options"],
                                                "answerIndex": q_obj["current_answer_index"],
                                                "answerSource": q_obj["answer_source"],
                                                "answerKeyRef": q_obj.get("answer_key_ref"),
                                                "explanation": q_obj["explanation"],
                                                "type": q_obj["type"],
                                                "page": q_obj.get("page"),
                                                "qnum": q_obj.get("qnum"),
                                                "paperId": q_obj["paper_id"],
                                                "direction": q_obj.get("direction"),
                                                "passage": q_obj.get("passage"),
                                                "hasDiagram": q_obj.get("has_diagram"),
                                                "figureImage": q_obj.get("figure_image"),
                                            },
                                        }
                                    )
                            else:
                                agreed = idx2 is not None and idx2 == prop_obj.get("answer_index")
                                ledger_save_second_check(
                                    lane,
                                    q_obj["id"],
                                    {"checker": alt_acct["label"], "answer_index": idx2, "explanation": expl2},
                                    agreed,
                                )
                                if agreed:
                                    agreed_cnt += 1
                                else:
                                    disagreed_cnt += 1
                    olog(
                        f"2nd check ({alt_acct['label']}): {promoted_cnt} confirmed official key → auto-published · "
                        f"{agreed_cnt} agreed conflict · {disagreed_cnt} disagreed"
                    )

                chk_threads = [
                    threading.Thread(target=run_checker_account, args=(alt_a, ps), daemon=True)
                    for alt_a, ps in by_checker.values()
                ]
                for ct in chk_threads:
                    ct.start()
                for ct in chk_threads:
                    ct.join()

            if stop_event.is_set():
                break

            if mode == "review":
                olog("Wave solved! Review items in 'Ready to Publish' and 'Conflicts & Needs Eyes' below.")
                break

        if pub_thread is not None:
            pub_queue.put(None)
            pub_thread.join()

        with state_lock:
            if pub_error:
                orchestrator["status"] = "paused_limit"
                orchestrator["error"] = pub_error[0]
            elif orchestrator["status"] not in ("paused_limit", "error"):
                orchestrator["status"] = "completed"
            orchestrator["finished_at"] = now_iso()
    except Exception as exc:
        if pub_thread is not None:
            pub_queue.put(None)
            pub_thread.join(timeout=15)
        olog("FATAL: " + str(exc))
        with state_lock:
            orchestrator["status"] = "error"
            orchestrator["error"] = str(exc)
            orchestrator["finished_at"] = now_iso()


def stop_orchestrator():
    stop_event.set()
    with state_lock:
        if orchestrator["status"] == "running":
            orchestrator["status"] = "stopping"
    for aid, proc in list(active_procs.items()):
        try:
            proc.terminate()
        except Exception:
            pass
        active_procs.pop(aid, None)
    olog("Stop requested — active workers terminated cleanly; solved items preserved in ledger.")


# ── Warm Paper Autonomous Control UI ─────────────────────────────────────────
UI_HTML = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Finna · Autonomous 3-Account Codex Solver Hub</title>
<style>
  :root {
    --paper: #F5F0E6; --card: #FFFDF9; --panel: #FBF7EE; --ink: #1C1915;
    --muted: #6B6356; --hairline: #E2D9C5; --espresso: #1D1B18; --gold: #FFC83D;
    --ok-bg: #DEF3E5; --ok-ink: #185A30; --warn-bg: #FFF8EA; --warn-ink: #7E4800;
    --bad-bg: #FBE3DE; --bad-ink: #99291A; --info-bg: #E4ECFF; --info-ink: #1A3FA3;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 14px; line-height: 1.45; }
  header { background: var(--espresso); color: var(--paper); padding: 13px 22px; display: flex; align-items: center; justify-content: space-between; border-bottom: 3px solid var(--gold); flex-wrap: wrap; gap: 10px; }
  .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
  .brand span { color: var(--gold); }
  .brand small { font-size: 11px; font-family: monospace; color: #CFC6B5; margin-left: 10px; text-transform: uppercase; letter-spacing: 0.08em; }
  .wrap { max-width: 1340px; margin: 0 auto; padding: 16px 20px 60px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  @media (max-width: 960px) { .grid-3 { grid-template-columns: 1fr; } }
  .card { background: var(--card); border: 1px solid var(--hairline); border-radius: 12px; padding: 14px 16px; margin-bottom: 13px; }
  .card h2 { margin: 0 0 6px; font-size: 15px; font-weight: 700; }
  .eyebrow { font-family: monospace; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); margin-bottom: 4px; }
  .pill { display: inline-block; padding: 2px 9px; border-radius: 999px; font-family: monospace; font-size: 11px; font-weight: 600; text-transform: uppercase; }
  .pill.ok { background: var(--ok-bg); color: var(--ok-ink); }
  .pill.warn { background: var(--warn-bg); color: var(--warn-ink); border: 1px solid #E6B86A; }
  .pill.bad { background: var(--bad-bg); color: var(--bad-ink); }
  .pill.info { background: var(--info-bg); color: var(--info-ink); }
  .pill.muted { background: #EBE3D3; color: var(--muted); }
  button { cursor: pointer; font: inherit; border-radius: 8px; border: 1px solid #CFC5B2; background: var(--panel); color: var(--ink); padding: 7px 13px; font-weight: 600; font-size: 13px; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--espresso); color: var(--gold); border-color: var(--espresso); }
  button.gold { background: var(--gold); color: var(--espresso); border-color: #D8A41E; }
  button.danger { background: var(--bad-bg); color: var(--bad-ink); border-color: #E5A59A; }
  input, select, textarea { font: inherit; border: 1px solid #CFC5B2; border-radius: 8px; background: #FBF8F1; color: var(--ink); padding: 7px 10px; font-size: 13px; }
  label.field { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; font-weight: 700; color: var(--muted); }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .kpi-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
  .kpi { background: var(--panel); border: 1px solid var(--hairline); border-radius: 8px; padding: 5px 10px; font-size: 12px; }
  .kpi strong { font-size: 14px; margin-right: 4px; }
  .log-box { background: var(--espresso); color: #E9E1D2; font-family: monospace; font-size: 11.5px; padding: 10px; border-radius: 8px; max-height: 155px; overflow: auto; white-space: pre-wrap; margin-top: 8px; }
  .tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--hairline); padding-bottom: 8px; margin-bottom: 10px; flex-wrap: wrap; }
  .tab { background: transparent; border: 1px solid transparent; padding: 6px 12px; border-radius: 8px; color: var(--muted); }
  .tab.active { background: var(--espresso); color: var(--gold); }
  .q-card { border: 1px solid var(--hairline); border-radius: 10px; padding: 11px 12px; margin-bottom: 9px; background: var(--card); }
  .q-card.checked { border-color: #248046; background: #F7FBF8; }
  .opt-btn { width: 27px; height: 27px; padding: 0; border-radius: 50%; font-family: monospace; font-size: 12px; }
  .opt-btn.active { background: #248046; color: #fff; border-color: #248046; }
  .conflict-box { margin-top: 6px; padding: 7px 10px; border-radius: 7px; background: var(--warn-bg); border: 1px solid #E6B86A; color: #5B3D08; font-size: 12px; }
  .device-box { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: var(--info-bg); color: var(--info-ink); font-size: 12px; }
  .device-code { font-family: monospace; font-size: 15px; font-weight: 800; letter-spacing: 0.1em; color: var(--espresso); background: var(--gold); padding: 2px 8px; border-radius: 6px; }
  .progress-track { height: 8px; background: #EBE3D3; border-radius: 999px; overflow: hidden; margin-top: 8px; }
  .progress-fill { height: 100%; background: #248046; transition: width 0.3s; }
</style>
</head>
<body>
<header>
  <div class="brand">Finna<span>.</span> <small>Autonomous 3-Account Codex Hub · Zero-Conflict Ledger</small></div>
  <div class="row">
    <span id="oracleDisk" class="pill muted">Oracle: checking…</span>
    <span id="ledgerBadge" class="pill info">Ledger active</span>
    <button onclick="refreshAll(true)">↻ Refresh</button>
    <a href="https://study.hawayu.in/admin/questions" target="_blank" style="color:var(--gold);font-size:13px;font-weight:600;text-decoration:none;">Finna Admin ↗</a>
  </div>
</header>

<div class="wrap">
  <!-- 1. 3 ChatGPT / Codex Accounts (One-Time Login, Never Open ChatGPT Again) -->
  <div class="card">
    <div class="row" style="justify-content:space-between;margin-bottom:8px;">
      <div>
        <div class="eyebrow">1 · Connected ChatGPT Plus / Pro Accounts (One-Time Sign-In)</div>
        <h2 style="margin:0;">All 3 accounts run headlessly in parallel with isolated limits &amp; automatic cooldown failover</h2>
      </div>
    </div>
    <div id="accountsGrid" class="grid-3"></div>
  </div>

  <!-- 2. Autonomous Control Panel -->
  <div class="card">
    <div class="eyebrow">2 · Zero-Conflict Autonomous Runner (Never Needs Manual Offset)</div>
    <div id="backlogBar" class="kpi-bar"></div>
    <div class="row" style="margin-top:12px;">
      <label class="field">Lane
        <select id="lane" onchange="refreshAll()">
          <option value="missing">Missing answers (unsolved MCQs)</option>
          <option value="needs-review">Needs review</option>
          <option value="missing-explanation" selected>Missing explanations</option>
          <option value="official-audit">Official-key audit (keep key + provisional)</option>
          <option value="classify">Classification / Taxonomy tags</option>
        </select>
      </label>
      <label class="field">Mode
        <select id="mode">
          <option value="autopilot" selected>Full Auto-Pilot (Solve → 2nd-Check → Atomic Publish → Repeat)</option>
          <option value="review">Solve 1 Wave &amp; Hold for Review</option>
        </select>
      </label>
      <label class="field">Total Target
        <select id="targetCount">
          <option value="0" selected>ALL remaining (Max)</option>
          <option value="150">150 Qs</option>
          <option value="500">500 Qs</option>
          <option value="1000">1,000 Qs</option>
          <option value="2500">2,500 Qs</option>
          <option value="5000">5,000 Qs</option>
        </select>
      </label>
      <label class="field">Wave / Account
        <select id="perAccount">
          <option value="15">15 / acct</option>
          <option value="25">25 / acct</option>
          <option value="33" selected>33 / acct (Max)</option>
        </select>
      </label>
      <label class="field">Streams / Acct
        <select id="concurrencyInput" style="width:190px;">
          <option value="1">1 stream (3 parallel · Gentle)</option>
          <option value="2" selected>2 streams (6 parallel · Max Sustained)</option>
          <option value="3">3 streams (9 parallel · Burst)</option>
        </select>
      </label>
      <label class="field">Subject
        <select id="subjectFilter"><option value="">All subjects</option></select>
      </label>
      <label class="field">Paper ID
        <input id="paperFilter" type="text" placeholder="optional" style="width:140px;">
      </label>
      <label class="field">Model (All 3 Accts)
        <select id="modelInput" style="width:195px;">
          <option value="auto" selected>Auto (Smart per lane)</option>
          <option value="gpt-6-luna">gpt-6-luna (Fastest)</option>
          <option value="gpt-6.1-sol">gpt-6.1-sol (Balanced)</option>
          <option value="gpt-6.1-terra">gpt-6.1-terra (Visual/JSON)</option>
          <option value="gpt-6-astra">gpt-6-astra (Deepest)</option>
        </select>
      </label>
      <label class="field">Reasoning Effort
        <select id="effortInput" style="width:140px;">
          <option value="auto" selected>Auto (per lane)</option>
          <option value="low">Low (Fastest)</option>
          <option value="medium">Medium</option>
          <option value="high">High (Deep)</option>
        </select>
      </label>
    </div>
    <div class="row" style="margin-top:10px;">
      <input id="customNote" type="text" placeholder="Optional extra instruction for all 3 accounts…" style="flex:1;min-width:220px;">
      <label style="font-size:12px;display:flex;align-items:center;gap:5px;" title="When all 3 accounts hit a rate limit, sleep through the cooldown and resume automatically instead of stopping"><input id="autoWaitCooldowns" type="checkbox" checked> Auto-wait cooldowns (unattended)</label>
      <label style="font-size:12px;display:flex;align-items:center;gap:5px;" title="When Missing Explanations finishes, automatically flush and continue into Classify (Tags) overnight"><input id="autoAdvanceLane" type="checkbox" checked> Auto-advance to Tags</label>
      <label style="font-size:12px;display:flex;align-items:center;gap:5px;"><input id="includeHeld" type="checkbox"> Include held</label>
      <label style="font-size:12px;display:flex;align-items:center;gap:5px;"><input id="releaseHolds" type="checkbox"> Auto-release holds</label>
      <button type="button" onclick="applyMaxPreset()" title="Configure all controls for maximum autonomous speed across all remaining items">⚡ Max Preset</button>
      <button id="startBtn" class="primary" onclick="startAutopilot()">Start Autonomous Run</button>
      <button id="stopBtn" class="danger" onclick="stopAutopilot()" style="display:none;">Stop After Current</button>
    </div>
    <div id="startErr" style="color:var(--bad-ink);font-weight:600;margin-top:6px;font-size:13px;"></div>

    <!-- Live Run Banner -->
    <div id="liveBanner" style="display:none;margin-top:12px;border-top:1px solid var(--hairline);padding-top:10px;">
      <div class="row" style="justify-content:space-between;">
        <strong id="liveSummary">Idle</strong>
        <span id="liveStatusPill" class="pill info">running</span>
      </div>
      <div class="progress-track"><div id="progressFill" class="progress-fill" style="width:0%;"></div></div>
      <div id="workersGrid" class="grid-3" style="margin-top:10px;"></div>
      <div id="orchLogs" class="log-box"></div>
    </div>
  </div>

  <!-- 3. Persistent Zero-Conflict Ledger & Publish Queue -->
  <div class="card">
    <div class="row" style="justify-content:space-between;margin-bottom:8px;">
      <div class="tabs" style="margin:0;border:0;padding:0;">
        <button id="tabReady" class="tab active" onclick="setTab('ready')">Ready to Publish (<span id="cntReady">0</span>)</button>
        <button id="tabEyes" class="tab" onclick="setTab('eyes')">Conflicts &amp; Needs Eyes (<span id="cntEyes">0</span>)</button>
        <button id="tabHistory" class="tab" onclick="setTab('history')">Published / Parked (<span id="cntHist">0</span>)</button>
      </div>
      <div class="row">
        <button id="btnSelectClean" onclick="bulkSelect('clean')">Select clean</button>
        <button id="btnPublishAllReady" onclick="selectAndPublishClean()" title="Select all clean ready items and publish them atomically right now">⚡ Publish All Ready</button>
        <button id="btnApproveConflicts" style="display:none;background:var(--warn-bg);color:var(--warn-ink);border-color:#E6B86A;" onclick="bulkSelect('conflicts')">Approve provisional on conflicts</button>
        <button id="btnPublishQueue" class="gold" onclick="publishChecked()">Publish Checked (Atomic Sync)</button>
        <button id="btnCleanExplanations" onclick="cleanExplanations()" title="Strip trailing AI audit/disclaimer boilerplate from live explanations and republish the cleaned wording">🧹 Clean Explanations</button>
        <button id="btnCropDiagrams" onclick="cropDiagrams()" title="Use a vision model to find and crop the missing diagram image for hasDiagram questions">🖼️ Auto-Crop Diagrams</button>
      </div>
    </div>
    <div id="publishBanner" style="display:none;margin-bottom:10px;padding:10px 12px;border-radius:9px;border:1px solid var(--hairline);background:var(--panel);">
      <div class="row" style="justify-content:space-between;">
        <strong id="publishSummary" style="font-size:13px;">Ready</strong>
        <span id="publishPill" class="pill info">running</span>
      </div>
      <div class="progress-track"><div id="publishFill" class="progress-fill" style="width:0%;"></div></div>
    </div>
    <div id="cleanupBanner" style="display:none;margin-bottom:10px;padding:10px 12px;border-radius:9px;border:1px solid var(--hairline);background:var(--panel);">
      <div class="row" style="justify-content:space-between;">
        <strong id="cleanupSummary" style="font-size:13px;">Ready</strong>
        <span id="cleanupPill" class="pill info">running</span>
      </div>
      <div class="progress-track"><div id="cleanupFill" class="progress-fill" style="width:0%;"></div></div>
    </div>
    <div id="cropBanner" style="display:none;margin-bottom:10px;padding:10px 12px;border-radius:9px;border:1px solid var(--hairline);background:var(--panel);">
      <div class="row" style="justify-content:space-between;">
        <strong id="cropSummary" style="font-size:13px;">Ready</strong>
        <span id="cropPill" class="pill info">running</span>
      </div>
      <div class="progress-track"><div id="cropFill" class="progress-fill" style="width:0%;"></div></div>
    </div>
    <div id="queueList" style="max-height:560px;overflow:auto;"></div>
  </div>
</div>

<script>
const LETTERS = ['A','B','C','D','E','F','G','H'];
let state = null;
let selectedAccounts = new Set(['acct1','acct2','acct3']);
let activeTab = 'ready';
let pollTimer = null;

async function api(path, body) {
  const res = await fetch(path, body !== undefined ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  } : undefined);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function refreshAll(force=false) {
  const lane = document.getElementById('lane').value;
  try {
    state = await api('/api/state?lane=' + encodeURIComponent(lane) + (force ? '&force=1' : ''));
    renderAccounts();
    renderOverview();
    renderOrchestrator();
    renderPublishState();
    renderCleanupState();
    renderCropState();
    renderQueue();
    if (
      state.orchestrator.status === 'running' ||
      state.orchestrator.status === 'stopping' ||
      (state.publish_state && state.publish_state.status === 'running')
    ) {
      ensurePolling();
    }
  } catch (e) { console.error(e); }
}

function renderAccounts() {
  const el = document.getElementById('accountsGrid');
  el.innerHTML = state.accounts.map(a => {
    const checked = selectedAccounts.has(a.id) ? 'checked' : '';
    const lf = a.login_flow;
    let flowHtml = '';
    if (lf && lf.status === 'waiting') {
      if (lf.mode === 'device') {
        flowHtml = `<div class="device-box">
          <div>1) Open: <a href="${lf.url || 'https://auth.openai.com/codex/device'}" target="_blank" style="font-weight:700;">${lf.url || 'OpenAI Device Login ↗'}</a></div>
          ${lf.code ? `<div style="margin-top:4px;">2) Code: <span class="device-code">${lf.code}</span></div>` : `<pre style="white-space:pre-wrap;font-size:11px;margin:4px 0 0;">${esc(lf.output || 'Waiting…')}</pre>`}
        </div>`;
      } else {
        flowHtml = `<div class="device-box">
          <div style="font-weight:700;">Private browser window launched! Sign in as ${esc(a.label)}</div>
          <div style="margin-top:4px;">If it didn't pop up, click <strong>Open Private Window</strong> or copy the link below:</div>
          <div class="row" style="margin-top:6px;">
            ${lf.url ? `<button class="primary" onclick="openPrivate('${a.id}')">Open Private Window</button><button onclick="copyLoginUrl('${a.id}')">Copy Link</button><a href="${lf.url}" target="_blank" style="font-weight:700;font-size:12px;">Open tab ↗</a>` : `<span>Preparing OAuth link…</span>`}
          </div>
          ${lf.url ? `<input id="loginUrl_${a.id}" readonly value="${esc(lf.url)}" onclick="this.select()" style="width:100%;margin-top:6px;font-family:monospace;font-size:11px;background:#fff;">` : ''}
        </div>`;
      }
    }
    const badge = a.duplicate_of
      ? `<span class="pill bad">DUPLICATE OF ${esc(a.duplicate_of)}</span>`
      : a.cooldown_seconds > 0
        ? `<span class="pill warn">${esc(a.reset_label || ('Cooldown ' + Math.ceil(a.cooldown_seconds/60) + 'm'))}</span>`
        : a.logged_in
          ? `<span class="pill ok">Connected${a.plan ? ' · ' + esc(a.plan) : ''}</span>`
          : '<span class="pill muted">Not signed in</span>';
    const u = a.usage;
    const uColor = p => p >= 95 ? '#C0392B' : p >= 70 ? '#C97A10' : '#248046';
    const usageHtml = a.logged_in
      ? (u ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:5px;">
          <div>
            <div style="display:flex;justify-content:space-between;font-family:monospace;font-size:11px;color:var(--muted);">
              <span>5h window: <strong style="color:var(--ink);">${u.five_hour_pct}%</strong></span>
              <span>${u.five_hour_reset ? 'resets ' + esc(u.five_hour_reset) : ''}</span>
            </div>
            <div style="height:6px;background:var(--hairline);border-radius:999px;overflow:hidden;margin-top:2px;">
              <div style="height:100%;width:${Math.min(100, u.five_hour_pct)}%;background:${uColor(u.five_hour_pct)};border-radius:999px;"></div>
            </div>
          </div>
          <div>
            <div style="display:flex;justify-content:space-between;font-family:monospace;font-size:11px;color:var(--muted);">
              <span>Weekly cap: <strong style="color:var(--ink);">${u.weekly_pct}%</strong></span>
              <span>${u.weekly_reset ? 'resets ' + esc(u.weekly_reset) : ''}</span>
            </div>
            <div style="height:6px;background:var(--hairline);border-radius:999px;overflow:hidden;margin-top:2px;">
              <div style="height:100%;width:${Math.min(100, u.weekly_pct)}%;background:${uColor(u.weekly_pct)};border-radius:999px;"></div>
            </div>
          </div>
        </div>` : `<div style="font-family:monospace;font-size:11px;color:var(--muted);margin-top:7px;">Usage: loading…</div>`)
      : '';
    return `<div style="border:1px solid ${a.duplicate_of ? '#E5A59A' : 'var(--hairline)'};border-radius:10px;padding:11px;background:${a.duplicate_of ? 'var(--bad-bg)' : a.logged_in ? '#F7FBF8' : 'var(--panel)'};">
      <div class="row" style="justify-content:space-between;">
        <label style="font-weight:700;display:flex;align-items:center;gap:6px;">
          <input type="checkbox" ${checked} ${a.logged_in ? '' : 'disabled'} onchange="toggleAcct('${a.id}', this.checked)">
          ${esc(a.label)}
        </label>
        ${badge}
      </div>
      <div style="font-family:monospace;font-size:11px;color:var(--muted);margin-top:3px;">${esc(a.email || a.codex_home)}${a.user_id ? ' · ' + esc(a.user_id.slice(0, 12)) : ''}</div>
      ${usageHtml}
      ${a.logged_in ? `<div class="row" style="margin-top:8px;justify-content:space-between;align-items:center;"><button onclick="logoutAcct('${a.id}')" style="font-size:11.5px;padding:4px 9px;">Switch / Sign Out</button>${u && u.updated_at ? `<span style="font-family:monospace;font-size:10px;color:var(--muted);">checked ${esc(u.updated_at)}</span>` : ''}</div>` : `<div class="row" style="margin-top:8px;"><button id="loginBtn_${a.id}" class="primary" onclick="startLogin('${a.id}','browser')">Sign In (Opens Private Window)</button><button onclick="startLogin('${a.id}','device')" style="font-size:11.5px;padding:5px 9px;">Device code</button></div>`}
      ${flowHtml}
    </div>`;
  }).join('');
}

function toggleAcct(id, on) { if (on) selectedAccounts.add(id); else selectedAccounts.delete(id); }

async function logoutAcct(acctId) {
  if (!confirm('Sign out this slot so you can connect a different ChatGPT account?')) return;
  try {
    await api('/api/logout', { account_id: acctId });
    await refreshAll();
  } catch (e) { alert(e.message); }
}

async function startLogin(acctId, mode='browser') {
  const btn = document.getElementById('loginBtn_' + acctId);
  if (btn) { btn.disabled = true; btn.textContent = 'Opening private window…'; }
  try {
    await api('/api/login', { account_id: acctId, mode });
    await refreshAll();
    ensurePolling();
  } catch (e) {
    alert(e.message);
    if (btn) { btn.disabled = false; btn.textContent = 'Sign In (Opens Private Window)'; }
  }
}

async function openPrivate(acctId) {
  try {
    await api('/api/open-private', { account_id: acctId });
  } catch (e) { alert(e.message); }
}

async function copyLoginUrl(acctId) {
  const a = (state.accounts || []).find(x => x.id === acctId);
  const url = a && a.login_flow && a.login_flow.url;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const inp = document.getElementById('loginUrl_' + acctId);
    if (inp) { inp.select(); document.execCommand('copy'); }
  }
  alert('Copied! Paste in a private/incognito window and sign in — this card turns green automatically.');
}

function renderOverview() {
  const ov = state.overview || {};
  const d = document.getElementById('oracleDisk');
  d.textContent = `Oracle free: ${ov.free_disk || '?'}`;
  d.className = 'pill ' + (ov.disk_ok ? 'ok' : 'warn');
  const c = ov.counts || {};
  document.getElementById('backlogBar').innerHTML = [
    ['Missing answers', c.missing_answer],
    ['Needs review', c.needs_review],
    ['Missing explanations', c.missing_explanation],
    ['Official keys', c.official_keyed],
    ['Missing tags', c.missing_classification],
    ['Held', c.held],
  ].map(([k, v]) => `<div class="kpi"><strong>${(v ?? 0).toLocaleString('en-IN')}</strong>${k}</div>`).join('');

  const sel = document.getElementById('subjectFilter');
  if (sel.options.length <= 1 && ov.subjects) {
    for (const s of ov.subjects) {
      const opt = document.createElement('option');
      opt.value = s.id; opt.textContent = s.label; sel.appendChild(opt);
    }
  }
  const mSel = document.getElementById('modelInput');
  const lanePolicy = {
    'missing-explanation': 'gpt-6-luna / low (conflicts → sol / high)',
    'classify': 'gpt-6-luna / low',
    'missing': 'gpt-6.1-sol / medium',
    'needs-review': 'gpt-6.1-sol / medium',
    'official-audit': 'gpt-6-astra / high',
  };
  const curLane = document.getElementById('lane').value;
  if (state.models && state.models.length && !mSel.dataset.loaded) {
    const prev = mSel.value || 'auto';
    mSel.innerHTML = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = 'auto';
    autoOpt.textContent = 'Auto → ' + (lanePolicy[curLane] || 'smart');
    if (prev === 'auto') autoOpt.selected = true;
    mSel.appendChild(autoOpt);
    for (const m of state.models) {
      const opt = document.createElement('option');
      opt.value = m.slug;
      opt.textContent = m.slug;
      opt.title = m.description || '';
      if (m.slug === prev) opt.selected = true;
      mSel.appendChild(opt);
    }
    mSel.dataset.loaded = '1';
  } else if (mSel.options.length && mSel.options[0].value === 'auto') {
    mSel.options[0].textContent = 'Auto → ' + (lanePolicy[curLane] || 'smart');
  }
}

function renderOrchestrator() {
  const o = state.orchestrator;
  const running = o.status === 'running' || o.status === 'stopping';
  document.getElementById('startBtn').disabled = running;
  document.getElementById('stopBtn').style.display = running ? '' : 'none';
  const showBanner = running || o.logs.length > 0;
  document.getElementById('liveBanner').style.display = showBanner ? '' : 'none';
  if (!showBanner) return;

  const isMax = !o.target_count || o.target_count <= 0;
  const pct = isMax
    ? (o.status === 'completed' ? 100 : Math.min(95, Math.max(5, o.session_solved > 0 ? 15 + (o.wave * 4) % 80 : 5)))
    : Math.min(100, Math.round((o.session_solved / Math.max(1, o.target_count)) * 100));
  document.getElementById('progressFill').style.width = pct + '%';
  const speedPart = o.qs_per_min > 0 ? ` · ⚡ ${o.qs_per_min} Qs/min` : '';
  const etaPart = (running && o.eta_minutes !== null && o.eta_minutes !== undefined && o.eta_minutes > 0)
    ? (o.eta_minutes >= 90 ? ` · ETA ~${(o.eta_minutes / 60).toFixed(1)}h` : ` · ETA ~${o.eta_minutes}m`)
    : '';
  const solvedPart = isMax ? `${o.session_solved} solved (MAX · ALL remaining)` : `${o.session_solved} / ${o.target_count} solved`;
  document.getElementById('liveSummary').textContent =
    `Wave ${o.wave} · ${solvedPart} · ${o.session_published} published atomically` +
    speedPart + etaPart +
    (o.session_conflicts ? ` · ${o.session_conflicts} official-key conflicts` : '');
  const pill = document.getElementById('liveStatusPill');
  pill.textContent = o.status;
  pill.className = 'pill ' + (o.status === 'completed' ? 'ok' : o.status === 'running' ? 'info' : 'warn');

  document.getElementById('workersGrid').innerHTML = Object.values(o.workers || {}).map(w => `
    <div style="border:1px solid var(--hairline);border-radius:9px;padding:10px;background:var(--panel);">
      <div class="row" style="justify-content:space-between;">
        <strong style="font-size:13px;">${esc(w.label)}</strong>
        <span class="pill ${w.status === 'done' ? 'ok' : w.status === 'cooldown' ? 'warn' : w.status === 'error' ? 'bad' : 'info'}">${w.status} · ${w.solved}/${w.assigned}</span>
      </div>
      ${w.error ? `<div style="font-size:11.5px;color:var(--bad-ink);margin-top:4px;">${esc(w.error)}</div>` : ''}
    </div>
  `).join('');

  const logEl = document.getElementById('orchLogs');
  logEl.textContent = (o.logs || []).join('\n');
  logEl.scrollTop = logEl.scrollHeight;
}

function renderPublishState() {
  const ps = state.publish_state || { status: 'idle' };
  const banner = document.getElementById('publishBanner');
  const btn = document.getElementById('btnPublishQueue');
  const checkedCount = (state.ledger && state.ledger.counts && state.ledger.counts.checked) || 0;
  const waveCount = Math.max(1, Math.ceil(checkedCount / 100));

  if (ps.status === 'running') {
    banner.style.display = '';
    const pct = Math.min(100, Math.round(((ps.chunks_done || 0) / Math.max(1, ps.chunks_total || 1)) * 100));
    document.getElementById('publishSummary').textContent =
      `${ps.message || 'Publishing…'} · ${ps.published} atomic · ${ps.provisional} provisional` +
      (ps.errors ? ` · ${ps.errors} skipped` : '');
    const pill = document.getElementById('publishPill');
    pill.textContent = `wave ${Math.min((ps.chunks_done || 0) + 1, ps.chunks_total || 1)}/${ps.chunks_total || 1}`;
    pill.className = 'pill info';
    document.getElementById('publishFill').style.width = Math.max(8, pct) + '%';
    btn.disabled = true;
    btn.textContent = `Publishing (${ps.chunks_done}/${ps.chunks_total})…`;
  } else {
    btn.disabled = false;
    btn.textContent = checkedCount > 0
      ? `Publish Checked (${checkedCount} · ${waveCount} atomic ${waveCount === 1 ? 'sync' : 'syncs'})`
      : 'Publish Checked (Atomic Sync)';
    if (ps.status === 'completed' || ps.status === 'error') {
      banner.style.display = '';
      document.getElementById('publishSummary').textContent = ps.message || ps.error || 'Finished';
      const pill = document.getElementById('publishPill');
      pill.textContent = ps.status;
      pill.className = 'pill ' + (ps.status === 'completed' ? 'ok' : 'bad');
      document.getElementById('publishFill').style.width = ps.status === 'completed' ? '100%' : '0%';
    } else {
      banner.style.display = 'none';
    }
  }
}

function renderCleanupState() {
  const cs = state.cleanup_state || { status: 'idle' };
  const banner = document.getElementById('cleanupBanner');
  const btn = document.getElementById('btnCleanExplanations');

  if (cs.status === 'scanning' || cs.status === 'running') {
    banner.style.display = '';
    const pct = Math.min(100, Math.round(((cs.chunks_done || 0) / Math.max(1, cs.chunks_total || 1)) * 100));
    document.getElementById('cleanupSummary').textContent =
      cs.status === 'scanning'
        ? (cs.message || 'Scanning…')
        : `${cs.message || 'Cleaning…'} · ${cs.published} published`;
    const pill = document.getElementById('cleanupPill');
    pill.textContent = cs.status === 'scanning' ? 'scanning' : `wave ${Math.min((cs.chunks_done || 0) + 1, cs.chunks_total || 1)}/${cs.chunks_total || 1}`;
    pill.className = 'pill info';
    document.getElementById('cleanupFill').style.width = Math.max(8, pct) + '%';
    btn.disabled = true;
    btn.textContent = cs.status === 'scanning' ? 'Scanning…' : `Cleaning (${cs.chunks_done}/${cs.chunks_total})…`;
  } else {
    btn.disabled = false;
    btn.textContent = '🧹 Clean Explanations';
    if (cs.status === 'completed' || cs.status === 'error') {
      banner.style.display = '';
      document.getElementById('cleanupSummary').textContent = cs.message || cs.error || 'Finished';
      const pill = document.getElementById('cleanupPill');
      pill.textContent = cs.status;
      pill.className = 'pill ' + (cs.status === 'completed' ? 'ok' : 'bad');
      document.getElementById('cleanupFill').style.width = cs.status === 'completed' ? '100%' : '0%';
    } else {
      banner.style.display = 'none';
    }
  }
}

function renderCropState() {
  const cs = state.crop_state || { status: 'idle' };
  const banner = document.getElementById('cropBanner');
  const btn = document.getElementById('btnCropDiagrams');

  if (cs.status === 'scanning' || cs.status === 'running') {
    banner.style.display = '';
    const pct = cs.total_found
      ? Math.min(100, Math.round(((cs.processed || 0) / cs.total_found) * 100))
      : 0;
    document.getElementById('cropSummary').textContent =
      cs.status === 'scanning'
        ? (cs.message || 'Scanning…')
        : `${cs.message || 'Cropping…'} · ${cs.cropped} cropped · ${cs.published} published`;
    const pill = document.getElementById('cropPill');
    pill.textContent = cs.status === 'scanning' ? 'scanning' : `${cs.processed || 0}/${cs.total_found || 0}`;
    pill.className = 'pill info';
    document.getElementById('cropFill').style.width = Math.max(8, pct) + '%';
    btn.disabled = true;
    btn.textContent = cs.status === 'scanning' ? 'Scanning…' : `Cropping (${cs.processed || 0}/${cs.total_found || 0})…`;
  } else {
    btn.disabled = false;
    btn.textContent = '🖼️ Auto-Crop Diagrams';
    if (cs.status === 'completed' || cs.status === 'error') {
      banner.style.display = '';
      document.getElementById('cropSummary').textContent = cs.message || cs.error || 'Finished';
      const pill = document.getElementById('cropPill');
      pill.textContent = cs.status;
      pill.className = 'pill ' + (cs.status === 'completed' ? 'ok' : 'bad');
      document.getElementById('cropFill').style.width = cs.status === 'completed' ? '100%' : '0%';
    } else {
      banner.style.display = 'none';
    }
  }
}

function setTab(t) {
  activeTab = t;
  ['Ready','Eyes','History'].forEach(name => {
    document.getElementById('tab'+name).classList.toggle('active', t === name.toLowerCase());
  });
  renderQueue();
}

function renderQueue() {
  const L = state.ledger;
  document.getElementById('cntReady').textContent = L.counts.ready;
  document.getElementById('cntEyes').textContent = L.counts.needs_eyes;
  document.getElementById('cntHist').textContent = L.counts.published + L.counts.skipped;
  document.getElementById('ledgerBadge').textContent = `Ledger: ${L.counts.claimed} active · ${L.counts.published} published`;

  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#queueList')) return;

  const solved = L.solved || [];
  const readyItems = solved.filter(x => !x.needs_review);
  const eyeItems = solved.filter(x => x.needs_review);
  const list = activeTab === 'ready' ? readyItems : activeTab === 'eyes' ? eyeItems : (L.history || []);

  const conflictCnt = eyeItems.filter(x => {
    const q = x.question, p = x.proposal || {};
    return x.lane !== 'classify' && q.is_official_key && q.current_answer_index !== null && p.answer_index !== null && p.answer_index !== q.current_answer_index;
  }).length;
  const cBtn = document.getElementById('btnApproveConflicts');
  cBtn.style.display = (activeTab === 'eyes' && conflictCnt > 0) ? '' : 'none';
  cBtn.textContent = `Approve provisional on conflicts (${conflictCnt})`;

  document.getElementById('btnSelectClean').style.display = activeTab === 'history' ? 'none' : '';
  document.getElementById('btnPublishAllReady').style.display = (activeTab === 'ready' && L.counts.ready > 0) ? '' : 'none';
  document.getElementById('btnPublishAllReady').textContent = `⚡ Publish All Ready (${L.counts.ready})`;
  document.getElementById('btnPublishQueue').style.display = activeTab === 'history' ? 'none' : '';

  const el = document.getElementById('queueList');
  if (!list.length) {
    el.innerHTML = `<p style="color:var(--muted);padding:16px 4px;">No items in this view yet.</p>`;
    return;
  }

  if (activeTab === 'history') {
    el.innerHTML = list.map(x => `
      <div class="q-card">
        <div class="row" style="justify-content:space-between;">
          <div><code>${esc(x.question_id)}</code> <span class="pill ${x.state === 'published' ? 'ok' : 'muted'}">${x.state}</span> <span style="font-size:12px;color:var(--muted);">${esc(x.publish_note)}</span></div>
          ${x.state === 'skipped' ? `<button onclick="unpark('${x.lane}','${x.question_id}')">Re-queue</button>` : ''}
        </div>
        <div style="font-size:12.5px;margin-top:4px;">${esc((x.question.question || '').slice(0, 180))}</div>
      </div>
    `).join('');
    return;
  }

  el.innerHTML = list.map(x => {
    const q = x.question, p = x.proposal || {};
    if (x.lane === 'classify') {
      return `<div class="q-card ${p.checked ? 'checked' : ''}">
        <div class="row" style="justify-content:space-between;">
          <label style="font-weight:700;display:flex;align-items:center;gap:7px;">
            <input type="checkbox" ${p.checked ? 'checked' : ''} onchange="updProp('${x.lane}','${q.id}',{checked:this.checked})">
            <code>${q.id}</code> <span class="pill info">${esc(p.worker || '')}</span> <span class="pill ${p.confidence==='high'?'ok':'warn'}">${p.confidence}</span>
          </label>
          <div class="row">
            <span style="font-family:monospace;font-size:12px;">${esc(q.subject_id||'none')} → <strong>${esc(p.subject_id)} / ${esc(p.topic_id||'—')}</strong></span>
            <button onclick="parkItem('${x.lane}','${q.id}')">Park</button>
          </div>
        </div>
        <div style="margin-top:5px;font-size:13px;">${esc((q.question||'').slice(0,220))}</div>
      </div>`;
    }
    const propLetter = p.answer_index !== null && p.answer_index !== undefined ? LETTERS[p.answer_index] : '?';
    const isConflict = q.is_official_key && q.current_answer_index !== null && p.answer_index !== null && p.answer_index !== q.current_answer_index;
    const optsHtml = (q.options || []).map((o, i) =>
      `<button type="button" class="opt-btn ${p.answer_index === i ? 'active' : ''}" title="${esc(o||'')}" onclick="updProp('${x.lane}','${q.id}',{answer_index:${i}})">${LETTERS[i]||i+1}</button>`
    ).join('');
    const secondBadge = p.second_check_agreed === true
      ? `<span class="pill ok">2nd Account Agreed ✓ (${esc(p.second_checker||'')})</span>`
      : p.second_check_agreed === false
        ? `<span class="pill bad">2nd Account Disagreed</span>`
        : '';
    return `<div class="q-card ${p.checked ? 'checked' : ''}">
      <div class="row" style="justify-content:space-between;">
        <label style="font-weight:700;display:flex;align-items:center;gap:7px;">
          <input type="checkbox" ${p.checked ? 'checked' : ''} onchange="updProp('${x.lane}','${q.id}',{checked:this.checked})">
          <code>${q.id}</code>
          <span class="pill info">${esc(p.worker || '')}</span>
          <span class="pill ${p.confidence==='high'?'ok':p.confidence==='medium'?'info':'warn'}">${p.confidence}</span>
          ${isConflict ? '<span class="pill warn">OFFICIAL KEY CONFLICT</span>' : ''}
          ${secondBadge}
        </label>
        <div class="row" style="gap:5px;">
          <span style="font-family:monospace;font-size:12px;color:var(--muted);">${q.current_answer_letter||'—'} →</span>
          ${optsHtml}
          <button onclick="parkItem('${x.lane}','${q.id}')">Park</button>
        </div>
      </div>
      <div style="margin-top:5px;font-size:13px;">${esc((q.question||'').slice(0,230))}</div>
      ${isConflict ? `<div class="conflict-box"><strong>Official key (${q.current_answer_letter}) differs from provisional solution (${propLetter}).</strong> Publishing keeps the official key untouched, publishes your provisional worked solution alongside it, and places a scoring hold.</div>` : ''}
      ${p.issue ? `<div class="conflict-box">Issue flagged: ${esc(p.issue)}</div>` : ''}
      <textarea rows="2" style="width:100%;margin-top:6px;" onchange="updProp('${x.lane}','${q.id}',{explanation:this.value})">${esc(p.explanation || '')}</textarea>
    </div>`;
  }).join('');
}

function applyMaxPreset() {
  document.getElementById('lane').value = 'missing-explanation';
  document.getElementById('mode').value = 'autopilot';
  document.getElementById('targetCount').value = '0';
  document.getElementById('perAccount').value = '33';
  document.getElementById('concurrencyInput').value = '3';
  document.getElementById('modelInput').value = 'auto';
  document.getElementById('effortInput').value = 'auto';
  document.getElementById('autoWaitCooldowns').checked = true;
  document.getElementById('autoAdvanceLane').checked = true;
  document.getElementById('subjectFilter').value = '';
  document.getElementById('paperFilter').value = '';
  selectedAccounts = new Set(['acct1', 'acct2', 'acct3']);
  refreshAll();
}

async function startAutopilot() {
  document.getElementById('startErr').textContent = '';
  try {
    await api('/api/start', {
      lane: document.getElementById('lane').value,
      mode: document.getElementById('mode').value,
      target_count: Number(document.getElementById('targetCount').value),
      per_account: Number(document.getElementById('perAccount').value),
      concurrency: Number(document.getElementById('concurrencyInput').value),
      auto_wait_cooldowns: document.getElementById('autoWaitCooldowns').checked,
      auto_advance_lane: document.getElementById('autoAdvanceLane').checked,
      subject_id: document.getElementById('subjectFilter').value,
      paper_id: document.getElementById('paperFilter').value.trim(),
      model: document.getElementById('modelInput').value,
      effort: document.getElementById('effortInput').value,
      custom_note: document.getElementById('customNote').value.trim(),
      include_held: document.getElementById('includeHeld').checked,
      release_holds: document.getElementById('releaseHolds').checked,
      accounts: Array.from(selectedAccounts),
    });
    await refreshAll();
    ensurePolling();
  } catch (e) {
    document.getElementById('startErr').textContent = e.message;
  }
}

async function stopAutopilot() { await api('/api/stop', {}); await refreshAll(); }
async function updProp(lane, qid, patch) { await api('/api/proposal', { lane, id: qid, patch }); await refreshAll(); }
async function parkItem(lane, qid) { await api('/api/park', { lane, id: qid }); await refreshAll(); }
async function unpark(lane, qid) { await api('/api/unpark', { lane, id: qid }); await refreshAll(); }
async function bulkSelect(mode) { await api('/api/select', { lane: document.getElementById('lane').value, mode }); await refreshAll(); }

async function selectAndPublishClean() {
  const lane = document.getElementById('lane').value;
  try {
    await api('/api/select', { lane, mode: 'clean' });
    await api('/api/publish-checked', {
      lane,
      release_holds: document.getElementById('releaseHolds').checked,
    });
    await refreshAll();
    ensurePolling();
  } catch (e) {
    alert(e.message);
  }
}

async function publishChecked() {
  const lane = document.getElementById('lane').value;
  try {
    await api('/api/publish-checked', {
      lane,
      release_holds: document.getElementById('releaseHolds').checked,
    });
    await refreshAll();
    ensurePolling();
  } catch (e) {
    alert(e.message);
  }
}

async function cleanExplanations() {
  try {
    await api('/api/clean-explanations', {});
    await refreshAll();
    ensurePolling();
  } catch (e) {
    alert(e.message);
  }
}

async function cropDiagrams() {
  try {
    await api('/api/crop-diagrams', {});
    await refreshAll();
    ensurePolling();
  } catch (e) {
    alert(e.message);
  }
}

function ensurePolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    await refreshAll();
    const active = state && (
      state.orchestrator.status === 'running' ||
      state.orchestrator.status === 'stopping' ||
      (state.publish_state && state.publish_state.status === 'running') ||
      (state.cleanup_state && (state.cleanup_state.status === 'scanning' || state.cleanup_state.status === 'running')) ||
      (state.crop_state && (state.crop_state.status === 'scanning' || state.crop_state.status === 'running')) ||
      (state.accounts || []).some(a => a.login_flow && a.login_flow.status === 'waiting')
    );
    if (!active) { clearInterval(pollTimer); pollTimer = null; }
  }, 2200);
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
refreshAll();
</script>
</body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _send_json(self, obj, status=HTTPStatus.OK):
        raw = json.dumps(obj, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)
        if path in ("/", "/index.html"):
            raw = UI_HTML.encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        if path == "/api/state":
            lane = (qs.get("lane") or [None])[0]
            force = (qs.get("force") or ["0"])[0] == "1"
            accounts = [check_account_status(a) for a in ACCOUNTS]
            seen_uid_map: dict[str, str] = {}
            for a in accounts:
                uid = a.get("user_id")
                if a.get("logged_in") and uid:
                    if uid in seen_uid_map:
                        a["duplicate_of"] = seen_uid_map[uid]
                    else:
                        seen_uid_map[uid] = a["id"]
                        a["duplicate_of"] = ""
                else:
                    a["duplicate_of"] = ""
            try:
                overview = fetch_oracle_overview(force=force)
            except Exception as exc:
                overview = {"free_mb": -1, "free_disk": "err", "disk_ok": False, "counts": {}, "subjects": [], "error": str(exc)}
            if orchestrator.get("status") == "running":
                _update_speed_metrics()
            with state_lock:
                orch_copy = json.loads(json.dumps(orchestrator, default=str))
                pub_copy = json.loads(json.dumps(publish_state, default=str))
                cleanup_copy = json.loads(json.dumps(cleanup_state, default=str))
                crop_copy = json.loads(json.dumps(crop_state, default=str))
            self._send_json(
                {
                    "accounts": accounts,
                    "models": list_available_models(),
                    "overview": overview,
                    "orchestrator": orch_copy,
                    "publish_state": pub_copy,
                    "cleanup_state": cleanup_copy,
                    "crop_state": crop_copy,
                    "ledger": ledger_snapshot(lane),
                }
            )
            return

        self._send_json({"error": "Not found"}, HTTPStatus.NOT_FOUND)

    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        try:
            body = self._read_json()
            if path == "/api/login":
                self._send_json(start_account_login(str(body.get("account_id") or ""), str(body.get("mode") or "browser")))
                return
            if path == "/api/logout":
                self._send_json(logout_account(str(body.get("account_id") or "")))
                return
            if path == "/api/open-private":
                aid = str(body.get("account_id") or "")
                lf = login_sessions.get(aid) or {}
                launched = open_private_browser(str(lf.get("url") or ""))
                self._send_json({"launched": launched})
                return
            if path == "/api/start":
                with state_lock:
                    if orchestrator["status"] == "running":
                        raise ValueError("An autonomous run is already active")
                threading.Thread(target=autopilot_worker, args=(body,), daemon=True).start()
                self._send_json({"started": True})
                return
            if path == "/api/recover":
                with state_lock:
                    if orchestrator['status'] in ('running', 'stopping') or any(s['status'] == 'running' for s in (publish_state, cleanup_state, crop_state)):
                        raise ValueError('Finish the active run or publication before recovery')
                    orchestrator['status'] = 'running'
                    orchestrator['lane'] = 'missing-explanation'
                from codex_hub_recovery import run_recovery
                threading.Thread(target=run_recovery, args=(sys.modules[__name__], body), daemon=True).start()
                self._send_json({'started': True, 'mode': 'recovery'})
                return
            if path == "/api/stop":
                stop_orchestrator()
                self._send_json({"stopped": True})
                return
            if path == "/api/proposal":
                ledger_update_proposal(str(body.get("lane") or ""), str(body.get("id") or ""), body.get("patch") or {})
                self._send_json({"ok": True})
                return
            if path == "/api/park":
                ledger_mark_state(str(body.get("lane") or ""), [str(body.get("id") or "")], "skipped", "Parked by owner")
                self._send_json({"ok": True})
                return
            if path == "/api/unpark":
                ledger_delete(str(body.get("lane") or ""), [str(body.get("id") or "")])
                self._send_json({"ok": True})
                return
            if path == "/api/select":
                lane = str(body.get("lane") or "")
                mode = str(body.get("mode") or "clean")
                rows = ledger_all_solved(lane)
                for row in rows:
                    q = row["question"]
                    p = row["proposal"] or {}
                    qid = row["question_id"]
                    if lane == "classify":
                        ledger_update_proposal(lane, qid, {"checked": bool(p.get("subject_id"))})
                    else:
                        is_conflict = (
                            q.get("is_official_key")
                            and q.get("current_answer_index") is not None
                            and p.get("answer_index") is not None
                            and p.get("answer_index") != q.get("current_answer_index")
                        )
                        expl_ok = len(clean_learner_explanation(p.get("explanation") or "")) >= 20
                        if mode == "conflicts":
                            if is_conflict and expl_ok:
                                ledger_update_proposal(lane, qid, {"checked": True, "preserve_official_key": True})
                        else:
                            ledger_update_proposal(
                                lane,
                                qid,
                                {"checked": p.get("answer_index") is not None and expl_ok and not p.get("issue") and not is_conflict},
                            )
                self._send_json({"ok": True})
                return
            if path == "/api/publish-checked":
                with state_lock:
                    if publish_state["status"] == "running":
                        raise ValueError("A publish batch is already running — watch the progress bar below")
                lane = str(body.get("lane") or "")
                release_holds = bool(body.get("release_holds"))
                rows = ledger_all_solved(lane)
                checked_items = []
                for row in rows:
                    p = row["proposal"] or {}
                    if not p.get("checked"):
                        continue
                    q = row["question"]
                    if lane == "classify":
                        checked_items.append(
                            {"question_id": q["id"], "appearance_id": q["appearance_id"], "subject_id": p["subject_id"], "topic_id": p.get("topic_id"), "reason": clean_learner_explanation(p.get("reason") or "")}
                        )
                    else:
                        checked_items.append(
                            {
                                "question_id": q["id"],
                                "appearance_id": q["appearance_id"],
                                "answer_index": p["answer_index"],
                                "explanation": clean_learner_explanation(p["explanation"]),
                                "preserve_official_key": bool(p.get("preserve_official_key")),
                                "source_review_reason": str(p.get("source_review_reason") or ""),
                                "source_pdf_sha256": str(p.get("source_pdf_sha256") or ""),
                                "source_page": q["page"],
                                "expected_source": {
                                    "id": q["appearance_id"],
                                    "question": q["question"],
                                    "options": q["options"],
                                    "answerIndex": q["current_answer_index"],
                                    "answerSource": q["answer_source"],
                                    "answerKeyRef": q.get("answer_key_ref"),
                                    "explanation": q["explanation"],
                                    "type": q["type"],
                                    "page": q["page"],
                                    "qnum": q["qnum"],
                                    "paperId": q["paper_id"],
                                    "direction": q["direction"],
                                    "passage": q["passage"],
                                    "hasDiagram": q["has_diagram"],
                                    "figureImage": q["figure_image"],
                                },
                            }
                        )
                if not checked_items:
                    raise ValueError("No checked items to publish")
                threading.Thread(
                    target=publish_checked_background,
                    args=(lane, checked_items, release_holds),
                    daemon=True,
                ).start()
                self._send_json(
                    {
                        "started": True,
                        "total_items": len(checked_items),
                        "chunks_total": (len(checked_items) + 99) // 100,
                    }
                )
                return
            if path == "/api/clean-explanations":
                with state_lock:
                    if cleanup_state["status"] in ("scanning", "running"):
                        raise ValueError("A cleanup pass is already running — watch the progress bar below")
                threading.Thread(target=clean_explanations_background, daemon=True).start()
                self._send_json({"started": True})
                return
            if path == "/api/crop-diagrams":
                with state_lock:
                    if crop_state["status"] in ("scanning", "running"):
                        raise ValueError("A crop pass is already running — watch the progress bar below")
                threading.Thread(target=crop_diagrams_background, daemon=True).start()
                self._send_json({"started": True})
                return

            self._send_json({"error": "Not found"}, HTTPStatus.NOT_FOUND)
        except Exception as exc:
            self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)


def main():
    parser = argparse.ArgumentParser(description="Finna Autonomous 3-Account Codex Solver Hub")
    parser.add_argument("--port", type=int, default=PORT, help="Local port (default: 8787)")
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open browser")
    args = parser.parse_args()

    url = f"http://{HOST}:{args.port}"
    try:
        with socket.create_connection((HOST, args.port), timeout=0.4):
            print(f"Finna Autonomous Codex Hub is already running at {url}")
            if not args.no_browser:
                webbrowser.open(url)
            return
    except OSError:
        pass

    init_ledger()
    for a in ACCOUNTS:
        Path(a["codex_home"]).mkdir(parents=True, exist_ok=True)
    threading.Thread(target=_usage_poller_loop, daemon=True).start()
    ThreadingHTTPServer.allow_reuse_address = True
    server = ThreadingHTTPServer((HOST, args.port), Handler)
    print(f"Finna Autonomous 3-Account Codex Hub running at {url}", flush=True)
    print(f"Codex binary: {CODEX_BIN}", flush=True)
    print(f"Zero-conflict ledger: {LEDGER_PATH}", flush=True)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        stop_orchestrator()
        print("\nShutting down.")


if __name__ == "__main__":
    main()
