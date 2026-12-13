"""Read-only MCQ -> Non-MCQ (fill-in-the-blank, single-answer, reveal) extractor & grader.

Strict invariants:
- Reads canonical_questions / appearances / v_scorable / v_question_paths ONLY; zero writes to bank tables.
- Deterministic, policy-driven, and idempotent on (canonical_id, ruleset_version, source_digest).
- Zero-leak public projection: omits options and answer_text for non-MCQ modes.
- Server-side grading with strict 0-typo enforcement on numbers, years, articles, coordinates, formulas, and spelling.
"""
from __future__ import annotations

import hashlib
import html
import json
import re
from dataclasses import asdict, dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

POLICY_PATH = Path(__file__).resolve().parent.parent / "data" / "non-mcq-policy.json"

AnswerType = Literal[
    "number",
    "year",
    "article",
    "coordinate",
    "formula",
    "spelling",
    "cloze",
    "word",
    "phrase",
    "descriptive",
]
StatusType = Literal["auto_approved", "draft", "rejected"]

# --- Markup & Blank Helpers ---
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_BOLD_RE = re.compile(r"\*\*([^*]{1,120})\*\*|__([^_]{1,120})__")
_OPTION_PREFIX_RE = re.compile(r"^\s*(?:\([a-fA-F1-6]\)|[a-fA-F]\s*[.)])\s*")
_BLANK_RE = re.compile(r"_{3,}|\(\s*_{2,}\s*\)|\[\s*_{2,}\s*\]|\(\s*\.\.\.\s*\)")

# --- Gate G1: Structural Hard Rejects ---
_MULTI_PART_RE = re.compile(
    r"\blist[\s-]*i\b|\bstatement[\s-]*i\b|\bassertion\s*\(a\)|\breason\s*\(r\)"
    r"|\bcode\s+given\s+below\b|\bmatch\s+the\s+following\b"
    r"|\bconsider\s+the\s+following\s+statements?\b",
    re.IGNORECASE,
)
_ORDERING_RE = re.compile(
    r"\bchronological\s+order\b|\barrange\s+the\s+following\b|\bcorrect\s+sequence\b"
    r"|\bnorth\s+to\s+south\b|\bsouth\s+to\s+north\b|\beast\s+to\s+west\b|\bwest\s+to\s+east\b",
    re.IGNORECASE,
)
_MAP_MARKER_RE = re.compile(
    r"\bmarked\s+(?:as\s+)?[a-z0-9]\b|\bshaded\s+(?:area|region|part)\b|\bon\s+the\s+(?:given\s+)?map\b",
    re.IGNORECASE,
)

# --- Gate G2: Option-Dependency Rejects ---
_OPTION_DEP_RE = re.compile(
    r"\bwhich\s+(?:one\s+)?of\s+the\s+following\b|\bamong\s+the\s+following\b"
    r"|\bgiven\s+below\b|\blisted\s+below\b|\bmentioned\s+above\b"
    r"|\bodd\s+one\s+out\b|\bfrom\s+the\s+given\s+options?\b",
    re.IGNORECASE,
)
_NEGATIVE_STEM_RE = re.compile(
    r"\bnot\s+(?:true|correct|a\s+part|included|associated|related|belong|an\s+example)\b"
    r"|\b(?:is|are|was|were|does|do|did|has|have|can)\s+not\b"
    r"|\bincorrect(?:ly)?\b|\bexcept\b|\bfalse\s+statement\b",
    re.IGNORECASE,
)
_REWRITE_CANDIDATE_RE = re.compile(
    r"^\s*which\s+(?:one\s+)?of\s+the\s+following\s+(?:is|was|are)\s+the\s+"
    r"(?:capital|founder|author|father|first|largest|longest|highest|deepest|smallest|only|headquarters|si\s+unit)\b"
    r"|^\s*which\s+(?:one\s+)?of\s+the\s+following\s+(?:articles?|amendments?|schedules?)\s+(?:deals?|provides?|abolish|relates?)\b",
    re.IGNORECASE,
)

