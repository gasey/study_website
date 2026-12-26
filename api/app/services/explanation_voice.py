"""Explanation voice linter, zero-AI-mention guardrail & style checks (§VII.8.2).

Policy authority: `docs/HUMAN-VOICE-GUARDRAIL.md` and `docs/PUBLIC-ANSWER-LANGUAGE.md`.

Two levels of enforcement:
- `check_ai_leak()` — HARD BLOCKER on learner-facing text. Catches AI/LLM/model/
  provider self-attribution and internal pipeline leakage ("AI-generated", "as an AI",
  "ChatGPT", "based on the provided prompt", etc.) without false-positiving on genuine
  syllabus topics like Artificial Intelligence or NASA's Project Gemini.
- `check_explanation_voice()` — Non-blocking human-voice style warnings for robotic
  chatbot phrasing, LLM clichés, meta-commentary, and padding.
"""
from __future__ import annotations

import re

# Reusable prompt guardrail appended to internal draft-generation prompts so output
# reads like a concise human MPSC/UPSC teacher and never leaks AI/tooling language.
HUMAN_VOICE_PROMPT_RULES = (
    'Write in plain, natural, human editorial English like a concise Indian exam-prep teacher. '
    'Start directly with the answer, fact, or rule. '
    'NEVER mention AI, LLMs, models, prompts, batches, source units, or automation anywhere in learner text. '
    'Avoid chatbot openers, closings, and clichés ("Let\'s break this down", "Here is a step-by-step", '
    '"It is worth noting", "delve into", "pivotal", "testament to", "rich tapestry", '
    '"Therefore, the correct answer is", "Hope this helps"). '
    'Keep sentences direct, concrete, and varied, with at most one em-dash per sentence.'
)

HARD_AI_LEAK_RULES: list[tuple[str, str, re.Pattern[str]]] = [
    (
        'ai-self-disclosure',
        'Remove AI or language-model self-reference from learner text.',
        re.compile(
            r"\b("
            r"as an ai\b|as a (large )?language model|i am an ai\b|"
            r"ai[- ](generated|assisted|powered|solved|authored|curated|drafted|created|written|produced)|"
            r"ai\s+(model\s+solutions?|solutions?|study\s+aids?|breakdowns?|summar(?:y|ies)|drafts?|notes?|checklists?|answers?|tutors?|helpers?)|"
            r"(generated|written|solved|drafted|created|produced)\s+by\s+(an?\s+)?(ai|llm|language model|model|bot|chatgpt|gemini|claude)|"
            r"(auto|machine)[- ]generated|model[- ]produced"
            r")\b",
            re.I,
        ),
    ),
    (
        'model-provider-leak',
        'Never mention model or provider names in learner-facing copy.',
        re.compile(
            r"\b("
            r"chatgpt|openai|anthropic|groq|"
            r"gpt-[345o][a-z0-9.-]*|claude[- ][0-9a-z.-]+|gemini[- ][0-9][a-z0-9.-]*|"
            r"gemini\s+free|gemini\s+pro|gemini\s+flash|llama[- ][0-9]|qwen[0-9/.-]*"
            r")\b",
            re.I,
        ),
    ),
    (
        'pipeline-leak',
        'Remove internal prompt, batch, or source-unit leakage from learner text.',
        re.compile(
            r"\b("
            r"based on the provided\s+(context|prompt|transcript|source\s+units|snippet|text\s+units)|"
            r"from the supplied\s+(source\s+units|cue\s+ids|transcript)|"
            r"prompt_version|batch_id|run_sha256|cue_ids?"
            r")\b",
            re.I,
        ),
    ),
]

