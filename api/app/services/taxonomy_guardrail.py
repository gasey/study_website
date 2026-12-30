"""Taxonomy Leak Guardrail (Guardrails T1–T4).

Prevents cross-domain subject leaks and mass-generated boilerplate retagging
from polluting exam modules and subject libraries (e.g., medical/dental
questions tagged as computer-science or financial-rules-and-accounts, or
Indian history / Mizoram GK tagged as electrical-engineering).

Rules enforced:
  T1 — Boilerplate Rationale Blocker: rejects template/delegated bulk-tagging
       rationales ("Question N assesses <subject>: ... Appropriately classified")
       that do not inspect the actual question.
  T2 — Paper / Collection Domain Compatibility: blocks assigning incompatible
       specialist technical subjects onto questions from specialist papers
       (e.g. MHS medical/dental papers -> computer-science / financial-rules /
       engineering; MES engineering papers -> nursing / dental / medicine /
       financial-rules; clerical/GS exams -> medicine / dental / civil-engg).
  T3 — Word-Boundary Subject Evidence Check: when changing subject_id into a
       high-leak specialist subject (computer-science, financial-rules-and-accounts,
       nursing, electrical-engineering, mechanical-engineering, civil-engineering,
       dental, medicine), requires at least one genuine word-boundary domain cue
       in question + options + paper title while ignoring known substring traps
       (e.g. "Raja Ram Mohan Roy", "Ram Nath Kovind", "Java Man", "Clavulanic",
       "Medical Register", "Port wine stain").
  T4 — Safe Sibling Refinements: permits within-subject topic edits and closely
       related sibling transitions (general-knowledge <-> general-studies,
       reasoning-and-aptitude <-> mathematics, law <-> mizoram-administration-and-law,
       financial-rules-and-accounts <-> service-rules-and-office-procedure,
       science <-> biology/physics/chemistry).
"""

from __future__ import annotations

import re
from typing import Iterable, Sequence

# T1: Known boilerplate bulk-tagging rationale signatures
_BOILERPLATE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"Question\s+(?:\d+|None|W\d+)\s+assesses\s+[^.]{3,200}\.\s*Appropriately\s+classified\s+under",
        re.IGNORECASE,
    ),
    re.compile(
        r"Owner\s+delegated\s+acceptance\s+of\s+saved\s+AI\s+tagging\s+review",
        re.IGNORECASE,
    ),
)

# T4: Close sibling subject transitions that are always allowed (subject to T1)
CLOSE_SIBLING_PAIRS: frozenset[tuple[str, str]] = frozenset(
    {
        ("general-knowledge", "general-studies"),
        ("general-studies", "general-knowledge"),
        ("reasoning-and-aptitude", "mathematics"),
        ("mathematics", "reasoning-and-aptitude"),
        ("law", "mizoram-administration-and-law"),
        ("mizoram-administration-and-law", "law"),
        ("financial-rules-and-accounts", "service-rules-and-office-procedure"),
        ("service-rules-and-office-procedure", "financial-rules-and-accounts"),
        ("science", "biology"),
        ("biology", "science"),
        ("science", "physics"),
        ("physics", "science"),
        ("science", "chemistry"),
        ("chemistry", "science"),
        ("animal-husbandry", "veterinary"),
        ("veterinary", "animal-husbandry"),
        ("horticulture", "agriculture"),
        ("agriculture", "horticulture"),
        ("engineering-mechanics", "mechanical-engineering"),
        ("engineering-mechanics", "civil-engineering"),
    }
)

# T2: Specialist collection / paper-domain forbidden target subjects
# Maps collection_id (or inferred paper domain) -> subjects that must NOT leak into it.
COLLECTION_FORBIDDEN_SUBJECTS: dict[str, frozenset[str]] = {
    "mizoram-health-service": frozenset(
        {
            "computer-science",
            "financial-rules-and-accounts",
            "service-rules-and-office-procedure",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "architecture",
            "agriculture",
            "geology",
            "mining",
            "forestry",
            "horticulture",
            "veterinary",
            "animal-husbandry",
            "nursing",
        }
    ),
    "mes": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "pharmacy",
            "public-health",
            "financial-rules-and-accounts",
            "service-rules-and-office-procedure",
            "mizoram-administration-and-law",
            "veterinary",
        }
    ),
    "ldc": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "pharmacy",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "geology",
            "veterinary",
            "mining",
        }
    ),
    "udc": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "pharmacy",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "geology",
            "veterinary",
            "mining",
        }
    ),
    "assistant": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "pharmacy",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "geology",
            "veterinary",
            "mining",
        }
    ),
    "combined-prelims": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "pharmacy",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "veterinary",
        }
    ),
    "junior-accounts-officer": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "geology",
            "veterinary",
        }
    ),
    "aao-t-w-aaao-field-facilitator-2": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "geology",
            "veterinary",
        }
    ),
    "cooperative-audit-officer": frozenset(
        {
            "medicine",
            "dental",
            "nursing",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "geology",
            "veterinary",
        }
    ),
    "staff-nurse": frozenset(
        {
            "computer-science",
            "financial-rules-and-accounts",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
            "electronics-and-communication",
            "geology",
            "agriculture",
        }
    ),
    "pharmacist": frozenset(
        {
            "computer-science",
            "financial-rules-and-accounts",
            "nursing",
            "civil-engineering",
            "mechanical-engineering",
            "electrical-engineering",
        }
    ),
}

