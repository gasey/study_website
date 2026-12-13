# Group B classification and tagging companion

29 November 2026 · Companion to [QUESTION-TAGGING-RULES.md](QUESTION-TAGGING-RULES.md), which remains the authority for taxonomy, review and publication. Read the [makeover implementation guide](GROUP-B-MAKEOVER-IMPLEMENTATION.md) for the proposed data model and UI. Preparation-role fields below are proposed configuration, not currently supported taxonomy-payload fields. This guide does not publish or approve a batch.

## 1. Classify seven different things separately

| Dimension | Example | Evidence / authority |
| --- | --- | --- |
| Recruitment classification | Group B Non-Gazetted for a specific post/sitting | Applicable official notice/rule and amendments; conflicting sources retained |
| Recruitment identity | Post, department, direct/departmental route, year, branch | Notice, exam schedule and original cover; stable IDs + aliases |
| Printed source | Paper II, General Studies, booklet A, Q18, PDF page 3 | Exact original PDF and appearance ID |
| Learning path | Science → supported topic; English → Grammar | What the full question actually tests; fresh active taxonomy |
| Preparation role | Common / Technical-specialist / Unresolved | Task, required knowledge and source section/syllabus context |
| Learning context | Language, region, historical reference period | Existing context policy and evidence fields |
| Answer/source readiness | Official key, verified answer, unresolved defect or hold | Existing independent answer/source workflows |

An engineering department does not make an English question technical. A non-technical recruitment does not make all its questions common. Gazetted and Non-Gazetted are recruitment classifications; technical and non-technical describe a different dimension.

## 2. Recruitment and source identification

1. Match the exact post, department, notification number, recruitment route and sitting. Keep date precision honest: a known year is not an exact date.
2. Read the applicable classification field, official recruitment rules and amendments. A website folder named NG, document heading, pay level or a similar post name is insufficient alone.
3. Store evidence URL, document hash, inspected page, effective period and any contradiction. A joint sitting may serve posts with different classifications: classify the post bindings individually.
4. Preserve printed titles verbatim as source metadata. Keep a separate concise reviewed display title and aliases for spelling/search. Do not rename a canonical source merely to improve a card.
5. Match incoming PDFs by existing provenance and hashes before import. A differently named copy can be the same original; a similar filename can be a different sitting.
6. An approved hub inclusion can be `recruitment` or `related_practice`. The latter does not claim that the source post belongs to the hub's recruitment group.

Known audit examples, to be rechecked against exact sources when edited: the Stenographer Grade II archive label says 2026 while its cover says May 2025; Inspector of Statistics has conflicting heading/classification text. Preserve the discrepancy and its resolution evidence. Do not classify LDC as Group B merely because its common subjects overlap.

## 3. Choose the primary learning path first

Read stem, instructions, options, passage, underlining, diagram and printed context. Identify the knowledge needed to answer. Choose one supported primary subject → topic → optional subtopic from a fresh active registry. Add a related path only for additional knowledge actually tested, not an incidental word or an alternative guess.

- Synonym in a medical passage: English, not Medicine.
- General physics concept in a GK section: supported Science path.
- Circuit design calculation: supported Electrical/Electronics path, even in a broadly named paper.
- Mizoram officeholder at the question's date: Current Affairs with historical context, not Mizo language.
- Mizo grammar: Mizo language path, not regional GK.
- Written constitutional analysis: supported Polity path and written format; “essay” alone does not make it English composition.

`gk-gs` is a discovery alias, never a stored classification. Do not invent topic IDs to fill a gap. Keep the supported broader route and a taxonomy-gap reason when a narrower active node is unavailable. Difficulty labels are retired and must not be used to infer common/specialist suitability.

## 4. Decide common versus specialist

This is a reviewed preparation decision attached to the exact source appearance or an explicit reviewed source section. It is not a second learning-subject tag.

**Common** means the task is supported as general preparation by its reviewed content and source context: ordinary English, general knowledge/studies, general reasoning/numeracy, language preparation where applicable, or general science/computing explicitly supported by the source. It does not mean required for every Group B exam.

