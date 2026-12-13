#!/usr/bin/env python3
"""Versioned, additive topic definitions on Oracle. Never changes question tags."""
import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
from bank_authority import require_writable, CANONICAL
from review_bank_store import bank_lock


def extend(before, definitions):
    after = copy.deepcopy(before)
    subjects = {s['id']: s for s in after['subjects']}
    all_ids = set()
    def visit(node):
        if node['id'] in all_ids:
            raise ValueError('Duplicate taxonomy ID: ' + node['id'])
        all_ids.add(node['id'])
        for field in ('topics', 'subtopics'):
            for child in node.get(field, []): visit(child)
    for s in after['subjects']: visit(s)
    added = []
    for sid, topics in definitions['subjects'].items():
        if sid not in subjects: raise ValueError('Unknown existing subject: ' + sid)
        existing = {t['id']: t for t in subjects[sid].get('topics', [])}
        for topic in topics:
            tid = topic['id']
            if not tid.startswith(sid + '/') or tid.count('/') != 1:
                raise ValueError('Invalid topic parent: ' + tid)
            if tid in existing:
                if existing[tid]['label'] != topic['label']: raise ValueError('Conflicting topic: ' + tid)
                continue
            if tid in all_ids: raise ValueError('Existing non-topic ID: ' + tid)
            subjects[sid].setdefault('topics', []).append(copy.deepcopy(topic))
            all_ids.add(tid)
            added.append(tid)
    if added:
        after['taxonomy_version'] = str(before['taxonomy_version']) + '+' + definitions['version_suffix']
    return after, added


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bank', type=Path, default=CANONICAL)
    parser.add_argument('--definitions', type=Path, required=True)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    bank = args.bank.resolve()
    path = bank.parent.parent / 'taxonomies/question-bank-v2.json'
    if args.apply: require_writable(bank, force=True)
    with bank_lock(bank):
        raw = path.read_bytes()
        after, added = extend(json.loads(raw), json.loads(args.definitions.read_text()))
        result = {'added': added, 'version': after['taxonomy_version'], 'applied': False}
        if args.apply and added:
            backup = path.with_name(path.name + '.before-hub-' + hashlib.sha256(raw).hexdigest()[:16])
            if not backup.exists(): shutil.copy2(path, backup)
            fd, name = tempfile.mkstemp(prefix='.hub-taxonomy-', dir=path.parent)
            try:
                with os.fdopen(fd, 'w') as stream:
                    json.dump(after, stream, ensure_ascii=False, indent=2)
                    stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
                shutil.copymode(path, name)
                os.replace(name, path)
            finally:
                if os.path.exists(name): os.unlink(name)
            result.update(applied=True, backup=str(backup))
        print(json.dumps(result))


if __name__ == '__main__': main()