# Paper-title patterns that identify specialist technical papers even when collection_id
# is not directly supplied (e.g., inside bank_review.validate_evidence)
_PAPER_DOMAIN_HINTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            r"\b(mizoram health service|mhs\b|gdmo|dental surgeon|ayush|anaesthesiology|paediatrics|obstetrics|gynae|general surgery)\b",
            re.IGNORECASE,
        ),
        "mizoram-health-service",
    ),
    (
        re.compile(
            r"\b(mizoram engineering service|\bmes\b|civil engineering|mechanical engineering|electrical engineering)\b",
            re.IGNORECASE,
        ),
        "mes",
    ),
    (
        re.compile(r"\b(staff nurse|nursing officer|obstetrical nursing)\b", re.IGNORECASE),
        "staff-nurse",
    ),
    (
        re.compile(r"\b(pharmacist|pharmacy)\b", re.IGNORECASE),
        "pharmacist",
    ),
)

# Substring traps to scrub BEFORE running T3 domain keyword evidence checks
_NOISE_PHRASES: tuple[re.Pattern[str], ...] = (
    re.compile(r"\braja\s+ram\s+mohan\s+roy\b", re.IGNORECASE),
    re.compile(r"\bram\s+nath\s+kovind\b", re.IGNORECASE),
    re.compile(r"\bvb-?g\s+ram\s+g\b", re.IGNORECASE),
    re.compile(r"\bram\s+lama\s+thangchhuah\b", re.IGNORECASE),
    re.compile(r"\bjava\s+man\b", re.IGNORECASE),
    re.compile(r"\bport\s+wine\s+stain\b", re.IGNORECASE),
    re.compile(r"\bmedical\s+register\b", re.IGNORECASE),
    re.compile(r"\bpatient\s+monitor(?:ing)?\b", re.IGNORECASE),
)

