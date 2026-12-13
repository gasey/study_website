#!/usr/bin/env python3
"""Publish aggregate Hub health to its existing Oracle worker-health row only."""
import argparse
import json
import subprocess
import time
import urllib.request

HOST='ubuntu@152.67.31.231'


def snapshot():
    with urllib.request.urlopen('http://127.0.0.1:8788/api/monitor',timeout=15) as response:
        monitor=json.load(response)
    raw=monitor.get('raw') or {}
    run=raw.get('orchestrator') or {}
    accounts=[a for a in raw.get('accounts',[]) if a.get('logged_in')]
    return {
        'status':str(run.get('status') or 'idle'),
        'lane':str(run.get('lane') or 'missing-explanation'),
        'reviewed':int(run.get('session_solved') or 0),
        'published':int(run.get('session_published') or 0),
        'disagreements':int(run.get('session_conflicts') or 0),
        'active_accounts':sum(int(a.get('cooldown_seconds') or 0)==0 for a in accounts),
        'cooling_accounts':sum(int(a.get('cooldown_seconds') or 0)>0 for a in accounts),
        'error':bool(run.get('error')),
    }


def publish(data):
    payload=json.dumps(data,separators=(',',':')).replace("'","''")
    sql=("INSERT INTO review_worker_health(worker_id,seen_at,status) VALUES"
         "('codex-hub-recovery',now(),'"+payload+"') ON CONFLICT(worker_id) "
         "DO UPDATE SET seen_at=EXCLUDED.seen_at,status=EXCLUDED.status;")
    result=subprocess.run(['ssh','-o','BatchMode=yes','-o','ConnectTimeout=10',HOST,
        'sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA -d mpsc'],
        input=sql,text=True,capture_output=True,timeout=30)
    if result.returncode:
        raise RuntimeError('Oracle health checkpoint failed: '+result.stderr[-500:])


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--once',action='store_true')
    args=parser.parse_args()
    while True:
        try:
            data=snapshot();publish(data)
            if args.once:print(json.dumps(data))
        except Exception as exc:
            print(str(exc),flush=True)
            if args.once:raise
        if args.once:return
        time.sleep(30)


if __name__=='__main__':main()
