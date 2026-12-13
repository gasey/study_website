# Finna Current Affairs Update & Supersession Protocol

> **Audience:** Human editors and future AI models maintaining time-sensitive facts across Finna's 82,000+ MPSC / Indian competitive exam question bank.

## 1. Core Invariant: Never Mutate Historical Answers

Past-paper questions record **what was true when the exam was held**. For example, if a 2018 MPSC paper asked *"Who is the present Governor of Mizoram?"*, the official 2018 answer key remains permanently preserved for scoring and auditability.

Instead of editing `canonical_questions.answer_text`, Finna attaches **versioned, source-backed Current Affairs Entities** on top of dated questions:

1. **`current_affairs_entities`** — One canonical real-world fact/slot (e.g., *Governor of Mizoram — dated officeholders*, *India in the Global Hunger Index*). Holds `version` and `live_revision`.
2. **`current_affairs_revisions`** — Immutable, audit-logged revision history (`pending` → `published` → `superseded` / `rejected` / `retracted`), protected by the `current_affairs_revision_guard` DB trigger.
3. **`current_affairs_links`** — Binds a published revision to one or more `(canonical_id, appearance_id)` pairs with a SHA-256 `source_version` lock so edits to the underlying question force re-verification.

Learners see the update card **only after reveal / outside active mocks & weekly cups** (enforced server-side by `no_assessment` in `api/app/routers/current_affairs.py`).

---

## 2. Supported Fact Kinds & Review Cadence

| `comparison.kind` | Examples | Extra Required Fields (`comparison`) | Recommended `review_due` |
| --- | --- | --- | --- |
| `officeholder` | Governor of Mizoram, CJI, RBI Governor, CEC, Speaker, CAG, ISRO/UPSC Chair | None (non-overlapping `effective_on`/`effective_until`) | **+90 days** (or known retirement date) |
| `report-ranking` | GHI, HDI, GII, Press Freedom, World Happiness, Gender Gap, CPI | `subject`, `metric`, `basis`, `unit`, `population`, `source_series`, `methodology` | **Annual** (next report release month) |
| `trade-ranking` / `production-ranking` | Top tea/rice producer, largest trading partner | Same measured fields as above | **Annual** (post-Economic Survey / FY close) |
| `statistic` | Literacy rate, GDP share, repo rate, States & UTs count | Same measured fields as above | **+90–180 days** |
| `scheme` | PM-PRANAM, TALASH, Jal Jeevan Mission, Mizoram Bana Kaih | None (close `effective_until` if replaced/renamed) | **+180 days** |
| `award` / `record` / `event` / `general` | Bharat Ratna, Padma awards, Aditya-L1 milestones, COP summits | `period_label` recommended | **Annual** or event completion |

---

## 3. Exact Proposal Schema (`POST /api/current-affairs/proposals`)

Defined in `api/app/routers/current_affairs.py` (`Proposal`, `Fact`, `Comparison`, `SourceLink`). All models use `extra='forbid'`.

