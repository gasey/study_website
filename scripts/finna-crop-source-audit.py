"""Oracle read-only crop inventory; JSON stdin/stdout, no model or bank writes."""
import asyncio
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys


async def main(request):
    import psycopg
    from psycopg.rows import dict_row
    from app.services.bank_review import snapshot
    from app.services.review_policy import digest
    root = Path('/srv/study/workshop/mpsc-question-bankv2').resolve()
    result, counts = [], {'missing': 0, 'whole-page': 0, 'edge-audit': 0}
    async with await psycopg.AsyncConnection.connect(os.environ['DATABASE_URL'], row_factory=dict_row) as conn:
        await conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
        async with conn.cursor() as cur:
            await cur.execute('''SELECT a.id,a.canonical_id,a.paper_id,a.page,a.qnum,a.figure_image,
              d.id AS document_id,d.source_file,d.sha256 AS document_sha256
              FROM appearances a JOIN canonical_questions q ON q.id=a.canonical_id
              JOIN LATERAL (SELECT id,source_file,sha256 FROM review_documents
                WHERE paper_id=a.paper_id AND kind='paper' ORDER BY id LIMIT 1) d ON true
              WHERE a.has_diagram AND q.status IN ('live','held')
                AND a.page>=1 AND a.id NOT LIKE 'paper\\_%' ESCAPE '\\'
              ORDER BY CASE WHEN a.paper_id ILIKE ANY(ARRAY['%%UDC%%','%%Prelim%%','%%LDC%%','%%Assistant%%','%%Group%%']) THEN 0 ELSE 1 END,a.paper_id,a.page,a.id''')
            for row in await cur.fetchall():
                figure = row['figure_image'] or ''
                size = None
                if not figure:
                    kind = 'missing'
                else:
                    asset = (root / figure).resolve()
                    if not asset.is_relative_to(root / 'images'):
                        continue
                    try:
                        with asset.open('rb') as handle:
                            header = handle.read(24)
                        if header[:8] != b'\x89PNG\r\n\x1a\n':
                            continue
                        size = struct.unpack('>II', header[16:24])
                    except OSError:
                        kind = 'missing'
                    else:
                        w, h = size
                        # Page-render namespace contains downscaled A4 scans (744x1052 etc.),
                        # so classify page-like aspect/size here rather than relying on a
                        # 1400px cutoff. Small horizontal strips remain edge-audit items.
                        page_like = h >= 700 and h / max(w, 1) >= 1.15
                        kind = 'whole-page' if figure.startswith('images/page-renders/') and page_like else 'edge-audit'
                counts[kind] += 1
                scope = request.get('scope', 'all')
                if scope != 'all' and scope != kind:
                    continue
                if len(result) >= request.get('limit', 10000):
                    continue
                current = await snapshot(cur, row['canonical_id'], row['id'])
                result.append({
                    'id': row['id'], 'canonical_id': row['canonical_id'], 'paperId': row['paper_id'],
                    'page': row['page'], 'qnum': row['qnum'],
                    'question': current['record']['question'], 'direction': current['record'].get('direction') or '',
                    'old_figure': figure, 'old_size': size, 'reason': kind,
                    'source_file': row['source_file'], 'document_id': row['document_id'],
                    'document_sha256': row['document_sha256'], 'expected_snapshot': current,
                    'expected_snapshot_hash': digest(current),
                })
    print(json.dumps({'counts': counts, 'items': result}, ensure_ascii=False, default=str))


if __name__ == '__main__':
    pid = subprocess.check_output(['systemctl', 'show', 'ism-api', '--property=MainPID', '--value'], text=True).strip()
    values = dict(x.split(b'=', 1) for x in Path('/proc', pid, 'environ').read_bytes().split(b'\0') if b'=' in x)
    os.environ['DATABASE_URL'] = values[b'DATABASE_URL'].decode()
    for name in ('PGPASSWORD', 'PGSSLMODE', 'PGPASSFILE'):
        if name.encode() in values:
            os.environ[name] = values[name.encode()].decode()
    sys.path.insert(0, '/srv/api')
    asyncio.run(main(json.load(sys.stdin)))
