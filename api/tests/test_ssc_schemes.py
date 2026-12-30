"""Validation tests for SSC official exam scheme templates and Guardrails S2-S6."""
from __future__ import annotations

import json
import re
from pathlib import Path

from app.services.bank_organization import Scheme
from app.services.explanation_voice import check_ai_leak


TEMPLATES_PATH = Path(__file__).resolve().parents[1] / 'app' / 'data' / 'exam-scheme-templates.json'

ORIGINAL_MPSC_TEMPLATE_IDS = {
    'legacy-custom',
    'group-b-ng-2024',
    'mcs-prelims-2025',
    'group-b-ng-2026',
    'group-b-gazetted-2025',
    'assistant-udc-combined-2026',
}

SSC_CURRENT_TEMPLATE_IDS = {
    'ssc-cgl-2025',
    'ssc-chsl-2025',
    'ssc-mts-2025',
    'ssc-gd-2025',
    'ssc-cpo-2025',
    'ssc-je-2025',
    'ssc-steno-2025',
}

SSC_LEGACY_TEMPLATE_IDS = {
    'ssc-cgl-2023-legacy',
    'ssc-cpo-2024-legacy',
}

SSC_TEMPLATE_IDS = SSC_CURRENT_TEMPLATE_IDS | SSC_LEGACY_TEMPLATE_IDS

APPROVED_SSC_GENERAL_PATHS = {
    'reasoning-and-aptitude',
    'general-knowledge',
    'general-studies',
    'general-studies/indian-history',
    'general-studies/geography',
    'general-studies/indian-polity',
    'general-studies/indian-economy',
    'general-studies/environment',
    'general-studies/current-affairs',
    'science',
    'mathematics',
    'english',
    'english/grammar',
    'english/vocabulary',
    'english/comprehension',
    'english/sentence-correction',
    'computer-science',
}

SCHEME_ID_RE = re.compile(r'^[a-z0-9][a-z0-9-]{1,99}$')


def _load_templates() -> list[dict]:
    data = json.loads(TEMPLATES_PATH.read_text(encoding='utf-8'))
    assert isinstance(data, list)
    return data


def _templates_by_id() -> dict[str, Scheme]:
    raw = _load_templates()
    ids = [item['id'] for item in raw]
    assert len(ids) == len(set(ids)), 'Template IDs must be unique'
    return {item['id']: Scheme.model_validate(item['scheme']) for item in raw}


def _iter_strings(obj) -> list[str]:
    strings: list[str] = []
    if isinstance(obj, str):
        strings.append(obj)
    elif isinstance(obj, list):
        for v in obj:
            strings.extend(_iter_strings(v))
    elif isinstance(obj, dict):
        for v in obj.values():
            strings.extend(_iter_strings(v))
    return strings


def test_all_templates_validate_against_scheme_model_and_preserve_mpsc_ids():
    raw = _load_templates()
    ids = [item['id'] for item in raw]
    assert len(ids) == len(set(ids)), 'Duplicate scheme template IDs detected'
    for item in raw:
        assert SCHEME_ID_RE.match(item['id']), f"Invalid scheme template id: {item['id']!r}"
        Scheme.model_validate(item['scheme'])

    id_set = set(ids)
    assert ORIGINAL_MPSC_TEMPLATE_IDS.issubset(id_set), 'Original 6 MPSC templates must remain intact'
    assert SSC_TEMPLATE_IDS.issubset(id_set), 'All 9 SSC templates must be present'


def test_ssc_templates_enforce_guardrail_s2_draft_and_provenance():
    schemes = _templates_by_id()
    for tid in SSC_TEMPLATE_IDS:
        scheme = schemes[tid]
        assert scheme.state == 'draft', f'{tid} must ship as draft'
        assert scheme.source_checked is False, f'{tid} must keep source_checked=False until PDF verification'
        assert scheme.source_sha256 is None, f'{tid} must keep source_sha256=None until PDF checksum is verified'
        assert scheme.source_url == 'https://ssc.gov.in/', f'{tid} must cite https://ssc.gov.in/'
        assert scheme.notes.strip(), f'{tid} must carry explanatory draft notes'
        if tid in SSC_CURRENT_TEMPLATE_IDS:
            assert scheme.period == 'current', f'{tid} must have period="current"'
        else:
            assert scheme.period == 'legacy', f'{tid} must have period="legacy"'


