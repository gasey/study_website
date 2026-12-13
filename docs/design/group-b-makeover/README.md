# Group B design preview

29 November 2026. Interactive local design prototype for the two Group B hubs and their admin coverage/classification workspace. Production application code, bank content and live configuration were not changed by this design task.

- [Open prototype](index.html)
- [Implementation specification](../../GROUP-B-MAKEOVER-IMPLEMENTATION.md)
- [Classification companion](../../GROUP-B-CLASSIFICATION-GUIDE.md)
- [Learner screenshot](learner-preview.png)
- [Admin screenshot](admin-preview.png)

Use `python3 -m http.server 8767 --bind 127.0.0.1 --directory docs` from the Finna repository, then open `http://127.0.0.1:8767/design/group-b-makeover/index.html`. The prototype also supports opening `index.html` directly; browser file-origin storage policies may prevent remembering preferences. It makes no API requests. Four explicit separate-exam links open the existing production modules in new tabs.

## Implemented in this prototype

- Gazetted and Non-Gazetted switch; Questions, Exams, Subjects, Papers and Progress views.
- Common / Specialist / All and a synchronized **Exclude technical / specialist questions** checkbox. Per-hub content preference is remembered locally under a prototype-only storage key.
- Intersecting subject, topic, exam, department, discipline, route and year filters over illustrative records. Unresolved records appear only in All.
- Exam detail, working separate-module links, common/specialist navigation and complete-paper explanation.
- Admin coverage matrix, separate role editor, local impact preview and learner-preview action.
- Light/night themes and responsive layout.

All questions are illustrative samples, not official transcriptions or production classifications. Coverage headline counts are labelled dated observations from the read-only API audit; workflow rows are labelled illustrative. Source review, publication and practice buttons never mutate production or record attempts.

## Browser verification

Verified through the in-app browser on 29 November 2026:

- Non-Gazetted Common: 4 illustrative records; All: 8; Specialist: 3. Unknown role stays outside Common/Specialist.
- ITI + exclusion on: one common English record remains, while its specialist and unresolved records disappear.
- English → Vocabulary persists when switching Common to All.
- Gazetted Specialist: honest empty state and disabled practice action; no borrowed Non-Gazetted samples.
- Admin role choice updates its local effect/preview; composition opens the learner preview.
- Directory → ITI detail works. The four linked module IDs resolve through the production collection API (ITI, Radiotherapy, Surveyor, UDC).
- Desktop learner and admin layouts inspected; night admin classification inspected. Narrow 320px learner and admin layouts inspected. Document client/scroll widths matched at 1265/1265 desktop and 305/305 mobile. Admin table intentionally scrolls inside its own container.
- Final preview browser console reported no errors. JavaScript syntax and `git diff --check` pass.

The first temporary preview server exited and was restarted; final checks used the restarted server. An initial screenshot captured the frame before the theme repaint; the subsequent dark-theme screenshot and DOM state confirmed the applied theme. The saved final learner/admin screenshots are light-theme desktop views.

Not implemented or certified here: production database/API changes, full source classification, real review/publication, scoring, URL history synchronization, account preference synchronization, multi-select controls, subtopic/answer-status filters, all responsive breakpoints or assistive-technology testing. These are explicit implementation-guide work, not implied by the prototype checks.

Visual reference: the existing Finna Web prototype's Figtree and semantic light/night palette. The admin layout demonstrates the proposed work inside Modules & schemes; production should use the current admin shell and shared tokens.
