# Vocabulary V2 — word-first design and MCQ extraction guideline

Version 1.0 · 2 December 2026 · **Design and guideline. No migration, deployment, extraction run or
content publication is claimed or performed by this document.**

Supersedes nothing. It builds on the shipped engines described in
[VOCABULARY-AUTOMATIC.md](VOCABULARY-AUTOMATIC.md) (bank recognition, migration 0048) and the curated
card layer (migration 0106, `services/curated_practice.py`), and answers one question those documents
left open: **where the words come from.**

## 1. What was measured

Read-only queries against production `mpsc` on 2 December 2026. These supersede counts in older
documents; re-measure before acting on them.

### 1.1 The engines are built and unused

| | |
| --- | --- |
| `vocabulary_state` rows / distinct users | **3 / 1** |
| `vocabulary_cards` ever issued | 6 |
| `review_items` of `item_type='vocab'` | 1 |
| **`vocab_decks` / `vocab_cards` / `vocab_exposures`** | **0 / 0 / 0** |
| `material_revisions` with `kind='vocabulary-deck'` | **0** |
| Published `materials` of any kind | 12 |

The curated layer — nine tables, four practice modes, an authoring console, immutability triggers and
six deploy/rehearse/verify scripts — has never held a row. Its publication trigger has never fired.
This is the fourth complete system to ship empty (`posts`, `v_question_stats`, the authoring queues).
The constraint is not engine capability.

### 1.2 The bank gate is answer provenance, nothing else

`english/vocabulary`, by `answer_source`:

| `answer_source` | status | questions | have explanation |
| --- | --- | ---: | ---: |
| **`derived`** | live | **3,377** | **3,377** |
| `official` | live | 303 | 256 |
| `key` | live | 32 | 32 |
| `inferred` | held | 37 | 0 |
| `none` | live | 22 | 0 |
| other | held | 10 | 7 |

`v_scorable` requires `answer_source IN ('official','key')`. `v_vocabulary_eligible` adds option and
appearance checks that reject **nothing further** — scorable and eligible are equal at every subtopic:

| Subtopic | tagged | scorable | eligible (`focus='all'`) |
| --- | ---: | ---: | ---: |
| `idioms-and-phrases` | 1,375 | 74 | 74 |
| *(no subtopic)* | 940 | 122 | 122 |
| `synonyms` | 599 | 45 | 45 |
| `one-word-substitution` | 508 | 41 | 41 |
| `antonyms` | 359 | 53 | 53 |
| **Total** | **3,781** | **335** | **335** |

**8.9% of the vocabulary bank is reachable by the trainer.** The other 3,446 questions are not
defective; they carry an answer and an explanation and fail one predicate. At `DAILY_NEW=5`
(`vocabulary_scheduler.py:6`) a single learner exhausts all 335 in 67 days.

### 1.3 Why this is not fixed by relaxing the gate

It must not be relaxed. `CLAUDE.md` forbids promoting an AI inference to an official key;
`PUBLIC-ANSWER-LANGUAGE.md` reserves *Verified answer* for reviewed answers;
`VOCABULARY-AUTOMATIC.md` §"Server contract" states *never fall back to derived/inferred answers*.
A derived answer is one model's opinion. Scheduling a learner's retention against it, labelled as a
checked answer, is the exact failure those rules exist to prevent.

**The curated layer is the sanctioned crossing.** A curated result already returns
`answer_source:'editorial'`, `verified:false`, `source:'reviewed-editorial'`
(`curated_practice.py:177`). Its claim is *an editor reviewed this word and its meaning*, not *this is
the official answer to question Q*. That claim can be honestly made about a word harvested from a
derived-answer question, **because a human reviews the card before publication and the card does not
cite the question's key as authority.**

Extraction is therefore not a loophole around provenance. It is a change of evidence class, performed
by a reviewer, in the layer built to hold it.

---

## 2. Design upgrade

Five changes. (1) and (2) are the design; (3)–(5) are the smaller corrections that make it usable.

### 2.1 The unit of learning becomes the word, not the question