def test_ssc_templates_enforce_guardrail_s3_negative_marking_and_legacy_preservation():
    schemes = _templates_by_id()

    # CGL current vs legacy (Paper-III AAO preserved separately)
    cgl_cur = {p.key: p for p in schemes['ssc-cgl-2025'].papers}
    cgl_leg = {p.key: p for p in schemes['ssc-cgl-2023-legacy'].papers}
    assert cgl_cur['tier-1'].negative_fraction == 0.25
    assert cgl_cur['tier-1'].questions == 100 and cgl_cur['tier-1'].marks == 200
    assert cgl_cur['tier-2-paper-1-sec-1'].negative_fraction == 0.3333
    assert cgl_cur['tier-2-paper-1-sec-2'].negative_fraction == 0.3333
    assert cgl_cur['tier-2-paper-2-statistics'].negative_fraction == 0.25
    assert 'tier-2-paper-3-aao' not in cgl_cur
    assert 'tier-2-paper-3-aao' in cgl_leg
    assert cgl_leg['tier-2-paper-3-aao'].questions == 100
    assert cgl_leg['tier-2-paper-3-aao'].marks == 200
    assert cgl_leg['tier-2-paper-3-aao'].negative_fraction == 0.25

    # CHSL
    chsl = {p.key: p for p in schemes['ssc-chsl-2025'].papers}
    assert chsl['tier-1'].negative_fraction == 0.25
    assert chsl['tier-2-sec-1'].negative_fraction == 0.3333
    assert chsl['tier-2-sec-2'].negative_fraction == 0.3333

    # MTS: Session 1 zero negative marking vs Session 2 1/3 negative marking
    mts = {p.key: p for p in schemes['ssc-mts-2025'].papers}
    assert mts['session-1'].negative_fraction == 0
    assert mts['session-1'].questions == 40 and mts['session-1'].marks == 120
    assert mts['session-2'].negative_fraction == 0.3333
    assert mts['session-2'].questions == 50 and mts['session-2'].marks == 150

    # GD Constable: -0.25 on +2 => 1/8 = 0.125
    gd = {p.key: p for p in schemes['ssc-gd-2025'].papers}
    assert gd['cbt'].negative_fraction == 0.125
    assert gd['cbt'].questions == 80 and gd['cbt'].marks == 160

    # CPO current vs legacy 2024
    cpo_cur = {p.key: p for p in schemes['ssc-cpo-2025'].papers}
    cpo_leg = {p.key: p for p in schemes['ssc-cpo-2024-legacy'].papers}
    assert cpo_cur['paper-1'].questions == 100 and cpo_cur['paper-1'].marks == 100
    assert cpo_cur['paper-1'].duration_minutes == 60 and cpo_cur['paper-1'].negative_fraction == 0.25
    assert cpo_cur['paper-2'].questions == 160 and cpo_cur['paper-2'].marks == 320
    assert cpo_cur['paper-2'].duration_minutes == 120 and cpo_cur['paper-2'].negative_fraction == 0.25
    assert cpo_leg['paper-1'].questions == 200 and cpo_leg['paper-1'].marks == 200
    assert cpo_leg['paper-2'].questions == 200 and cpo_leg['paper-2'].marks == 200
    assert [s.key for s in cpo_leg['paper-2'].sections] == ['english']

    # JE: Paper-I 0.25 vs Paper-II 0.3333
    je = {p.key: p for p in schemes['ssc-je-2025'].papers}
    assert je['paper-1'].negative_fraction == 0.25 and je['paper-1'].marks == 200
    assert je['paper-2'].negative_fraction == 0.3333 and je['paper-2'].marks == 300

    # Stenographer: 0.25, no Math section
    steno = {p.key: p for p in schemes['ssc-steno-2025'].papers}
    assert steno['cbt'].negative_fraction == 0.25 and steno['cbt'].questions == 200
    steno_paths = {path for s in steno['cbt'].sections for path in s.paths}
    assert 'mathematics' not in steno_paths