# T3: Strict word-boundary domain cue regexes for high-leak specialist subjects.
# When CHANGING subject_id from another subject into one of these, the scrubbed
# text (question + options + paper title) must contain at least one genuine cue.
SPECIALIST_DOMAIN_CUES: dict[str, re.Pattern[str]] = {
    "computer-science": re.compile(
        r"\b("
        r"computer|computers|computing|cpu|ram|rom|eprom|eeprom|sram|dram|cache memory|virtual memory|"
        r"software|hardware|internet|intranet|extranet|browser|web page|website|url|www|http|https|html|xml|css|"
        r"ms[\s-]?word|ms[\s-]?excel|ms[\s-]?office|powerpoint|spreadsheet|worksheet|mail merge|word processing|"
        r"operating system|linux|unix|windows|ms[\s-]?dos|kernel|shell|gui|desktop|clipboard|file extension|"
        r"keyboard|mouse|printer|scanner|plotter|joystick|barcode|ocr|micr|omr|ssd|hdd|hard disk|floppy|cd[\s-]?rom|dvd|usb|bios|motherboard|microprocessor|alu|"
        r"database|dbms|rdbms|sql|nosql|primary key|foreign key|normalization|"
        r"network|networking|lan|wan|metropolitan area network|ethernet|router|modem|firewall|protocol|tcp|udp|ip address|ipv4|ipv6|mac address|osi model|dns|dhcp|ftp|smtp|pop3|imap|wi[\s-]?fi|bluetooth|vpn|ssl|tls|"
        r"malware|trojan|ransomware|spyware|phishing|antivirus|cyber|encryption|decryption|e[\s-]?mail|spam|"
        r"algorithm|flowchart|compiler|interpreter|assembler|python|java|c\+\+|javascript|fortran|cobol|pascal|"
        r"binary|hexadecimal|octal|ascii|unicode|byte|bytes|kilobyte|megabyte|gigabyte|terabyte|nibble|logic gate|flip[\s-]?flop|boolean algebra|"
        r"shortcut key|ctrl\+|alt\+|search engine|cloud computing|server|client[\s-]?server|supercomputer|mainframe|it\s+act"
        r")\b",
        re.IGNORECASE,
    ),
    "financial-rules-and-accounts": re.compile(
        r"\b("
        r"gfr|general financial rules|dfpr|treasury|treasuries|receipts and payments|budget|appropriation|"
        r"audit|auditor|comptroller|accountant general|cag|voucher|contingent expenditure|contingency fund|"
        r"gpf|general provident fund|pension|gratuity|nps|hra|travelling allowance|dearness allowance|"
        r"fundamental rules|supplementary rules|fr\s*&?\s*sr|cash book|ledger|balance sheet|trial balance|"
        r"double entry|depreciation|journal entry|bank reconciliation|drawing and disbursing|ddo|head of account|"
        r"public account|consolidated fund|finance commission|re-?appropriation|tender|procurement|"
        r"fiscal deficit|revenue deficit|capital expenditure|accounts|accounting|book[\s-]?keeping|payroll|pay fixation|pay matrix"
        r")\b",
        re.IGNORECASE,
    ),
    "nursing": re.compile(
        r"\b("
        r"nurse|nurses|nursing|midwifery|midwife|anm|gnm|hospital ward|bedside|bed sore|pressure ulcer|decubitus|"
        r"vital signs|catheterization|catheter|ng tube|nasogastric|enema|wound dressing|asepsis|sterilization|"
        r"autoclave|handwashing|triage|apgar|partograph|antenatal|postnatal|immunization schedule|"
        r"cold chain|vaccine vial|nursing process|nursing diagnosis|care plan|patient care|iv cannula|infusion|"
        r"tracheostomy care|suctioning|foley|colostomy|maternal health|community health nursing|staff nurse"
        r")\b",
        re.IGNORECASE,
    ),
    "electrical-engineering": re.compile(
        r"\b("
        r"voltage|current|ampere|ohm|resistor|resistance|capacitor|capacitance|inductor|inductance|impedance|"
        r"reactance|transformer|alternator|generator|induction motor|synchronous motor|dc motor|armature|commutator|"
        r"stator|rotor|winding|slip|power factor|kilowatt|kva|kvar|wattmeter|ammeter|voltmeter|galvanometer|"
        r"kirchhoff|thevenin|norton|superposition|rlc|three[\s-]?phase|single[\s-]?phase|star[\s-]?delta|"
        r"circuit breaker|relay|switchgear|substation|transmission line|insulator|earthing|grounding|busbar|"
        r"rectifier|inverter|thyristor|scr\b|igbt|mosfet|bjt|diode|transistor|amplifier|oscillator|magnetic flux|faraday|lenz|electromagnetic"
        r")\b",
        re.IGNORECASE,
    ),
    "mechanical-engineering": re.compile(
        r"\b("
        r"thermodynamics|enthalpy|entropy|carnot|rankine|otto cycle|diesel cycle|brayton|boiler|turbine|"
        r"compressor|nozzle|refrigeration|coefficient of performance|heat exchanger|conduction|convection|radiation|fluid mechanics|"
        r"bernoulli|reynolds|viscosity|manometer|venturimeter|pitot|hydraulic|centrifugal pump|reciprocating pump|"
        r"strength of materials|bending moment|shear force|torsion|buckling|euler|young'?s modulus|poisson|"
        r"strain|stress|truss|gear|camshaft|flywheel|governor|clutch|brake|bearing|lathe|milling|welding|casting|"
        r"forging|machining|cnc|metallurgy|heat treatment|annealing|quenching|tempering|ic engine|four[\s-]?stroke|two[\s-]?stroke"
        r")\b",
        re.IGNORECASE,
    ),
    "civil-engineering": re.compile(
        r"\b("
        r"concrete|cement|mortar|aggregate|slump test|water[\s-]?cement|rcc|reinforced cement|prestressed|"
        r"brick|masonry|timber|bitumen|asphalt|pavement|highway|camber|superelevation|sight distance|"
        r"surveying|theodolite|levelling|benchmark|contour|chain survey|compass|traverse|tacheometry|"
        r"soil mechanics|geotechnical|terzaghi|atterberg|plasticity index|permeability|consolidation|compaction|"
        r"proctor|bearing capacity|foundation|pile|retaining wall|structural|beam|column|slab|footing|truss|"
        r"hydrology|hydrograph|irrigation|canal|weir|barrage|dam|spillway|sewage|sewerage|bod\b|cod\b|water treatment|sedimentation|filtration"
        r")\b",
        re.IGNORECASE,
    ),
    "dental": re.compile(
        r"\b("
        r"tooth|teeth|dental|dentin|dentine|enamel|pulp|cementum|gingiva|gingival|periodontal|periodontitis|"
        r"caries|cavity|molar|premolar|incisor|canine|maxilla|maxillary|mandible|mandibular|occlusal|occlusion|"
        r"cusp|oral mucosa|oral cavity|orthodontic|prosthodontic|endodontic|root canal|amalgam|composite resin|"
        r"denture|implant|crown|bridge|extraction|alveolar|salivary|fluoride|plaque|calculus|malocclusion"
        r")\b",
        re.IGNORECASE,
    ),
    "medicine": re.compile(
        r"\b("
        r"patient|diagnosis|syndrome|disease|symptom|therapy|treatment|drug|antibiotic|dosage|clinical|"
        r"surgery|surgical|anaesthesia|anesthesia|artery|vein|nerve|muscle|bone|organ|liver|kidney|renal|"
        r"cardiac|heart|myocardial|pulmonary|lung|brain|cerebral|seizure|stroke|diabetes|hypertension|"
        r"infection|bacteria|virus|fungus|parasite|tuberculosis|malaria|hiv|cancer|carcinoma|tumour|tumor|"
        r"biopsy|ecg|eeg|mri|ct scan|ultrasound|haemoglobin|hemoglobin|serum|plasma|enzyme|hormone|vitamin|"
        r"pregnancy|foetus|fetus|neonate|paediatric|pediatric|vaccine|immunization|epidemiology|pathology|pharmacology|anatomy|physiology"
        r")\b",
        re.IGNORECASE,
    ),
}