Today the two engines count different things. Bank recognition keys state on
`(user_id, question_id)`; the curated layer keys on a card whose id is
`sha256(deck_id ∥ block_id ∥ language ∥ normalized word)` (migration 0106) — deck-scoped, so the same
word in two decks is two cards with two schedules.

`curated_practice.catalog` already compensates by folding on `word_key` to produce `known`
(`curated_practice.py:209-225`), but scheduling does not fold. A learner who meets *ubiquitous* in the
UDC deck and again in the Prelims deck answers it twice and builds two independent ladders.

**Change:** add a reviewed `lexeme` identity — `(language, word_key, sense_ordinal)` — that cards
reference. Schedule on the lexeme; present through the card. Two decks containing the same word share
one ladder; two genuinely different senses of one spelling stay separate because `sense_ordinal` is an
editorial decision, not a string match.

This is the one structural change worth a migration. It is additive: existing per-card rows project
onto lexemes one-to-one until a second deck exists, so it can land before any content does — and it
must, because retrofitting a shared ladder after learners have per-deck history means reconciling
schedules, which is the kind of rebuild that loses evidence.

Explicitly not included: a sense graph, automatic synonym linking, or inferring that two cards share a
sense. The editor declares the sense. Nothing is merged on spelling alone.

### 2.2 Decks are seeded by extraction, authored by review

The authoring console asks an editor to type a word, a meaning, a usage sentence, 2–6 recognition
distractors, a cloze sentence with one `{{word}}` gap, 2–6 cloze distractors and a source note
(`curated_vocabulary.py:publishable`). That is nine fields per card. Fifty cards is 450 fields. Nobody
has done it once, which is the measurement in §1.1.

**Change:** a seeding step produces *draft* cards from bank MCQs with most fields pre-filled, and the
editor's job becomes review-and-correct rather than compose-from-blank. §3 is that guideline.

The split is firm:

- **Extraction may only write `materials` drafts.** It never touches `canonical_questions`,
  `appearances`, `question_classifications`, answer keys or taxonomy. It is a reader of the bank.
- **Publication is unchanged.** A draft becomes live only through the existing material review and
  publish flow, whose trigger (`capture_vocab_material`) populates `vocab_decks`. No new publication
  path, no bypass, no bulk auto-publish.
- **No card may be published unreviewed**, regardless of how confident the seeding was.

### 2.3 Open vocabulary to guests

15,460 `gues_` rows exist and ~800 are minted daily, against 4 distinct answerers in the last 7 days.
Vocabulary currently requires an account — `inbox_identity` raises `401 Sign in to contribute` with no
session (`review_identity.py:19`), a boundary `VOCABULARY-AUTOMATIC.md` accepted deliberately
("guest scheduler/adoption is deferred").

At four weekly actives that deferral is the binding constraint on the whole feature. A visitor cannot
reach the one screen most likely to convert them.

**Change:** guests may answer a bounded trial — suggest 5 cards, client-held state, no server
schedule — then are offered sign-in to keep their review dates. Preserve every existing rule: no
server `review_items` row without an account, no device header accepted as identity, no retroactive
import of trial answers into a new account's evidence chain. The trial produces no mastery claim and
no attempt row. It is a sample, not a session.

This is a product decision with a privacy surface; it should be confirmed before building.

### 2.4 Make the daily-new ceiling deck-aware

`DAILY_NEW=5` is global and shared across both engines (`curated_practice.new_today` sums
`vocabulary_state` and `vocab_exposures` first-review dates). With 335 eligible bank items that cap is
protective. Once a 200-word curated deck exists, a learner starting a deck for an exam three weeks
away is rate-limited to 5/day and cannot finish it. Allow a deck to declare an intake target within a
bounded maximum; keep the global cap as the default.

### 2.5 Watch `vocabulary_decks.catalog` before the bank grows

`catalog` runs `VERIFIED_ACTIVITY`, four materialized CTEs and a `practice_request_receipts` join keyed
on a sha256 string concatenation on every deck-list load, to compute one `reviewed` boolean — then
calls `curated_practice.catalog`, which issues a `user_vocab_deck_mastery` lookup *and* a correlated
`EXISTS` **per deck** (`curated_practice.py:227-244`). Free at 562 attempts. Measure it on a clone at
realistic deck counts before publishing broadly; the OCI benchmarks already record two slow queries
and this has the shape of a third.

