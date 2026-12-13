#!/usr/bin/env python3
"""Bounded owner-delegated SSH intake. No login sessions or publication override.

Only the frozen five V2 operations are supported. Run as root on Oracle after
installing a root-owned packet. The ordinary application handlers perform the
mutations as the explicitly delegated owner; supplemental events identify SSH
maintenance and its authorization. No HTTP endpoint is added.
"""
import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
from urllib.parse import urlsplit

OWNER_EMAIL = 'hruaitluangasailo20@gmail.com'
OPERATOR = 'operator:owner-current-affairs'
OPERATIONS = (
    ('reject', 4, 'reject-governor-4.json'),
    ('propose', None, 'governor-replacement.json'),
    ('reject', 2, 'reject-talash-2.json'),
    ('propose', None, 'talash-replacement.json'),
    ('propose', None, 'silver-notice-proposal.json'),
)


def protected_file(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError('Operator packet files must be root-owned regular files, mode 0600 or stricter')
    return path.read_bytes()


def load_packet(directory):
    manifest = json.loads(protected_file(directory / 'operator-manifest.json'))
    if manifest['owner_email'] != OWNER_EMAIL or len(manifest['authorization']) < 20:
        raise ValueError('Unexpected owner binding or missing owner authorization')
    if manifest['operations'] != [list(x) for x in OPERATIONS]:
        raise ValueError('Only the exact five reviewed V2 intake operations are allowed')
    payloads = {}
    for _, _, filename in OPERATIONS:
        raw = protected_file(directory / filename)
        if hashlib.sha256(raw).hexdigest() != manifest['files'][filename]:
            raise ValueError('A reviewed payload changed: ' + filename)
        payloads[filename] = json.loads(raw)
    return manifest, payloads


def runtime_environment():
    if os.geteuid() != 0 or socket.gethostname() != 'mpsc-arm':
        raise ValueError('Use the trusted root SSH operator on Oracle mpsc-arm')
    pid = subprocess.check_output(['systemctl', 'show', 'ism-api', '--property=MainPID', '--value'], text=True).strip()
    if not pid.isdigit() or pid == '0':
        raise ValueError('The running API identity is unavailable')
    values = dict(item.split(b'=', 1) for item in Path('/proc', pid, 'environ').read_bytes().split(b'\0') if b'=' in item)
    # Read only the running application's designated configuration. No browser
    # credentials, user session cookies, passwords or MFA seeds are accessed.
    for name in ('DATABASE_URL', 'PGPASSWORD', 'PGSSLMODE', 'PGPASSFILE', 'PUBLIC_ORIGIN', 'MFA_ENFORCE_STAFF', 'STAFF_MFA_EXEMPT_USER_IDS', 'AUDIENCE_GATE_ENABLED'):
        key = name.encode()
        if key in values:
            os.environ[name] = values[key].decode()
        else:
            os.environ.pop(name, None)
    if urlsplit(os.environ.get('DATABASE_URL', '')).path != '/mpsc':
        raise ValueError('Expected the running production application database')


def validate_runtime_sources(manifest):
    expected_names = {'app/routers/current_affairs.py', 'app/services/editorial_access.py', 'app/services/review_identity.py', 'app/services/mfa.py', 'app/services/review_policy.py'}
    if set(manifest['runtime_sources']) != expected_names:
        raise ValueError('The complete application guard binding is required')
    for name, expected in manifest['runtime_sources'].items():
        path = Path('/srv/api') / name
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError('Application checks changed; re-review the operator: ' + name)


async def owner_guard(cur):
    from app.services.mfa import staff_exempt
    from app.services.review_identity import require_role
    await cur.execute('SELECT current_user AS role,current_database() AS database')
    connection = await cur.fetchone()
    if connection != {'role': 'mpsc', 'database': 'mpsc'}:
        raise ValueError('Use the ordinary production application role, never the database owner')
    await cur.execute('SELECT id,closed_at FROM users WHERE lower(email)=%s FOR SHARE', (OWNER_EMAIL,))
    user = await cur.fetchone()
    if not user or user['closed_at'] is not None:
        raise ValueError('The delegated owner account is missing or closed')
    await require_role(cur, user['id'], roles=('owner',))
    # The operator does not manufacture MFA verification. It requires the
    # owner's pre-existing exact staff exemption and refuses enrolled factors.
    if not staff_exempt(user['id']):
        raise ValueError('This owner requires the normal authenticated MFA flow')
    await cur.execute('SELECT enabled_at FROM account_mfa WHERE user_id=%s FOR SHARE', (user['id'],))
    factor = await cur.fetchone()
    if factor and factor['enabled_at']:
        raise ValueError('An enrolled authenticator requires the normal sign-in flow')
    return user['id']


async def preflight(manifest, payloads):
    from app.db import cursor
    from app.routers import current_affairs as facts
    from app.services.review_policy import digest
    async with cursor() as cur:
        owner = await owner_guard(cur)
        await facts.no_assessment(cur, owner)
        rows = []
        for operation, rid, filename in OPERATIONS:
            payload = payloads[filename]
            if operation == 'reject':
                decision = facts.Decision(**payload)
                if decision.action != 'reject':
                    raise ValueError('This intake cannot publish or retract facts')
                await cur.execute('''SELECT r.*,e.version FROM current_affairs_revisions r
                  JOIN current_affairs_entities e ON e.id=r.entity_id WHERE r.id=%s''', (rid,))
                row = await cur.fetchone()
                expected = manifest['original_revisions'][str(rid)]
                if not row or digest(row['payload']) != expected['payload_hash']:
                    raise ValueError('The expected original revision does not match')
                if row['state'] == 'rejected' and row['decision_reason'] == decision.reason:
                    rows.append({'operation': operation, 'revision': rid, 'replayed': True})
                    continue
                if row['state'] != 'pending' or row['version'] != decision.expected_version:
                    raise ValueError('The pending owner decision changed')
            else:
                proposal = facts.Proposal(**payload)
                await cur.execute('SELECT id,payload FROM current_affairs_revisions WHERE author_id=%s AND request_key=%s', (owner, proposal.request_key))
                prior = await cur.fetchone()
                if prior:
                    if facts.Proposal(**prior['payload']).model_dump(mode='json') != proposal.model_dump(mode='json'):
                        raise ValueError('The request key is already bound to different content')
                    rows.append({'operation': operation, 'revision': prior['id'], 'replayed': True})
                    continue
                await facts.validate_links(cur, owner, proposal)
                if proposal.entity_id:
                    await cur.execute('SELECT version,name,jurisdiction,predicate FROM current_affairs_entities WHERE id=%s', (proposal.entity_id,))
                    entity = await cur.fetchone()
                    if not entity or (entity['version'], entity['name'], entity['jurisdiction'], entity['predicate']) != (proposal.base_version, proposal.name, proposal.jurisdiction, proposal.predicate):
                        raise ValueError('The replacement entity changed')
            rows.append({'operation': operation, 'revision': rid, 'file': filename, 'ready': True})
        return {'owner_open': True, 'owner_permission': True, 'existing_mfa_exemption': True, 'enrolled_factor': False, 'operations': rows, 'publication_permitted': False}


async def run(directory, apply):
    manifest, payloads = load_packet(directory)
    validate_runtime_sources(manifest)
    from app.db import open_pool, close_pool, cursor
    from app.routers import current_affairs as facts
    from app.services.review_identity import Actor
    from app.services.review_policy import digest
    from app.services import bank_review
    await open_pool()
    try:
        report = await preflight(manifest, payloads)
        if not apply:
            return {'mode': 'preflight', **report}
        results = []
        for index, (operation, rid, filename) in enumerate(OPERATIONS):
            if report['operations'][index].get('replayed'):
                results.append(report['operations'][index])
                continue
            # The write budget commits independently, including on a subsequent
            # rejected handler, matching the normal review-identity contract.
            async with cursor() as budget:
                owner = await owner_guard(budget)
                await budget.execute("""INSERT INTO review_rate_buckets(bucket,count,expires_at)
                  VALUES (%s,1,date_trunc('minute',now())+interval '1 minute')
                  ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN review_rate_buckets.expires_at<=now() THEN 1 ELSE review_rate_buckets.count+1 END,
                  expires_at=CASE WHEN review_rate_buckets.expires_at<=now() THEN date_trunc('minute',now())+interval '1 minute' ELSE review_rate_buckets.expires_at END RETURNING count""", ('write:' + owner,))
                count = (await budget.fetchone())['count']
            if count > 60:
                raise ValueError('The existing per-account write limit is reached')
            # Keep the owner/role rows locked while the ordinary application
            # handler rechecks source, entity and workflow conditions.
            async with cursor() as guard:
                owner = await owner_guard(guard)
                await facts.no_assessment(guard, owner)
                await bank_review.event(guard, None, OPERATOR, 'operator_current_affairs_authorization', {
                    'owner_id': owner, 'authorization': manifest['authorization'], 'packet_hash': digest(manifest),
                    'operation': operation, 'revision': rid, 'payload_hash': digest(payloads[filename]),
                    'transport': 'root-ssh', 'no_session_created': True, 'no_peer_approval': True,
                })
                actor = Actor(owner, '', False, False)
                if operation == 'reject':
                    result = await facts.decide(rid, facts.Decision(**payloads[filename]), actor)
                else:
                    result = await facts.propose(facts.Proposal(**payloads[filename]), actor)
            entry = {'operation': operation, 'file': filename, 'result': result}
            results.append(entry)
            # Preserve a local receipt after each committed handler. A failed
            # later operation can be resumed via exact immutable request keys.
            receipt = directory / 'operator-receipt.json'
            descriptor = os.open(receipt, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(descriptor, 'w') as handle:
                json.dump({'mode': 'apply', 'results': results, 'publication_permitted': False}, handle, indent=2, default=str)
                handle.write('\n')
        async with cursor() as cur:
            await owner_guard(cur)
            await cur.execute('SELECT id,state,request_key FROM current_affairs_revisions ORDER BY id')
            readback = await cur.fetchall()
        return {'mode': 'apply', 'results': results, 'readback': readback, 'publication_permitted': False}
    finally:
        await close_pool()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=('preflight', 'apply'))
    parser.add_argument('packet', type=Path)
    args = parser.parse_args()
    runtime_environment()
    sys.path.insert(0, '/srv/api')
    print(json.dumps(asyncio.run(run(args.packet.resolve(), args.mode == 'apply')), indent=2, default=str))


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        detail = getattr(exc, 'detail', str(exc))
        print('Owner SSH intake stopped: ' + str(detail), file=sys.stderr)
        raise SystemExit(1)