# --- Gate G3: Meta-Answer Rejects ---
_META_ANSWER_RE = re.compile(
    r"^(?:all|none)\s+of\s+the\s+(?:above|these)\.?$"
    r"|^(?:both|neither)\b"
    r"|^(?:only\s+)?[1-4ivx]+(?:\s*(?:and|,|&)\s*[1-4ivx]+)+(?:\s+only)?\.?$"
    r"|^\(?[a-d]\)?\s*(?:and|&)\s*\(?[a-d]\)?\.?$",
    re.IGNORECASE,
)

# --- Gate G4: Uniqueness & Ambiguity Signals ---
_AMBIGUOUS_OPEN_RE = re.compile(
    r"\bname\s+a\b|\bgive\s+an\s+example\s+of\b|\bwhat\s+are\s+the\s+(?:causes|features|types|examples)\b"
    r"|\bwhich\s+state\s+(?:shares?|borders?)\b|\bname\s+a\s+tributary\b",
    re.IGNORECASE,
)
_UNIQUE_SIGNAL_RE = re.compile(
    r"\b(?:who\s+(?:founded|wrote|invented|discovered|built|was\s+the\s+first|presided|gave\s+the\s+slogan)"
    r"|in\s+which\s+year|which\s+article|which\s+amendment|which\s+schedule|which\s+part\s+of\s+the\s+constitution"
    r"|capital\s+of|headquarters\s+of|father\s+of|si\s+unit\s+of|deficiency\s+of|caused\s+by"
    r"|known\s+as|called\s+the|located\s+in|situated\s+in|separates?\s+\w+"
    r"|chemical\s+name\s+of|chemical\s+formula\s+of|scientific\s+name\s+of|instrument\s+used\s+to\s+measure"
    r"|longest|largest|highest|deepest|smallest|first\s+\w+\s+of\s+india|only\s+\w+)\b",
    re.IGNORECASE,
)

# --- English-Specific Regexes ---
_ENG_ERROR_SPOT_RE = re.compile(
    r"\(\s*[a-d]\s*\).*?/.*?\(\s*[a-d]\s*\)|\bno\s+error\b|\bspot\s+the\s+error\b",
    re.IGNORECASE,
)
_ENG_REARRANGE_RE = re.compile(
    r"\b(?:p\s*,?\s*q\s*,?\s*r\s*,?\s*s|rearrange\s+the\s+(?:parts|sentences|jumbled))\b",
    re.IGNORECASE,
)
_ENG_SYN_ANT_RE = re.compile(
    r"\b(?:synonym|antonym|opposite\s+in\s+meaning|nearest\s+in\s+meaning|similar\s+in\s+meaning)\b",
    re.IGNORECASE,
)
_ENG_SPELLING_NO_CLUE_RE = re.compile(
    r"\b(?:correctly\s+spelt|correct\s+spelling|misspelt\s+word|wrongly\s+spelt)\b",
    re.IGNORECASE,
)
_ENG_IDIOM_MEANING_RE = re.compile(
    r"\b(?:meaning\s+of\s+the\s+idiom|idiom/phrase|best\s+expresses\s+the\s+meaning\s+of)\b",
    re.IGNORECASE,
)
_ENG_FILL_PREFIX_RE = re.compile(
    r"^(?:fill\s+in\s+the\s+blanks?\s+(?:with\s+(?:the\s+)?(?:correct|suitable|appropriate)\s+(?P<tag>preposition|article|tense|verb|conjunction|pronoun|word|phrase|determiner|idiom)s?)?\s*[:\-]?\s*)",
    re.IGNORECASE,
)