---

## 3. Extraction guideline

**Scope.** Turning an existing bank MCQ into a *draft* curated word card. Everything below is a rule
for producing drafts for human review. No rule here authorizes publication.

### 3.1 The fields extraction must fill, and what an MCQ actually supplies

`publishable()` demands all of: `word`, `meaning`, `usage`, `source_note`, `recognition_options`
(2–6 distinct, containing `meaning` exactly once), `cloze_sentence` (exactly one `{{word}}`),
`cloze_options` (2–6 distinct, containing `word` exactly once); plus `mizo_gloss` and optionally
`mizo_options` for `language='mizo-english'`.

An MCQ supplies at most: a headword or a sentence, a key, a list of distractors, sometimes an
explanation. **It never supplies `source_note`** — that is the editor's attribution and must be
written, never auto-filled with a question id alone.

### 3.2 The option-mapping rule

This is the one mechanical rule that does most of the work, and getting it backwards silently produces
unanswerable cards.

> **Look at what the options *are*, not what the question asks.**
> Options that are **meanings or glosses** → they are `recognition_options`.
> Options that are **words or phrases** → they are `cloze_options`.
> The other list must be authored, or borrowed from sibling cards in the same deck.

Worked, from live rows:

- `Will-o-the-wisp` → key `anything which eludes or deceives`. Options are meanings. The distractors
  become `recognition_options`; `cloze_options` must be authored (other idioms).
- `A person who writes books` → key `author`. Options are words. The distractors become
  `cloze_options`; `recognition_options` (rival meanings) must be authored.

Borrowing distractors from sibling cards is permitted and is the cheapest way to fill the empty list,
subject to §3.6.

### 3.3 Per-subtopic recipes

Ranked by how much of a card the question supplies. Counts are §1.2's.

#### A. Idioms and phrases, sentence-embedded with markup — *best source*

371 of the 1,375 idiom questions carry `question_markup`, which marks the target span in markdown
bold: `She shed **crocodile tears** at her husband's funeral.`

This single question yields almost a complete card:

| Field | From |
| --- | --- |
| `word` | the bolded span — `crocodile tears` |
| `meaning` | the key — `unreal tears` |
| `usage` | the plain `question` text, verbatim |
| `cloze_sentence` | `question_markup` with the bolded span replaced by `{{word}}` |
| `recognition_options` | the option list (they are meanings) |
| `cloze_options` | **author or borrow** |
| `source_note` | **author** |

The sentence does double duty as `usage` and as the cloze frame. Nothing else in the bank gives you
both for free.

#### B. Idioms and phrases, bare stem

620 idiom questions have a stem ≤40 characters — the idiom alone (`Past master`, `rub shoulders with`,
`To be snowed under`). Yields `word`, `meaning`, `recognition_options`. **`usage` and `cloze_sentence`
must be authored**, and for an idiom that is real work: a natural sentence using the idiom correctly.
Flag these as *needs usage* rather than shipping a weak sentence.

#### C. One-word substitution — *best meaning quality*

508 questions; the stem **is** a definition and the key **is** the word. The cleanest `word`/`meaning`
pair in the bank, and the `meaning` needs no paraphrasing. Options are words → `cloze_options`.
`recognition_options` (rival meanings) and `usage` must be authored.

#### D. Synonyms

599 questions. `word` = the headword, `meaning` ≈ the key. **A synonym is not a definition.** Treat the
key as a *gloss candidate*, present it to the editor as a suggestion, and require confirmation before
it becomes `meaning`. Where the question carries an explanation (most do), the explanation is usually
a better `meaning` source than the key. Options are meanings → `recognition_options`.

#### E. Antonyms — *word harvest only*

359 questions. The key is the **opposite** of the headword, so it cannot become `meaning`, and the
distractors live in antonym-space — one of them may be a near-synonym of the true meaning, which would
make a recognition card with two correct answers.