def test_ssc_templates_enforce_guardrail_s4_taxonomy_and_mizo_protection():
    schemes = _templates_by_id()
    forbidden_prefixes = ('mizo', 'general-studies/mizoram', 'mizoram-administration-and-law', 'dental', 'medicine')

    for tid in SSC_TEMPLATE_IDS:
        scheme = schemes[tid]
        for paper in scheme.papers:
            for section in paper.sections:
                for path in section.paths:
                    assert not any(path.startswith(prefix) for prefix in forbidden_prefixes), (
                        f'{tid}/{paper.key}/{section.key} used forbidden path {path!r}'
                    )
                    assert path in APPROVED_SSC_GENERAL_PATHS, (
                        f'{tid}/{paper.key}/{section.key} used unapproved path {path!r}'
                    )

    # Specialist engineering / statistics / AAO sections must keep paths=[] until registered
    je_papers = {p.key: p for p in schemes['ssc-je-2025'].papers}
    assert next(s for s in je_papers['paper-1'].sections if s.key == 'general-engineering').paths == []
    assert next(s for s in je_papers['paper-2'].sections if s.key == 'discipline-engineering').paths == []

    cgl_stats = next(p for p in schemes['ssc-cgl-2025'].papers if p.key == 'tier-2-paper-2-statistics')
    assert cgl_stats.sections[0].paths == []

    cgl_aao = next(p for p in schemes['ssc-cgl-2023-legacy'].papers if p.key == 'tier-2-paper-3-aao')
    assert all(s.paths == [] for s in cgl_aao.sections)


def test_ssc_templates_enforce_guardrail_s5_qualifying_vs_merit_and_section_totals():
    schemes = _templates_by_id()

    qualifying_papers = [
        ('ssc-cgl-2025', 'tier-1'),
        ('ssc-cgl-2025', 'tier-2-paper-1-computer'),
        ('ssc-cgl-2025', 'tier-2-paper-1-dest'),
        ('ssc-cgl-2023-legacy', 'tier-1'),
        ('ssc-cgl-2023-legacy', 'tier-2-paper-1-computer'),
        ('ssc-cgl-2023-legacy', 'tier-2-paper-1-dest'),
        ('ssc-chsl-2025', 'tier-1'),
        ('ssc-chsl-2025', 'tier-2-computer'),
        ('ssc-chsl-2025', 'tier-2-skill-typing'),
        ('ssc-mts-2025', 'session-1'),
        ('ssc-mts-2025', 'havaldar-pet-pst'),
        ('ssc-gd-2025', 'pet-pst-dme'),
        ('ssc-cpo-2025', 'pet-pst'),
        ('ssc-cpo-2025', 'dme-rme'),
        ('ssc-cpo-2024-legacy', 'pet-pst'),
        ('ssc-steno-2025', 'skill-test'),
    ]
    for tid, pkey in qualifying_papers:
        paper = next(p for p in schemes[tid].papers if p.key == pkey)
        assert paper.counts_for_merit is False, f'{tid}/{pkey} must be qualifying (counts_for_merit=False)'

    merit_papers = [
        ('ssc-cgl-2025', 'tier-2-paper-1-sec-1'),
        ('ssc-cgl-2025', 'tier-2-paper-1-sec-2'),
        ('ssc-cgl-2025', 'tier-2-paper-2-statistics'),
        ('ssc-chsl-2025', 'tier-2-sec-1'),
        ('ssc-chsl-2025', 'tier-2-sec-2'),
        ('ssc-mts-2025', 'session-2'),
        ('ssc-gd-2025', 'cbt'),
        ('ssc-cpo-2025', 'paper-1'),
        ('ssc-cpo-2025', 'paper-2'),
        ('ssc-je-2025', 'paper-1'),
        ('ssc-je-2025', 'paper-2'),
        ('ssc-steno-2025', 'cbt'),
    ]
    for tid, pkey in merit_papers:
        paper = next(p for p in schemes[tid].papers if p.key == pkey)
        assert paper.counts_for_merit is True, f'{tid}/{pkey} must count for merit'

    # Every SSC MCQ paper's section counts and marks must sum exactly to its paper totals
    for tid in SSC_TEMPLATE_IDS:
        for paper in schemes[tid].papers:
            if paper.format == 'mcq' and paper.sections:
                assert sum(s.questions or 0 for s in paper.sections) == paper.questions, (
                    f'{tid}/{paper.key} section question sum != paper.questions'
                )
                assert sum(s.marks or 0 for s in paper.sections) == paper.marks, (
                    f'{tid}/{paper.key} section marks sum != paper.marks'
                )


def test_all_scheme_templates_contain_zero_ai_mentions():
    for item in _load_templates():
        for text in _iter_strings(item):
            leaks = check_ai_leak(text)
            assert not leaks, f"AI mention found in template {item['id']!r}: {leaks} in {text!r}"
