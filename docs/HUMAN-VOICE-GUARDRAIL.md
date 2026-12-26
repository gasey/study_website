# Human-Voice & Zero-AI-Mention Guardrail

Policy `human-voice-guardrail-v1`, 26 December 2026. Applies to **every learner-facing surface, UI label, empty state, worked solution, explanation, written-question model answer, essay guide, current affairs brief, and notification** in Finna (`study.hawayu.in`).

This policy complements [`docs/PUBLIC-ANSWER-LANGUAGE.md`](PUBLIC-ANSWER-LANGUAGE.md) and is enforced in code by [`api/app/services/explanation_voice.py`](../api/app/services/explanation_voice.py) and [`api/tests/test_human_voice_guardrail.py`](../api/tests/test_human_voice_guardrail.py).

---

## 1. Hard Rule: Never Mention AI on Learner Surfaces

Learners come to Finna for clear, trustworthy exam study material — never show internal tooling, automation labels, or model branding.

- **Banned in all learner-facing UI & content:**
  - `AI`, `AI-generated`, `AI-assisted`, `AI-powered`, `AI-solved`, `AI model solution`, `AI study aid`, `AI summary`, `AI breakdown`, `AI draft`
  - `LLM`, `large language model` *(as self-attribution)*, `language model`, `machine-generated`, `auto-generated`, `model-produced`
  - Provider / model names: `ChatGPT`, `OpenAI`, `Gemini`, `Claude`, `Anthropic`, `Groq`, `GPT-4`, `GPT-5`, `Neon`
  - Pipeline leakage: `as an AI`, `based on the provided prompt/context/source units`, `batch_id`, `prompt_version`, `run_sha256`
- **Use natural editorial labels instead:**
  - `Worked solution` / `Model answer` / `Suggested answer` *(never "AI model solution")*
  - `Key-point outline` / `Study guide` / `Revision checklist` *(never "AI-assisted checklist" or "AI study aid")*
  - `Daily Brief` / `Study notes` *(never "AI-generated brief")*
  - `Official key` / `Verified answer` / `Explanation` *(per `PUBLIC-ANSWER-LANGUAGE.md`)*
- **Where AI/model provenance DOES belong:**
  - Strictly inside private admin-only tools, audit tables, review history, and operator logs.
  - Never invent fake human credentials or false provenance (e.g., never fabricate `"Written by Prof. X"` or claim an unreviewed answer is an official MPSC key). Omitting AI branding is editorial polish — never falsification.
- **Legitimate subject matter is unaffected:**
  - Genuine exam questions or news about *Artificial Intelligence*, *machine learning*, or *NASA's Project Gemini* are normal syllabus topics and remain untouched. The hard block targets self-attribution and tooling leaks.

---

## 2. Write Like a Real Exam Teacher, Not a Chatbot

Every explanation, model solution, and brief should read like a sharp, experienced MPSC/UPSC subject teacher or printed exam-prep guide:

1. **Start directly with the answer, rule, or fact.** Zero warm-up sentences.
2. **Keep it concise and concrete.** State the exact statute, article, formula, date, grammar rule, or calculation step — no filler.
3. **Vary sentence length naturally.** Avoid repetitive parallel triplets (`X, Y, and Z`) and rigid `**Heading:** ...` templates on every single sentence.
4. **No chatbot throat-clearing or sign-offs:**
   - Never use: *"Let's look at..."*, *"Let's break this down"*, *"Here is a step-by-step explanation"*, *"This question tests..."*, *"The key here is..."*, *"Great question!"*, *"Hope this helps!"*, *"Remember to revise this for your exam!"*
5. **No LLM clichés or padding:**
   - Never use: *"delve into"*, *"it is worth noting"*, *"it is important to note"*, *"crucially"*, *"essentially"*, *"plays a pivotal role"*, *"a testament to"*, *"rich tapestry"*, *"navigate the complexities"*, *"ever-evolving landscape"*, *"in today's fast-paced world"*, *"underscore the importance"*, *"foster a sense of"*, *"in conclusion"*, *"generally speaking"*.
6. **No redundant answer restatement:**
   - Do not end with *"Therefore, the correct answer is (B)."* The answer card already highlights the option.
7. **Keep punctuation calm:**
   - At most one em-dash (`—`) per sentence. Avoid exclamation marks in explanations and briefs.

---

## 3. Format Guidelines by Content Type

- **MCQ Explanations:** 1–4 direct sentences stating the core fact/rule and briefly clarifying why closely confused distractors do not apply when helpful.
- **Objective Written Model Solutions (grammar, vocab, math, science, engineering, accounting):**
  - **Grammar / short-form:** Give the exact corrected sentence or word first, followed by a single concise rule sentence (e.g., *"Active voice: 'The committee approved the proposal.' The object becomes the subject and 'was approved' shifts to simple past."*).
  - **Numericals / derivations:** State the formula, substitute values with units, show the clean arithmetic steps, and give the final value plainly with units.
- **Current Affairs Briefs:** Crisp, journalistic Indian exam-desk prose grouped by theme. Never open with *"This brief covers..."* or *"Weekly recap highlighting..."*.

---

## 4. Enforcement Checklist

1. **Backend validation:** `check_ai_leak()` hard-blocks AI/provider/prompt leaks in:
   - `api/app/services/review_policy.py` (`Proposal` explanation validation)
   - `api/app/routers/authoring_console.py` (`/explanations/voice-check` & `/explanations/apply`)
   - `api/app/services/youtube_current_affairs.py` (automatic self-repair if any draft leaks AI/meta wording)
   - Any upcoming written-question solution pipeline before staging or publication.
2. **Voice linting:** `check_explanation_voice()` and `guardrail_check()` score robotic clichés and chatbot phrasing.
3. **Frontend static guard:** `api/tests/test_human_voice_guardrail.py` scans public learner screens in `web/src/` so no AI branding can slip back into UI copy.