**Rule: from an antonym question, extract the headword and (where the stem is a sentence with markup)
the `usage` sentence. Extract nothing else.** `meaning`, both option lists and the cloze are authored.
These questions tell you *which words are worth teaching*; they do not teach them.

#### F. Untagged — *do not extract*

940 questions carry no subtopic, and 615 of them contain a blank, which suggests a large share are
fill-in-the-blank grammar items mis-filed under vocabulary. Extraction cannot pick a recipe without
knowing the question type. **Triage via `QUESTION-TAGGING-RULES.md` first.** This is the largest single
unlock in the bank and it is tagging work, not extraction work.

### 3.4 The target-span rule (hard reject)

For any sentence-embedded question, extraction must know **which span the question is about**.
`question_markup` is the only reliable carrier, and `[mpsc-underline-recovery]` records 130 English
questions that already lost this mark once.

**If a sentence-embedded question has no `question_markup` bold span, no blank, and no quoted or
explicitly named target, it is not extractable. Reject it.** Do not guess the target from the key, the
explanation, or by finding the rarest word in the sentence. A wrongly chosen span produces a card that
teaches the wrong word with a correct-looking meaning, which is the worst failure mode available here
and is invisible on review unless the reviewer re-reads the source.

Where the markup carries a blank rather than a bold span (`How has all this __________?`), the blank
is the target and the key is the `word`; the sentence is already a cloze frame.

### 3.5 What is never extracted

- Questions with `status != 'live'`, `key_disputed`, or a `source_defect`.
- `answer_source='none'` or a null `answer_text` — there is nothing to read.
- Questions whose answer is `inferred` **and** held (37 rows). Derived-but-live is extractable under
  §3.7; inferred-and-held is not.
- Anything from a passage-dependent question whose meaning relies on the passage (`has_passage`,
  19 rows across vocabulary). The word's meaning there is contextual, not general.
- Comprehension, grammar, sentence-correction and writing questions, regardless of how lexical they
  look. Only `english/vocabulary` is in scope.
- Proper nouns, exam-specific jargon, and words appearing only in a mis-OCR'd form.
- **Any card where extraction had to invent the meaning.** An empty field routed to an editor is
  correct; a plausible guess is not.

### 3.6 Distractor rules

1. Preserve the source's distractors verbatim where the mapping in §3.2 allows. They came from a real
   paper and are better calibrated than anything authored fresh.
2. Never reuse the **key** of one card as a distractor on another card in the same deck without
   checking it is not also a correct answer. `publishable()` enforces *distinct* and *contains the
   answer exactly once*; it cannot detect two options that are both true.
3. Borrowed distractors must come from the same subtopic and register. A meaning borrowed from an
   idiom card is an implausible distractor on a one-word-substitution card, and implausible
   distractors teach option-elimination rather than the word.
4. 2–6 options. Prefer 4, matching the papers.
5. Normalize with `word_key` before the uniqueness check — the validator does, and a draft that passes
   locally but 422s at publish wastes a review cycle.

### 3.7 Provenance recorded on every extracted card

Each draft card records, for the reviewer and in the published `source_note`:

- the canonical question id and the appearance it was read from;
- the question's `answer_source` at extraction time (**`derived` for the large majority**);
- which fields were extracted verbatim, which were derived, and which were left empty;
- the extraction ruleset version.

The reviewer sees `answer_source='derived'` and knows the gloss is one model's reading, not a key.
The published card still claims only `verified:false`, `answer_source:'editorial'` — it inherits no
authority from the question. If the source question is later corrected or withdrawn, this record is
what lets the affected cards be found; the content-hash machinery in 0106 handles the learner-side
invalidation once they are.

### 3.8 The reviewer's checklist

Per card, before publish:

- [ ] Is `word` the span the question was actually asking about? (Re-read the source stem.)
- [ ] Is `meaning` a *definition*, not a synonym or an antonym?
- [ ] Does `usage` use the word in the sense the card teaches?
- [ ] Does exactly one `recognition_option` mean what `meaning` says — and is no other option *also*
      arguably correct?
