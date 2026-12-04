# Outdated answers — notes and plan (not built yet)

Recorded 4 Dec 2026. Nothing here is implemented; this is the working note for a later build.

## Known risk: office-holder questions in `general-studies/indian-polity`
Some Indian Polity questions ask who currently holds an office (President, Vice-President,
Chief Justice, Governors, Speaker, Chief Ministers, Election Commissioners, AG/CAG). The stored
answer is correct for the paper's year but may be wrong today. They must be marked, not
silently edited, and the printed/official key must stay as it was.

Rough keyword scan of live polity questions with a "who is / current / appointed / elected"
style stem (a first-pass estimate, not a reviewed list):

| Office | Matches |
|---|---:|
| President | 22 |
| Governor | 11 |
| Speaker | 8 |
| Vice-President | 4 |
| Chief Justice | 4 |
| Chief Minister | 4 |
| Election Commissioner | 3 |
| Attorney General / CAG | 2 |
| Prime Minister | 1 |

Other polity items that go stale without naming a person: laws that were replaced (IPC, CrPC and
the Evidence Act became BNS, BNSS and BSA in July 2024), amendments, and the number of states/UTs.

## Other tags to check (counts measured on Oracle unless noted)
- `general-studies/current-affairs` — 2,738
- `general-studies/indian-economy` — 1,522 (RBI Governor, repo rate, GDP, rankings, GST)
- `financial-rules-and-accounts/treasury-and-budget` — 1,186
- `general-knowledge/sports` — 191
- `civil-engineering/transportation` — 340 (revised IRC codes; few affected)
- Not counted yet: law subjects, geography/history, `mizo` (flag only, never retag), science, computer-science.

## Design
- New freshness record next to `current_affairs_relevance` (migration 0145 already holds the
  relevance field, which is a different thing): `status` (current / outdated / needs-check),
  `as_of` year, `update_note`, `source_url` (official sources only).
- Admin: an "Outdated" marker in Quick Review with year + note, filter by tag, and a queue of
  volatile tags. Codex may suggest candidates and draft notes; a person approves before it goes live.
- Learner side (web + mobile): "May be outdated · true as of YYYY" badge and a "What changed"
  popup after answering. The answer key is never changed or marked wrong for the paper's era.

## Guardrails
- Never overwrite an official key; show the update beside it.
- Mizo Protection: `mizo` questions are flagged only, never moved to `general-studies/mizoram`.
- Notes cite official sources and contain no AI wording.

## Open decision
First pass: the four general-studies/accounts tags only, or include law and geography? Suggested:
the four plus law (BNS/BNSS/BSA change is certain).