# --- General Science Non-Technical Gate Regexes ---
_TECH_SCIENCE_RE = re.compile(
    r"\b(?:calculate|find\s+the\s+value\s+of|molarity|molality|normality|stoichiometr\w*"
    r"|enthalpy|entropy|gibbs|hybridization|iupac|isomer\w*|quantum\s+number|wave\s+function"
    r"|circuit|capacitor|inductor|resistor\s+in\s+(?:series|parallel)|kirchhoff|wheatstone"
    r"|focal\s+length\s+of\s+\d+|velocity\s+of\s+\d+|acceleration\s+of\s+\d+|mass\s+of\s+\d+)\b",
    re.IGNORECASE,
)
_EQUATION_MARKUP_RE = re.compile(r"⇌|→|\\frac|\^{|\\sqrt|(?:\d+\s*[+\-*/=]\s*\d+\s*=)")
_QTY_UNIT_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:kg|g|mg|m/s|km/h|m/s2|n|j|w|hz|v|a|ohm|Ω|mol|cm|mm|k|°c|atm|pa)\b",
    re.IGNORECASE,
)

# --- Polity / History / Geography Normalization Patterns ---
_ARTICLE_RE = re.compile(r"^(?:article|art\.?)\s*(\d+[a-z]?)(?:\s*\(\d+\))?$", re.IGNORECASE)
_AMENDMENT_RE = re.compile(
    r"^(\d+)(?:st|nd|rd|th)?\s*(?:constitutional\s+)?amendment(?:\s+act)?$",
    re.IGNORECASE,
)
_SCHEDULE_RE = re.compile(
    r"^(?:(?:(\d+)(?:st|nd|rd|th)?|(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth))\s+schedule|schedule\s+(\d+|[ivx]+))$",
    re.IGNORECASE,
)
_PART_RE = re.compile(r"^part\s+([ivx]+|\d+)([a-z]?)$", re.IGNORECASE)
_YEAR_RE = re.compile(r"^(?:1\d{3}|20\d{2}|[5-9]\d{2})\s*(?:bc|bce|ad|ce)?$", re.IGNORECASE)
_FULL_DATE_YEAR_RE = re.compile(r"\b(1\d{3}|20\d{2})\b")
_NUMBER_UNIT_RE = re.compile(
    r"^([₹$]?\s*\d+(?:[.,]\d+)?(?:/\d+)?)\s*(%|percent|years?|yrs?|months?|days?|km|m|metres?|meters?|cm|kg|hours?|minutes?|seconds?|°\s*[nswe])?$",
    re.IGNORECASE,
)
_COORDINATE_RE = re.compile(
    r"^(\d+(?:\.\d+)?)\s*(?:°|deg(?:rees?)?)?\s*(?:(\d+)\s*['′])?\s*([nswe]|north|south|east|west)$",
    re.IGNORECASE,
)
_FORMULA_RE = re.compile(r"^(?:[A-Z][a-z]?\d*){1,6}$")
_VITAMIN_RE = re.compile(r"^vitamin\s+[a-z]\d*$", re.IGNORECASE)

_ORDINAL_WORDS = {
    "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6,
    "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10, "eleventh": 11, "twelfth": 12,
}
_NUM_TO_ORDINAL = {
    1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", 6: "6th",
    7: "7th", 8: "8th", 9: "9th", 10: "10th", 11: "11th", 12: "12th",
}
_ROMAN_TO_INT = {
    "i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8,
    "ix": 9, "x": 10, "xi": 11, "xii": 12, "xiii": 13, "xiv": 14, "xv": 15,
    "xvi": 16, "xvii": 17, "xviii": 18, "xix": 19, "xx": 20, "xxi": 21, "xxii": 22,
}
_INT_TO_ROMAN = {v: k for k, v in _ROMAN_TO_INT.items()}


@lru_cache(maxsize=1)
def load_policy(path: str | None = None) -> dict[str, Any]:
    target = Path(path) if path else POLICY_PATH
    with target.open("r", encoding="utf-8") as fh:
        return json.load(fh)