def is_boilerplate_rationale(text: str | None) -> bool:
    """Return True if a rationale or evidence note matches mass-generated boilerplate."""
    if not text:
        return False
    return any(p.search(text) for p in _BOILERPLATE_PATTERNS)


def scrub_known_substring_traps(text: str) -> str:
    """Remove known proper nouns / phrases that cause false keyword hits."""
    cleaned = text
    for pat in _NOISE_PHRASES:
        cleaned = pat.sub(" ", cleaned)
    return cleaned


def infer_domains_from_paper(
    paper_title: str | None = None,
    collection_ids: Iterable[str] = (),
) -> set[str]:
    """Identify specialist exam collection domains from explicit IDs and paper title."""
    domains = {c for c in collection_ids if c in COLLECTION_FORBIDDEN_SUBJECTS}
    if paper_title:
        for pat, domain in _PAPER_DOMAIN_HINTS:
            if pat.search(paper_title):
                domains.add(domain)
    return domains


def check_taxonomy_assignment(
    *,
    new_subject_id: str,
    old_subject_id: str | None = None,
    question_text: str = "",
    options: Sequence[str] | None = None,
    paper_title: str | None = None,
    collection_ids: Iterable[str] = (),
    rationale: str | None = None,
    evidence_notes: Iterable[str] = (),
    allow_cross_domain_override: bool = False,
) -> list[str]:
    """Validate a proposed primary subject classification against Guardrails T1–T4.

    Returns a list of human-readable violation strings (empty list means clean).
    """
    violations: list[str] = []
    target = (new_subject_id or "").strip()
    old = (old_subject_id or "").strip() or None
    if not target:
        return ["Target subject_id is required"]

    # T1: Always block boilerplate bulk-tagging rationales on subject changes
    all_notes = [rationale or "", *(evidence_notes or ())]
    if any(is_boilerplate_rationale(n) for n in all_notes):
        if old is None or old != target:
            violations.append(
                "Taxonomy Guardrail T1: Rejected template/boilerplate tagging rationale. "
                "Provide question-specific evidence before changing a subject."
            )

    # T4: Within-subject topic refinement or explicit close-sibling refinement
    if old == target:
        return violations
    if old and (old, target) in CLOSE_SIBLING_PAIRS:
        return violations

    if allow_cross_domain_override:
        return violations

    # T2: Paper / Collection Domain Compatibility
    domains = infer_domains_from_paper(paper_title, collection_ids)
    # Allow nursing only if paper explicitly mentions nursing/staff nurse
    for domain in sorted(domains):
        forbidden = COLLECTION_FORBIDDEN_SUBJECTS.get(domain, frozenset())
        if target in forbidden:
            violations.append(
                f"Taxonomy Guardrail T2: Subject '{target}' is incompatible with exam domain '{domain}' "
                f"(paper: {paper_title or 'unknown'})."
            )

    # T3: Specialist Subject Word-Boundary Cue Sanity Check
    cue_re = SPECIALIST_DOMAIN_CUES.get(target)
    if cue_re is not None:
        combined = " ".join(
            part for part in [question_text or "", *(options or ()), paper_title or ""] if part
        )
        scrubbed = scrub_known_substring_traps(combined)
        if combined.strip() and not cue_re.search(scrubbed):
            violations.append(
                f"Taxonomy Guardrail T3: Question text and paper context contain no verified domain cues "
                f"for specialist subject '{target}' (previous subject: '{old or 'none'}')."
            )

    return violations


