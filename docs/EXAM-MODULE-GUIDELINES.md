# Exam module guidelines — shared syllabi, shared papers, multi-post exams

Written 6 Dec 2026 from the live schema (`collections`, `collection_papers`,
`collection_sections`) and the existing design in `SHARED-MODULE-REVIEW-DESIGN.md`.
That design already holds the core principle: **a module name is never evidence that two
sources are equivalent.** This file turns it into rules for creating modules.

## What already exists (verified on Oracle)

- 73 `exam` modules, 6 `practice`, 1 `tool`. Most exam modules are one per recruitment
  drive or post, with the year in the title (for example "Assistant LESO April-2026").
- `collection_papers` links a paper to a module. 231 papers already sit in two or more
  modules, so cross-module sharing is the normal path, not an exception.
- Each paper-in-module row carries its own `as_mock`, `allow_browse`, `allow_practice`,
  `section_path`, `duration_minutes`, `marks_correct`, `marks_wrong`, `instructions` and
  `rule_source`. Rules are per paper in a module, not per exam family.
- `collection_sections` splits a module into parts (for example General vs Technical)
  with `query`, `pins` and `excludes`.
- `as_mock` is currently set on only one paper (LDC). It means "usable as a mock for this
  module", so set it only for a paper that was really set for that exam.
- Collection ids are truncated titles. `aao-t-w-aaao-field-facilitator-2` is the title
  "AAO (T&W), AAAO & Field Facilitator, 2025" cut short; the `-2` is not a version.

## Guardrails

1. **Link, never copy.** To show a paper or question in another module, add a
   `collection_papers` row. Do not duplicate questions or papers. Presentation grouping is
   not a canonical merge (see `CLAUDE.md`).
2. **Rules are evidence, not inheritance.** Marks, negative marking and duration come from
   that paper's own notice, recorded in `rule_source`. Do not copy them from a sibling exam
   because the syllabus looks similar.
3. **Similar syllabus is not the same exam.** Put a sibling paper into a module only as a
   deliberate choice, with `allow_browse`/`allow_practice` on and `as_mock` off unless the
   paper was actually set for that exam. Label shared papers so learners can see where
   they come from.
4. **One exam with several posts is one module.** List every post name and abbreviation in
   the title and search terms so a search for any of them lands there. Do not clone the
   module per post.
5. **Check before creating.** Search existing `collections` by post name, abbreviation and
   syllabus family first. If a close match exists, extend it or link papers instead.
6. **Review follows the source, not the module.** An unchanged source checked through one
   module is not re-inspected through another, but a different appearance can still differ
   in option order, wording, keys and diagrams. Never treat a module match as proof.
7. **Existing guardrails still apply.** Mizo Protection, Syllabus-Scope (no specialist tags
   on general exams) and Zero AI references all apply to every module.

## Applying this to AAO, JAO and related accounts posts

Current modules: `aao-t-w-aaao-field-facilitator-2` (4 papers), `junior-accounts-officer`
(4), `assistant-divisional-accountant` (3), `cooperative-audit-officer` (9). Each has its
own papers and rules today, and none is marked `as_mock`.

- Keep them as separate modules, because they are separate recruitments with their own
  rules (guardrails 2 and 3).
- If you want accounts papers to appear across them, add them as shared, browse/practice
  only, in a clearly named section. That is a content decision for you; nothing has been
  changed.
- Compare real papers before sharing. Same syllabus on paper does not mean same
  questions, marks or pattern.

## Open decision

Per-recruitment modules (today's convention, 73 of them) or one evergreen module per post
with every year inside it. Both work with the schema. Evergreen means fewer modules and
one place for each post, but loses per-drive rules and titles unless those move into
`section_path` and `rule_source`. Not decided; do not rename existing modules until it is.