@dataclass(frozen=True)
class ExtractionResult:
    canonical_id: str | None
    ruleset_version: str
    source_digest: str
    domain: str | None
    status: StatusType
    eligible_modes: tuple[str, ...]
    prompt_text: str
    hint_tag: str | None
    answer_canonical: str
    answer_aliases: tuple[str, ...]
    answer_type: AnswerType
    confidence: float
    reject_reason: str | None = None
    rewrite_candidate: bool = False
    future_mode: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class GradeResult:
    correct: bool
    match_kind: Literal["exact", "alias", "fuzzy", "incorrect"]
    normalized_submission: str
    canonical_answer: str


def strip_markup(raw: str | None) -> str:
    if not raw:
        return ""
    s = _BOLD_RE.sub(lambda m: m.group(1) or m.group(2) or "", raw)
    s = html.unescape(_HTML_TAG_RE.sub(" ", s))
    return " ".join(s.split()).strip()


def clean_answer(raw: str | None) -> str:
    s = strip_markup(raw)
    s = _OPTION_PREFIX_RE.sub("", s)
    return s.strip(" .;")


def source_digest(
    question: str | None,
    options: list[str] | tuple[str, ...] | None,
    answer_text: str | None,
    direction: str | None = None,
    passage: str | None = None,
) -> str:
    payload = "|".join([
        question or "",
        json.dumps(list(options or []), ensure_ascii=False),
        answer_text or "",
        direction or "",
        passage or "",
    ])
    return hashlib.md5(payload.encode("utf-8")).hexdigest()


def resolve_domain(taxonomy_ids: list[str] | tuple[str, ...] | set[str], policy: dict[str, Any]) -> str | None:
    nodes = set(taxonomy_ids or ())
    for domain, cfg in policy["priority_domains"].items():
        if nodes & set(cfg.get("excluded_taxonomy_ids", ())):
            return None
    for domain, cfg in policy["priority_domains"].items():
        if nodes & set(cfg.get("taxonomy_ids", ())):
            return domain
    return None


def _normalize_for_match(text: str, *, strip_articles: bool = True) -> str:
    s = strip_markup(text).lower()
    s = s.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')
    s = re.sub(r"[^\w\s°%./'-]", " ", s)
    s = " ".join(s.split()).strip(" .,-;:")
    if strip_articles:
        s = re.sub(r"^(?:the|a|an)\s+", "", s)
    return s


def _levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i] + [0] * len(b)
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr[j] = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
        prev = curr
    return prev[-1]


def _detect_answer_type(answer: str, prompt: str, domain: str | None, has_blank: bool) -> AnswerType:
    ans = answer.strip()
    if domain == "english" and _ENG_SPELLING_NO_CLUE_RE.search(prompt):
        return "spelling"
    if _ARTICLE_RE.match(ans) or _AMENDMENT_RE.match(ans) or _SCHEDULE_RE.match(ans):
        return "article"
    if _COORDINATE_RE.match(ans):
        return "coordinate"
    if _YEAR_RE.match(ans):
        return "year"
    if _NUMBER_UNIT_RE.match(ans):
        return "number"
    if _VITAMIN_RE.match(ans) or (_FORMULA_RE.match(ans) and any(ch.isdigit() for ch in ans)):
        return "formula"
    if has_blank and len(ans.split()) <= 3:
        return "cloze"
    words = ans.split()
    if len(words) == 1:
        return "word"
    if len(words) <= 4 and len(ans) <= 40:
        return "phrase"
    return "descriptive"