**Technical / specialist** means the task requires discipline-specific or post-specific preparation: engineering, clinical procedures, trade practice, advanced statistics/mathematics, specialised accounts/rules, departmental law or other specialist work. “Specialist” includes non-engineering professional content; do not equate it with STEM.

**Unresolved** means the task, source section, evidence or policy does not support a reliable decision. It is a visible review state, never a synonym for common or specialist. “Not technical” cannot be calculated as the complement of known technical papers.

### Decision sequence

1. Is the source/task legible and complete enough to identify the tested knowledge? If no, record the source defect and unresolved role; a separately clear taxonomy suggestion may still be prepared.
2. Does the primary path fit the task? Resolve a mismatch through the normal taxonomy workflow; source title cannot overrule an obviously conflicting task.
3. Does the task require specialist/post-specific knowledge under the inspected section/syllabus? If yes, propose specialist with the supported discipline and rationale.
4. Does reviewed evidence support common preparation? If yes, propose common. A technical exam's common English/GK section can supply common questions.
5. If two interpretations remain plausible, record unresolved, the alternatives and one precise owner question. Continue clear items; do not settle policy through model voting/confidence.

### Worked routing examples

These are decision examples, not newly reviewed production records. All taxonomy choices require legal active IDs at execution time.

| Task/source context | Primary path | Preparation role | Why |
| --- | --- | --- | --- |
| Antonym in an ITI common English paper | English → Vocabulary | Common | Language skill; technical recruiting post is source context |
| Water-image reasoning puzzle in a JE paper | Reasoning and Aptitude; supported topic or gap | Common only with reviewed general-reasoning context; otherwise unresolved | Do not route to Circuits because of the exam name |
| Ordinary arithmetic in a reviewed common numeracy section | Mathematics → supported arithmetic topic | Common | General numeracy explicitly supported |
| Advanced calculus/statistical estimation in an optional specialist paper | Mathematics/Statistics → supported topic | Specialist | Same broad subject can have different preparation roles |
| Basic scientific principle in a reviewed GK/GS section | Science → supported topic | Common | General science; printed heading remains GK/GS |
| Mammography equipment/clinical imaging parameter | Medicine or applicable supported specialist path | Specialist | Professional clinical/equipment knowledge |
| Circuit sizing or machine design | Electrical/Mechanical → supported topic | Specialist | Discipline-specific methods |
| Keyboard shortcut in a reviewed general-computer section | Computer Science → supported topic | Common | General computer literacy, source and task reviewed |
| Network design / advanced programming | Computer Science → supported topic | Specialist | Technical computing task; not all computing is common |
| Accounts rules for a departmental examination | Financial Rules and Accounts → supported topic | Specialist unless exact task/context supports otherwise | Departmental professional preparation |
| Historical officeholder asked in a common GK paper | Current Affairs + original reference period | Common | Old question retains its original time context |
| Missing diagram or ambiguous mixed section | Supported path if independently clear | Unresolved | Cannot infer suitability from filename or neighbouring questions |

## 5. Mixed papers and overrides

Use existing source-profile `section_appearances` for exact boundaries. A printed range such as Q1–20 is a convenience only after verifying restarted numbering, subquestions, optional answers and booklet mappings. Store the resolved appearance IDs and source signature.

Uniform paper defaults require inspecting that the full affected paper supports the role. Mixed papers must have explicit sections or appearance decisions; unassigned appearances remain unresolved. Technical recruitment papers I/II can be common and III/IV specialist, but this pattern is not a global rule.

Valid reviewed appearance overrides outrank reviewed section roles, which outrank uniform paper roles. Same-level conflicting rules block publication. A stale specific override becomes unresolved rather than inheriting a convenient broader rule. Record exactly which rules changed and why.

Paper display role is derived: all resolved common → Common; all resolved specialist → Specialist; both → Mixed; any unresolved → show unresolved count alongside the resolved summary. Never hide unresolved items under Mixed.

## 6. What the exclusion option must do

`content_scope=common` requires a current approved common decision and a compatible approved primary path. It excludes specialist and unresolved appearances. It may include common questions from technical recruitments. It does not remove the exam from the directory or alter its PDF.

`content_scope=specialist` requires a current approved specialist decision. Discipline is a further filter, not inferred from the department. `content_scope=all` includes all permitted items and clearly identifies unresolved roles. Existing publication/assessment restrictions apply in every mode.