```json
{
  "request_key": "ca_update_rbi_gov_2026_12_13_v1",
  "entity_id": "ca_8cf8ab43e88d43b4b4bc62c28c2ec2be",
  "base_version": 1,
  "name": "Governor of the Reserve Bank of India — dated officeholders",
  "jurisdiction": "India",
  "predicate": "Incumbent Governor of the Reserve Bank of India by date",
  "comparison": {
    "kind": "officeholder"
  },
  "facts": [
    {
      "value": "Shaktikanta Das (25th Governor of RBI)",
      "period_label": "Dec 2018 – Dec 2024",
      "period_kind": "as-of-date",
      "effective_on": "2018-12-12",
      "effective_until": "2024-12-11",
      "source_url": "https://www.rbi.org.in/Scripts/AboutusDisplay.aspx",
      "source_title": "Reserve Bank of India — Past Governors",
      "source_date": "2024-12-11",
      "checked_on": "2026-12-13",
      "review_due": "2027-03-13"
    },
    {
      "value": "Sanjay Malhotra (26th Governor of RBI)",
      "period_label": "From Dec 2024",
      "period_kind": "as-of-date",
      "effective_on": "2024-12-11",
      "effective_until": null,
      "source_url": "https://www.rbi.org.in/Scripts/AboutusDisplay.aspx",
      "source_title": "Reserve Bank of India — Governor",
      "source_date": "2024-12-11",
      "checked_on": "2026-12-13",
      "review_due": "2027-03-13"
    }
  ],
  "links": [
    {
      "canonical_id": "q_example_id",
      "appearance_id": "app_example_id",
      "source_version": "<64-char hex sha256 from API>",
      "reference_date": "2021-06-01",
      "date_basis": "Asked in 2021 MPSC paper; dated to exam sitting year.",
      "context": "The 2021 question tested the incumbent RBI Governor at that time. See the dated officeholder timeline for the current incumbent.",
      "period_label": "2021 sitting",
      "comparison_status": "comparable",
      "comparison_note": "Same officeholder post; incumbent changed after the exam year.",
      "relation": "same-changing-fact"
    }
  ],
  "reason": "Updated incumbent Governor timeline from official RBI primary source and closed previous tenure end date."
}
```

### Validation Rules Enforced by the Backend
- **Primary HTTPS only:** Every `fact.source_url` must start with `https://` and come from a primary/official authority (`.gov.in`, `.nic.in`, `rbi.org.in`, `sci.gov.in`, `eci.gov.in`, `un.org`, `wipo.int`, `undp.org`, `worldbank.org`, etc.).
- **No overlapping intervals:** For `officeholder`, `scheme`, and `general` facts with `effective_on`, you **must** close the previous fact's exclusive `effective_until` before starting the next interval (`prev.effective_until <= next.effective_on`).
- **No future check dates:** `checked_on <= today`, `review_due >= checked_on`, and `source_date <= checked_on`.
- **No duplicate appearances:** Each `appearance_id` can appear only once per proposal.
- **Optimistic concurrency:** Updating an existing entity requires passing its current `entity_id` and `base_version`; publishing sets the old revision to `superseded` and increments `version`.

---

## 4. Standard Playbook for Future AI Models & Editors

When asked to *"update outdated current affairs questions"* or *"run a monthly Current Affairs refresh"*, follow these exact steps:

1. **Scan for stale entities & unlinked dated questions:**
   ```bash
   python3 scripts/audit-current-affairs.py --days 30 --json > /tmp/ca_audit.json
   ```
   This outputs:
   - `expiring_entities`: live entities whose `review_due` is overdue or within 30 days.
   - `unlinked_candidates`: dated questions (`present`, `current`, `incumbent`, `latest`, etc.) not yet linked to any published entity, grouped by topic bucket with `canonical_id` and `appearance_id`.
2. **Verify against primary HTTPS sources:**
   - Never rely on memory alone for officeholders, rankings, or scheme changes.
   - Fetch/verify the official primary URL and exact effective date (`YYYY-MM-DD`). If an exact date is unknown, leave `effective_on: null` rather than fabricating a date.
3. **Draft the superseding `Proposal` JSON** (for an existing `entity_id`, copy prior historical `facts`, close the previous `effective_until`, append the new `Fact`, and carry forward + add any newly discovered `links`).
4. **Dry-run validate locally before touching production:**
   ```bash
   python3 scripts/audit-current-affairs.py --validate /tmp/proposal.json
   ```
5. **Submit & publish via the authenticated API** (never bypass `current_affairs_revision_guard` with raw SQL):
   - `POST /api/current-affairs/proposals` → returns `{ revision_id }`
   - `POST /api/current-affairs/revisions/{revision_id}/decision` with `{"expected_version": <base_version>, "action": "publish", "reason": "..."}`
6. **Verify live:** Query `POST /api/current-affairs/view` for one linked `canonical_id` (outside any active mock) and confirm the updated fact and `source_url` render cleanly in `PracticeAnswerPanel`.