def _expand_aliases(
    answer: str,
    prompt: str,
    domain: str | None,
    policy: dict[str, Any],
) -> tuple[str, tuple[str, ...]]:
    canonical = clean_answer(answer)
    aliases: set[str] = set()
    low = _normalize_for_match(canonical, strip_articles=False)
    prompt_low = prompt.lower()

    # Strip parenthetical notes as an alias: "Aizawl (Mizoram)" -> "Aizawl"
    no_paren = re.sub(r"\s*\([^)]*\)", "", canonical).strip()
    if no_paren and no_paren.lower() != canonical.lower():
        aliases.add(no_paren)

    # Polity: Articles, Amendments, Schedules, Parts
    if m := _ARTICLE_RE.match(canonical):
        num = m.group(1)
        aliases.update({num, f"art {num}", f"art. {num}", f"article {num}"})
    if m := _AMENDMENT_RE.match(canonical):
        num = m.group(1)
        ord_str = _NUM_TO_ORDINAL.get(int(num), f"{num}th") if num.isdigit() else num
        aliases.update({num, ord_str, f"{ord_str} amendment", f"{ord_str} caa", f"{ord_str} constitutional amendment"})
    if m := _SCHEDULE_RE.match(canonical):
        raw_num = m.group(1) or m.group(3)
        word = m.group(2)
        n: int | None = None
        if raw_num:
            n = int(raw_num) if raw_num.isdigit() else _ROMAN_TO_INT.get(raw_num.lower())
        elif word:
            n = _ORDINAL_WORDS.get(word.lower())
        if n:
            ord_str = _NUM_TO_ORDINAL.get(n, f"{n}th")
            aliases.update({str(n), ord_str, f"schedule {n}", f"{ord_str} schedule"})
            if n in _INT_TO_ROMAN:
                aliases.add(f"schedule {_INT_TO_ROMAN[n]}")
    if m := _PART_RE.match(canonical):
        token, suffix = m.group(1).lower(), m.group(2).lower()
        if token in _ROMAN_TO_INT:
            n = _ROMAN_TO_INT[token]
            aliases.update({f"part {n}{suffix}", f"{n}{suffix}", f"{token}{suffix}"})
        elif token.isdigit() and int(token) in _INT_TO_ROMAN:
            rom = _INT_TO_ROMAN[int(token)]
            aliases.update({f"part {rom}{suffix}", f"{rom}{suffix}", f"{token}{suffix}"})

    # Numeric / units / coordinates
    if m := _NUMBER_UNIT_RE.match(canonical):
        val = m.group(1).replace("₹", "").replace("$", "").strip()
        unit = (m.group(2) or "").lower()
        if val:
            aliases.add(val)
        if unit == "%":
            aliases.add(f"{val} percent")
        elif unit in ("year", "years", "yr", "yrs"):
            aliases.update({f"{val} years", f"{val} yrs"})

    if m := _COORDINATE_RE.match(canonical):
        deg, mins, hemi = m.group(1), m.group(2), m.group(3).lower()
        h_short = hemi[0]
        h_full = {"n": "north", "s": "south", "e": "east", "w": "west"}[h_short]
        if mins:
            dec = f"{int(deg) + int(mins)/60:.1f}"
            aliases.update({f"{deg}°{mins}' {h_short}", f"{dec}° {h_short}", f"{dec} {h_short}", f"{dec} degrees {h_full}"})
        else:
            aliases.update({f"{deg}° {h_short}", f"{deg}°{h_short}", f"{deg} {h_short}", f"{deg} degrees {h_full}"})

    # History: "In which year..." with a full date answer -> promote year
    if domain == "history" and "which year" in prompt_low:
        if ym := _FULL_DATE_YEAR_RE.search(canonical):
            yr = ym.group(1)
            if yr != canonical:
                aliases.add(canonical)
                canonical = yr

    # History: Honorific stripping
    if domain == "history":
        for hon in policy.get("honorifics", ()):
            pat = rf"^{re.escape(hon)}\s+"
            stripped = re.sub(pat, "", canonical, flags=re.IGNORECASE).strip()
            if stripped and stripped.lower() != canonical.lower():
                aliases.add(stripped)

    # Geography: Context-aware feature suffix stripping
    if domain == "geography":
        for suffix in policy.get("geography_feature_suffixes", ()):
            if suffix.rstrip(".") in prompt_low:
                # Suffix form: "Godavari River" -> "Godavari"
                s_end = re.sub(rf"\s+{re.escape(suffix)}$", "", canonical, flags=re.IGNORECASE).strip()
                if s_end and s_end.lower() != canonical.lower():
                    aliases.add(s_end)
                # Prefix form: "Mount Everest" / "Mt. Everest" -> "Everest"
                s_start = re.sub(rf"^{re.escape(suffix)}\s+", "", canonical, flags=re.IGNORECASE).strip()
                if s_start and s_start.lower() != canonical.lower():
                    aliases.add(s_start)

    # General Science: SI unit symbol aliases (only when stem asks for unit)
    if domain == "general_science" and "unit" in prompt_low:
        for unit_name, syms in policy.get("si_units", {}).items():
            if low == unit_name or low in syms:
                aliases.add(unit_name)
                aliases.update(syms)

    # Curated equivalence groups per domain
    if domain:
        for group in policy.get("domain_aliases", {}).get(domain, ()):
            norm_group = {_normalize_for_match(g, strip_articles=False) for g in group}
            if low in norm_group or _normalize_for_match(canonical, strip_articles=False) in norm_group:
                aliases.update(group)

    # Remove canonical self-duplicates
    canon_norm = _normalize_for_match(canonical, strip_articles=False)
    cleaned_aliases = sorted({a.strip() for a in aliases if a.strip() and _normalize_for_match(a, strip_articles=False) != canon_norm})
    return canonical, tuple(cleaned_aliases)