VOICE_RULES: list[tuple[str, str, re.Pattern[str]]] = [
    (
        'reader-address',
        'Avoid addressing the reader ("Let\'s", "we can see", "you should note", "remember that").',
        re.compile(
            r"\b(let['’]s|we can see|we know that|you should note|you can see|remember that|keep in mind)\b",
            re.I,
        ),
    ),
    (
        'meta-commentary',
        'Avoid meta-commentary ("This question tests...", "The key here is...", "It is important to note...").',
        re.compile(
            r"\b(this question (tests|asks|checks)|the key here is|it is important to note|it is worth noting|note that|crucially|essentially)\b",
            re.I,
        ),
    ),
    (
        'answer-restatement',
        'Do not restate the answer option as a conclusion ("Therefore, the correct answer is (B)"). Start with the fact.',
        re.compile(r"\b(therefore|thus|hence|so),?\s+(the\s+)?(correct\s+)?(answer|option)\s+(is|will be)\b", re.I),
    ),
    (
        'hedging-padding',
        'Avoid hedging or closing revision advice ("generally speaking", "it can be said that", "for exam preparation").',
        re.compile(
            r"\b(generally speaking|it can be said that|in conclusion|for exam preparation|make sure to revise)\b",
            re.I,
        ),
    ),
    (
        'ai-cliche',
        'Replace robotic phrasing ("delve into", "pivotal role", "rich tapestry", "here is a step-by-step") with plain direct wording.',
        re.compile(
            r"\b("
            r"delve(s|d|ing)?\s+into|"
            r"plays?\s+a\s+pivotal\s+role|"
            r"a\s+testament\s+to|"
            r"rich\s+tapestry|"
            r"navigate\s+the\s+complexities|"
            r"ever[- ]evolving(\s+landscape)?|"
            r"in\s+today['’]s\s+(fast[- ]paced\s+)?(world|era|landscape)|"
            r"underscore(s|d)?\s+the\s+importance|"
            r"foster(s|ing)?\s+a\s+sense|"
            r"here\s+is\s+(a|the)\s+(step[- ]by[- ]step|detailed|clear|concise)\s+(breakdown|explanation|solution|answer)"
            r")\b",
            re.I,
        ),
    ),
    (
        'bot-closing',
        'Remove chatbot pleasantries ("Great question!", "Hope this helps", "Happy studying").',
        re.compile(r"\b(great question|hope this helps|happy studying|best of luck|feel free to ask)\b", re.I),
    ),
    (
        'em-dash-cascade',
        'Keep at most one em-dash per sentence.',
        re.compile(r"—[^.!?]*—"),
    ),
]


def check_ai_leak(text: str | None) -> list[dict[str, str]]:
    """Return hard-blocking violations if learner-facing text mentions AI/models/prompts."""
    raw = (text or '').strip()
    if not raw:
        return []
    violations: list[dict[str, str]] = []
    for code, guidance, pattern in HARD_AI_LEAK_RULES:
        match = pattern.search(raw)
        if match:
            violations.append({
                'code': code,
                'match': match.group(0),
                'guidance': guidance,
            })
    return violations


def check_explanation_voice(text: str | None) -> list[dict[str, str]]:
    """Return a list of structured voice warnings for an explanation."""
    raw = (text or '').strip()
    if not raw:
        return []
    warnings: list[dict[str, str]] = []
    for code, guidance, pattern in VOICE_RULES:
        match = pattern.search(raw)
        if match:
            warnings.append({
                'code': code,
                'match': match.group(0),
                'guidance': guidance,
            })
    return warnings


def voice_score(text: str | None) -> int:
    """Higher score = worse AI-wording offender for packet ranking."""
    hard = check_ai_leak(text)
    warnings = check_explanation_voice(text)
    raw = (text or '').strip()
    score = len(hard) * 50 + len(warnings) * 10
    if len(raw) > 650:
        score += 5
    return score


def guardrail_check(text: str | None) -> dict:
    """Combined guardrail check for learner-facing solutions, explanations, and briefs."""
    hard = check_ai_leak(text)
    warnings = check_explanation_voice(text)
    return {
        'ok': len(hard) == 0,
        'clean': len(hard) == 0 and len(warnings) == 0,
        'hard_violations': hard,
        'voice_warnings': warnings,
        'score': voice_score(text),
    }