# Guardrail C1: Reading Comprehension Passage Integrity
_PASSAGE_DEPENDENT_STEM_RE = re.compile(
    r"\b("
    r"according to the passage|in the passage|the passage suggests|the author of the passage|"
    r"from the passage|above passage|given passage|this passage|the passage is about|"
    r"title (?:for|of) the passage|tone of the passage|used in the passage|per the passage"
    r")\b",
    re.IGNORECASE,
)

_NON_PASSAGE_GRAMMAR_EXEMPT_RE = re.compile(
    r"(?:identify the part of speech|use the content to choose|what is the reference in this passage\??\s*$)",
    re.IGNORECASE,
)


def requires_comprehension_passage(question_text: str | None) -> bool:
    """Return True if a short MCQ stem clearly depends on an external comprehension passage."""
    stem = (question_text or "").strip()
    if not stem or len(stem) >= 170:
        return False
    if _NON_PASSAGE_GRAMMAR_EXEMPT_RE.search(stem):
        return False
    return bool(_PASSAGE_DEPENDENT_STEM_RE.search(stem))


def check_comprehension_passage_integrity(
    *,
    question_text: str | None,
    passage: str | None,
    question_type: str = "mcq",
    status: str = "live",
) -> list[str]:
    """Guardrail C1: Block publishing a live passage-dependent MCQ without passage text."""
    if question_type != "mcq" or status != "live":
        return []
    if requires_comprehension_passage(question_text) and not (passage or "").strip():
        return [
            "Comprehension Guardrail C1: This MCQ explicitly references a passage but has no "
            "passage text attached. Attach the verified reading passage before publishing."
        ]
    return []


# Guardrail D1: Placeholder Direction Blocker
_PLACEHOLDER_DIRECTION_RE = re.compile(
    r"Read the printed question and all shared passages,\s*tables and figures in the source image",
    re.IGNORECASE,
)


def check_placeholder_direction(
    direction: str | None,
    passage: str | None = None,
    has_diagram: bool = False,
    figure_image: str | None = None,
    status: str = "live",
) -> list[str]:
    """Guardrail D1: Block stale internal recovery placeholder directions on live questions."""
    if status != "live":
        return []
    text = (direction or "").strip()
    if not text or not _PLACEHOLDER_DIRECTION_RE.search(text):
        return []
    has_figure = bool(has_diagram) or bool((figure_image or "").strip())
    has_passage = bool((passage or "").strip())
    if not has_figure or has_passage:
        return [
            "Direction Guardrail D1: Stale source-image recovery placeholder direction cannot be saved "
            "on a live question without an attached diagram/figure (or when passage text is already present). "
            "Clear or replace the direction before publishing."
        ]
    return []


# Guardrail M1: MCQ Option / Answer Integrity
_KEYED_ANSWER_SOURCES: frozenset[str] = frozenset({"official", "key", "derived"})


def check_mcq_integrity(
    question_type: str = "mcq",
    options: Sequence[object] | None = None,
    answer_text: str | None = None,
    answer_source: str | None = None,
    status: str = "live",
) -> list[str]:
    """Guardrail M1: Ensure live MCQs have >=2 non-blank options and a matching keyed answer."""
    if question_type != "mcq" or status != "live":
        return []
    violations: list[str] = []
    opts = list(options) if isinstance(options, (list, tuple)) else []
    if len(opts) < 2:
        violations.append(
            "MCQ Integrity Guardrail M1: A live MCQ must have at least 2 options."
        )
    if any(not isinstance(o, str) or not o.strip() for o in opts):
        violations.append(
            "MCQ Integrity Guardrail M1: Every live MCQ option must contain non-empty text."
        )
    src = (answer_source or "").strip()
    ans = answer_text.strip() if isinstance(answer_text, str) else ""
    if src in _KEYED_ANSWER_SOURCES and ans and answer_text not in opts:
        violations.append(
            "MCQ Integrity Guardrail M1: Keyed answer_text must exactly match one of the MCQ options."
        )
    return violations