def classify_question(
    row: dict[str, Any],
    taxonomy_ids: list[str] | tuple[str, ...] | set[str],
    policy: dict[str, Any] | None = None,
) -> ExtractionResult:
    """Classify a single MCQ row from v_scorable into non-MCQ modes under guardrails."""
    pol = policy or load_policy()
    ruleset_version = pol["ruleset_version"]
    canonical_id = row.get("id") or row.get("canonical_id")
    raw_q = row.get("question") or ""
    raw_opts = row.get("options") or []
    raw_ans = row.get("answer_text") or ""
    raw_dir = row.get("appearance_direction") or row.get("direction") or ""
    raw_passage = row.get("appearance_passage") or row.get("passage") or ""
    has_diagram = bool(row.get("appearance_has_diagram") or row.get("has_diagram"))
    figure_image = row.get("appearance_figure_image") or row.get("figure_image")

    digest = source_digest(raw_q, raw_opts, raw_ans, raw_dir, raw_passage)
    prompt = strip_markup(raw_q)
    direction = strip_markup(raw_dir)
    answer = clean_answer(raw_ans)
    domain = resolve_domain(taxonomy_ids, pol)

    def reject(reason: str, *, rewrite_candidate: bool = False, future_mode: str | None = None) -> ExtractionResult:
        return ExtractionResult(
            canonical_id=canonical_id,
            ruleset_version=ruleset_version,
            source_digest=digest,
            domain=domain,
            status="rejected",
            eligible_modes=(),
            prompt_text=prompt,
            hint_tag=None,
            answer_canonical=answer,
            answer_aliases=(),
            answer_type="descriptive",
            confidence=0.0,
            reject_reason=reason,
            rewrite_candidate=rewrite_candidate,
            future_mode=future_mode,
        )

    if domain is None:
        return reject("outside_priority_domains")
    if not prompt or not answer:
        return reject("empty_stem_or_answer")

    # --- Gate G1: Structural Hard Rejects ---
    if has_diagram or figure_image:
        return reject("has_diagram")
    if strip_markup(raw_passage):
        return reject("has_passage")
    combined_stem = f"{direction} {prompt}".strip()
    if _MULTI_PART_RE.search(combined_stem):
        return reject("multi_part_or_match_list")
    if _ORDERING_RE.search(combined_stem):
        return reject("ordering_question", future_mode="ordering")
    if domain == "geography" and _MAP_MARKER_RE.search(combined_stem):
        return reject("map_marked_question")

    # --- Gate G3: Meta-Answer Rejects ---
    if _META_ANSWER_RE.match(answer):
        return reject("meta_answer")

    # --- Gate G2: Option-Dependency Rejects ---
    if _NEGATIVE_STEM_RE.search(prompt):
        return reject("negative_or_exclusion_stem")
    if _OPTION_DEP_RE.search(prompt):
        is_rewrite = bool(_REWRITE_CANDIDATE_RE.search(prompt))
        return reject("option_dependent_stem", rewrite_candidate=is_rewrite)

    # --- Domain-Specific Hard Gates ---
    hint_tag: str | None = None
    force_reveal_only = False

    if domain == "english":
        if _ENG_ERROR_SPOT_RE.search(combined_stem) or answer.lower() == "no error":
            return reject("english_error_spotting")
        if _ENG_REARRANGE_RE.search(combined_stem):
            return reject("english_rearrangement", future_mode="ordering")
        if _ENG_SPELLING_NO_CLUE_RE.search(combined_stem):
            return reject("english_spelling_without_clue")
        if _ENG_SYN_ANT_RE.search(combined_stem):
            # Too many valid synonyms/antonyms for open typed recall; safe for reveal/masked modes.
            force_reveal_only = True
            hint_tag = "Synonym/Antonym"
        if _ENG_IDIOM_MEANING_RE.search(combined_stem) and not _BLANK_RE.search(prompt):
            force_reveal_only = True
            hint_tag = "Idiom Meaning"
        # Clean filler prefix on fill-in-the-blank questions
        if m := _ENG_FILL_PREFIX_RE.match(prompt):
            if m.group("tag"):
                hint_tag = m.group("tag").title()
            cleaned_prompt = prompt[m.end():].strip()
            if cleaned_prompt:
                prompt = cleaned_prompt

    elif domain == "general_science":
        if _TECH_SCIENCE_RE.search(combined_stem):
            return reject("technical_science_stem")
        if _EQUATION_MARKUP_RE.search(prompt) or _EQUATION_MARKUP_RE.search(answer):
            return reject("technical_science_equation")
        if len(_QTY_UNIT_RE.findall(prompt)) >= 2:
            return reject("technical_science_numerical_problem")

    # --- Gate G4: Ambiguity & Answer Shape ---
    if _AMBIGUOUS_OPEN_RE.search(prompt):
        force_reveal_only = True

    has_blank = bool(_BLANK_RE.search(prompt))
    answer_canonical, answer_aliases = _expand_aliases(answer, prompt, domain, pol)
    answer_type = _detect_answer_type(answer_canonical, prompt, domain, has_blank)

    ans_chars = len(answer_canonical)
    ans_words = len(answer_canonical.split())
    prompt_chars = len(prompt)

    # Confidence scoring
    confidence = 0.72
    if has_blank:
        confidence += 0.18
    if _UNIQUE_SIGNAL_RE.search(prompt):
        confidence += 0.16
    if answer_type in ("year", "article", "coordinate", "formula"):
        confidence += 0.14
    elif answer_type in ("number", "cloze", "word"):
        confidence += 0.10
    if prompt.endswith("?") and ans_words <= 3:
        confidence += 0.06
    if force_reveal_only:
        confidence = min(confidence, 0.78)
    confidence = round(min(confidence, 0.99), 2)

    # Route eligible modes from policy thresholds
    modes_cfg = pol["modes"]
    eligible: list[str] = []

    if not force_reveal_only:
        fb = modes_cfg["fill_blank"]
        if (
            has_blank
            and prompt_chars <= fb["max_prompt_chars"]
            and ans_chars <= fb["max_answer_chars"]
            and ans_words <= fb["max_answer_words"]
        ):
            eligible.append("fill_blank")

        sa = modes_cfg["single_answer"]
        if (
            prompt_chars <= sa["max_prompt_chars"]
            and ans_chars <= sa["max_answer_chars"]
            and ans_words <= sa["max_answer_words"]
        ):
            eligible.append("single_answer")

    rr = modes_cfg["reveal_recall"]
    if (
        prompt_chars <= rr["max_prompt_chars"]
        and ans_chars <= rr["max_answer_chars"]
        and ans_words <= rr["max_answer_words"]
    ):
        eligible.append("reveal_recall")

    if not eligible:
        return reject("exceeds_mode_length_bounds")

    # Gate G5: Status routing
    primary_mode = eligible[0]
    min_conf = modes_cfg[primary_mode]["min_confidence"]
    if confidence >= min_conf:
        status: StatusType = "auto_approved"
    elif confidence >= 0.55:
        status = "draft"
    else:
        return reject("low_confidence")

    return ExtractionResult(
        canonical_id=canonical_id,
        ruleset_version=ruleset_version,
        source_digest=digest,
        domain=domain,
        status=status,
        eligible_modes=tuple(eligible),
        prompt_text=prompt,
        hint_tag=hint_tag,
        answer_canonical=answer_canonical,
        answer_aliases=answer_aliases,
        answer_type=answer_type,
        confidence=confidence,
    )