- [ ] Does the cloze sentence have exactly one natural answer?
- [ ] Is `source_note` written by a human and free of model, batch or URL self-references?
      (`CLAUDE.md` guardrail 3.)
- [ ] For Mizo–English: is the gloss one a Mizo speaker would accept?

A reviewer who cannot answer the first two from the draft alone should reject it and let §3.4 or §3.5
be tightened. Review throughput is the real budget; a rule that produces drafts failing this checklist
is a worse rule than one that produces fewer drafts.

### 3.9 Mizo–English

`language='mizo-english'` with `mizo_gloss` and optional `mizo_options` is already in the schema and
the API (`curated_practice.py:60-63`). **No MCQ in the bank supplies a Mizo gloss.** Mizo cards are
authored from scratch, or built by adding a gloss to an extracted English card.

This is the one part of the vocabulary product nobody else can copy, and it is pure content work.

**Open decision:** `validate_document` requires a deck-level `subject_id`. `CLAUDE.md` guardrail 1
keeps Mizo language content in `subject_id='mizo'`, but a Mizo–English vocabulary deck is English
vocabulary carrying a Mizo gloss. Which subject such a deck is tagged with is an owner policy call,
not something to infer. **Do not create a Mizo–English deck until this is answered.**

---

## 4. Delivery order

Each step is independently useful and the first two produce no code.

| # | Step | Output | Gate |
| --- | --- | --- | --- |
| **0** | **Author one deck by hand — 50 English words, no tooling** | 1 published deck; `vocab_decks` non-zero for the first time | The nine-field flow is exercised end-to-end once. Measured minutes-per-card becomes the budget for everything below. |
| 1 | Decide: guest trial (§2.3), deck intake (§2.4), Mizo subject tag (§3.9) | Recorded decisions | Owner answers. No build proceeds on a guess. |
| 2 | Tagging triage of the 940 untagged | Subtopic coverage | Existing tagging workflow, not new code. Largest unlock. |
| 3 | Lexeme identity (§2.1) | Additive migration | Must land before a second deck publishes. |
| 4 | Extraction to drafts (§3) | Draft `materials`, reviewer queue | Re-extracting the same question twice creates no duplicate draft. No write outside `materials`. |
| 5 | Guest trial, if approved at (1) | Bounded unauthenticated practice | No server schedule, no attempt row, no import path. |

**Step 0 is not a formality.** Every later step is sized by a number nobody has: how long a reviewed
card takes. If 50 cards take an afternoon, extraction tooling is worth building. If they take a week,
the bottleneck is the console, and §3 is solving the wrong problem.

## 5. Acceptance

- Extraction writes to `materials` only. A run against the full 3,781 leaves every bank table
  byte-identical — verified by table hashes before and after, as the 0048 release did.
- No extracted card is published without a recorded human review action.
- Re-running extraction over an already-extracted question produces no second draft and does not
  overwrite an editor's correction.
- A card whose source question is later corrected or withdrawn is findable from §3.7's record; learner
  schedules invalidate through the existing `content_hash` path, preserving attempt history.
- A word in two decks produces one ladder (§2.1) and one entry in `known_total`.
- Published cards continue to report `verified:false`, `answer_source:'editorial'`, `xp:0`,
  `points:0`. No extracted content becomes an official key, a verified answer, or a mastery claim.
- Guest trial answers create no `review_items`, no `attempts`, and no account-bound state.

## 6. Known limits of this document

- Counts are from 2 December 2026 and will drift. Re-measure.
- Per-subtopic yields are **upper bounds from stem shape**, not reviewed extraction results. The real
  yield is unknown until step 0 and a sample run at step 4.
- No claim is made that spaced recognition of an extracted gloss constitutes word mastery. The
  evidence limits in `VOCABULARY-AUTOMATIC-MASTERY-PLAN.md` §"Evidence model" apply unchanged.
- `v_vocabulary_eligible`'s appearance-consistency predicates currently reject nothing beyond
  `v_scorable` (§1.2). That is a measurement of today's data, not proof the predicates are redundant.
- Guest access (§2.3) is sketched, not designed. It needs its own privacy and rate-limit treatment
  before implementation.