Filter source constraints and roles on the same appearance before grouping canonical questions. Where the same canonical question has different valid source contexts, retain those contexts and explain the matching one. If the disagreement is an unresolved semantic conflict, do not use one convenient appearance to declare the question common without review.

## 7. Review packet and workflow

Follow the existing coordination/claim and coverage-audit rules before reviewing real targets. Do not duplicate another review packet or replay historical acceptance. Use the existing maximum 100 pending candidates per packet and bounded 20-item admin taxonomy previews where those workflows apply.

A preparation-role candidate record should contain:

```json
{
  "candidate_id": "local-proposal-id",
  "collection_id": "group-b-non-gazetted",
  "collection_version": 3,
  "paper_id": "exact existing paper ID",
  "appearance_ids": ["exact existing appearance ID"],
  "canonical_ids": ["exact existing canonical ID"],
  "source_signature": "current source fingerprint",
  "taxonomy_signature": "current approved path fingerprint",
  "current_primary": {"subject_id": "english", "topic_id": null},
  "proposed_role": "common",
  "discipline_ids": [],
  "evidence": {"url": "inspected original URL", "page": 1, "sha256": "actual PDF hash"},
  "rationale": "Specific explanation of the tested task and source context",
  "decision": "pending",
  "source_issues": [],
  "answer_issues": [],
  "taxonomy_issues": []
}
```

Placeholders above are a schema illustration and must never be submitted as evidence. Keep recruitment evidence in its catalog record; answer provenance and current-affairs context retain their existing stores. Preparation roles need the new reviewed configuration workflow; do not submit these extra fields to a taxonomy endpoint that does not support them.

At review time recheck source, tags, composition and section signatures. Attribute owner decisions as owner and AI suggestions as AI suggestions. Existing protected assignments and MFA/permission rules remain. At publication read back exact IDs and effective roles in Common, Specialist and All. Verify one original paper and one separate exam link for each pilot family.

## 8. Completion checklist for reviewers

- Exact source, post/sitting and appearance are identified; uncertainty is recorded.
- Primary/related paths are semantically justified and valid in the active registry.
- Role and discipline are justified independently of department, filename and difficulty.
- Mixed boundaries, overrides, duplicates/booklets and time context are resolved or explicitly pending.
- Source, answer and taxonomy defects have separate outcomes; no accidental hold release.
- The actual published role and taxonomy are read back; pending or saved is not published.
- Exclusion removes specialist/unresolved content while retaining reviewed common content from technical exams.
- Report unique reviewed/changed/unresolved targets and the inventory boundary. Do not claim full syllabus, archive or answer coverage from classification completion.

This companion adds operational detail for Group B preparation. It does not supersede the main taxonomy policy, create new active taxonomy IDs, or authorise a bank-wide automated retagging run.

## 30 November 2026 source-checked tagging follow-up

Read `../reports/group-b-refinement-20261130/README.md` before continuing this cleanup. The owner requested actual tagging corrections and simple navigation for both modules. Exact478 reviewed primary-booklet targets:469 published corrections,8 supported keeps,1 held CAO GS III Q51 comparison criterion. This is a targeted common-paper anomaly pass, not full semantic/answer/alternate-booklet certification. Current applied receipt and live bank hash are in that report; never replay its frozen operator.

Observed failure: CAO GS subjects followed Commerce/Accounts and Radiotherapy GK followed Nursing, although tasks tested Constitution, history, geography, science, regional knowledge or reasoning. Route by the complete tested task. Preserve actual specialist tasks; do not mechanically strip every departmental subject or force every regional context into Mizoram. Mizo literary interpretation, Hindi vocabulary and conceptual sociology retain their supported paths. The study-map headings are presentation only, with source-specific syllabus/recruitment and Common/Specialist/All controls kept separately.

Further source-checked arithmetic correction: `../reports/group-b-followup-20261130/README.md` records sixteen Assistant Grade March 2010 Section B tasks removed from Mizo and placed in Mathematics/Arithmetic. This separate run is complete and must not be replayed. Nineteen possible English errors recorded there remain screening leads requiring fresh claims and full source review.