def grade_submission(
    submitted_text: str,
    answer_canonical: str,
    answer_aliases: list[str] | tuple[str, ...] = (),
    answer_type: AnswerType = "phrase",
) -> GradeResult:
    """Grade a learner's typed answer with strict 0-typo rules on precision types."""
    strip_art = answer_type not in ("spelling", "cloze", "formula")
    norm_sub = _normalize_for_match(submitted_text, strip_articles=strip_art)
    norm_canon = _normalize_for_match(answer_canonical, strip_articles=strip_art)

    if not norm_sub:
        return GradeResult(False, "incorrect", norm_sub, answer_canonical)

    if norm_sub == norm_canon:
        return GradeResult(True, "exact", norm_sub, answer_canonical)

    norm_aliases = [_normalize_for_match(a, strip_articles=strip_art) for a in answer_aliases]
    if norm_sub in norm_aliases:
        return GradeResult(True, "alias", norm_sub, answer_canonical)

    # Zero typo tolerance on precision answer types
    if answer_type in ("number", "year", "article", "coordinate", "formula", "spelling"):
        return GradeResult(False, "incorrect", norm_sub, answer_canonical)

    # Controlled fuzzy tolerance for longer words/proper nouns
    candidates = [norm_canon, *norm_aliases]
    for target in candidates:
        if not target:
            continue
        if len(target) >= 11:
            max_dist = 2
        elif len(target) >= 6:
            max_dist = 1
        else:
            max_dist = 0
        if max_dist > 0 and _levenshtein(norm_sub, target) <= max_dist:
            return GradeResult(True, "fuzzy", norm_sub, answer_canonical)

    return GradeResult(False, "incorrect", norm_sub, answer_canonical)


def _letter_mask(answer: str) -> str:
    """Build a progressive Hint-1 mask (e.g. 'Article 17' -> 'A______ 1_')."""
    parts = []
    for tok in answer.split():
        if len(tok) <= 1:
            parts.append("_")
        else:
            parts.append(tok[0] + "_" * (len(tok) - 1))
    return " ".join(parts)


def project_public_item(extraction: ExtractionResult) -> dict[str, Any]:
    """Zero-leak API projection: never includes options or answer_text."""
    return {
        "canonical_id": extraction.canonical_id,
        "domain": extraction.domain,
        "eligible_modes": list(extraction.eligible_modes),
        "prompt_text": extraction.prompt_text,
        "hint_tag": extraction.hint_tag,
        "answer_type": extraction.answer_type,
        "word_count": len(extraction.answer_canonical.split()),
        "char_count": len(extraction.answer_canonical),
        "hint_mask": _letter_mask(extraction.answer_canonical),
        "can_reveal_options": True,
    }
