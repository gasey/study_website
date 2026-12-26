import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { isLaterExamCollection, listCollections, type Collection } from "../lib/api";
import { reviewRequest } from "../lib/review";
import {
  EVENT_KINDS,
  formatEventSchedule,
  indiaToday,
  type CalendarEvent,
  type DatePrecision,
  type EventKind,
} from "../lib/calendar";

const INPUT =
  "min-h-10 w-full rounded-lg border border-hairline bg-paper px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none";

const MONTHS = [
  ["01", "Jan"],
  ["02", "Feb"],
  ["03", "Mar"],
  ["04", "Apr"],
  ["05", "May"],
  ["06", "Jun"],
  ["07", "Jul"],
  ["08", "Aug"],
  ["09", "Sep"],
  ["10", "Oct"],
  ["11", "Nov"],
  ["12", "Dec"],
] as const;

const YEARS = ["2026", "2027", "2028", "2029"] as const;

const QUARTERS = [
  ["01", "Q1 (Jan–Mar)"],
  ["04", "Q2 (Apr–Jun)"],
  ["07", "Q3 (Jul–Sep)"],
  ["10", "Q4 (Oct–Dec)"],
] as const;

interface Draft {
  title: string;
  kind: EventKind;
  collection_id: string;
  date_precision: DatePrecision;
  tentative: boolean;
  starts_on: string;
  ends_on: string;
  date_label: string;
  vacancies: string;
  pinned: boolean;
  summary: string;
  source_url: string;
  source_reference: string;
  verification_note: string;
  verified_on: string;
  state: "draft" | "published" | "archived";
}

function defaultMonthStart(): { year: string; month: string; iso: string; label: string } {
  const today = indiaToday();
  const [yStr, mStr] = today.split("-");
  let y = Number(yStr);
  let m = Number(mStr) + 1;
  if (m > 12) {
    m = 1;
    y += 1;
  }
  const mm = String(m).padStart(2, "0");
  const mLabel = MONTHS.find(([code]) => code === mm)?.[1] || "Jan";
  return { year: String(y), month: mm, iso: `${y}-${mm}-01`, label: `${mLabel} ${y}` };
}

function blank(): Draft {
  const next = defaultMonthStart();
  return {
    title: "",
    kind: "exam",
    collection_id: "",
    date_precision: "month",
    tentative: true,
    starts_on: next.iso,
    ends_on: "",
    date_label: next.label,
    vacancies: "",
    pinned: false,
    summary: "",
    source_url: "https://mpsc.mizoram.gov.in",
    source_reference: "MPSC Mizoram Exam Schedule",
    verification_note: "Entered via Exam Dates CMS",
    verified_on: indiaToday(),
    state: "published",
  };
}

export default function CalendarAdmin() {
  const [items, setItems] = useState<CalendarEvent[]>([]);
  const [exams, setExams] = useState<Collection[]>([]);
  const [draft, setDraft] = useState<Draft>(blank);
  const [id, setId] = useState("");
  const [version, setVersion] = useState(0);
  const [stateFilter, setStateFilter] = useState<"all" | "published" | "draft" | "archived">("all");
  const [searchQ, setSearchQ] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [history, setHistory] = useState<
    { version: number; reason: string; created_at: string }[]
  >([]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    const qs = new URLSearchParams();
    if (stateFilter !== "all") qs.set("state", stateFilter);
    if (searchQ.trim()) qs.set("q", searchQ.trim());
    reviewRequest<{ items: CalendarEvent[] }>(`/admin/calendar?${qs.toString()}`)
      .then((r) => {
        if (live) setItems(r.items);
      })
      .catch((e) => {
        if (live) setError((e as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [stateFilter, searchQ, reload]);

  useEffect(() => {
    listCollections()
      .then((rows) =>
        setExams(
          rows
            .filter((c) => c.kind === "exam" && !isLaterExamCollection(c))
            .sort((a, b) => a.title.localeCompare(b.title)),
        ),
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    let live = true;
    setHistory([]);
    if (id) {
      reviewRequest<{ items: typeof history }>("/admin/calendar/" + id + "/history")
        .then((r) => {
          if (live) setHistory(r.items);
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [id, version]);

  function edit(e: CalendarEvent) {
    setId(e.id);
    setVersion(e.version);
    setReason("");
    setNotice("");
    setError("");
    setConfirmDelete(false);
    setDraft({
      title: e.title,
      kind: e.kind,
      collection_id: e.collection_id || "",
      date_precision: e.date_precision || "exact",
      tentative: Boolean(e.tentative),
      starts_on: e.starts_on || "",
      ends_on: e.ends_on || "",
      date_label: e.date_label || "",
      vacancies: e.vacancies || "",
      pinned: Boolean(e.pinned),
      summary: e.summary || "",
      source_url: e.source_url || "https://mpsc.mizoram.gov.in",
      source_reference: e.source_reference || "MPSC Mizoram Exam Schedule",
      verification_note: e.verification_note || "Entered via Exam Dates CMS",
      verified_on: e.verified_on || indiaToday(),
      state: e.state,
    });
  }

  function startNew() {
    setId("");
    setVersion(0);
    setDraft(blank());
    setReason("");
    setNotice("");
    setError("");
    setConfirmDelete(false);
  }

  function field<K extends keyof Draft>(k: K, v: Draft[K]) {
    setDraft((d) => ({ ...d, [k]: v }));
  }

  function setPrecision(nextPrecision: DatePrecision) {
    setDraft((d) => {
      if (nextPrecision === "tba") {
        return { ...d, date_precision: "tba", starts_on: "", ends_on: "", date_label: "Date TBA", tentative: true };
      }
      const fallback = defaultMonthStart();
      const baseIso = d.starts_on || fallback.iso;
      const [y, m] = baseIso.split("-");
      if (nextPrecision === "month") {
        const mName = MONTHS.find(([c]) => c === m)?.[1] || "Feb";
        return {
          ...d,
          date_precision: "month",
          starts_on: `${y}-${m}-01`,
          ends_on: "",
          date_label: `${mName} ${y}`,
          tentative: true,
        };
      }
      if (nextPrecision === "quarter") {
        const qIdx = Math.floor((Number(m) - 1) / 3);
        const qMonth = QUARTERS[qIdx]?.[0] || "01";
        return {
          ...d,
          date_precision: "quarter",
          starts_on: `${y}-${qMonth}-01`,
          ends_on: "",
          date_label: `Q${qIdx + 1} ${y}`,
          tentative: true,
        };
      }
      return {
        ...d,
        date_precision: "exact",
        starts_on: baseIso,
        date_label: "",
      };
    });
  }

  function updateMonthYear(year: string, month: string) {
    const mName = MONTHS.find(([c]) => c === month)?.[1] || "Jan";
    setDraft((d) => ({
      ...d,
      starts_on: `${year}-${month}-01`,
      ends_on: "",
      date_label: `${mName} ${year}`,
    }));
  }

  function updateQuarterYear(year: string, qStartMonth: string) {
    const qIdx = QUARTERS.findIndex(([c]) => c === qStartMonth);
    setDraft((d) => ({
      ...d,
      starts_on: `${year}-${qStartMonth}-01`,
      ends_on: "",
      date_label: `Q${(qIdx >= 0 ? qIdx : 0) + 1} ${year}`,
    }));
  }

  async function saveWithState(targetState: "draft" | "published" | "archived") {
    if (draft.title.trim().length < 3) {
      setError("Please enter a title (at least 3 characters).");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const key = id || "cal_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
      const r = await reviewRequest<CalendarEvent>("/admin/calendar/" + key, {
        expected_version: version,
        reason: reason.trim() || (targetState === "published" ? "Published via Exam Dates CMS" : `Saved as ${targetState}`),
        event: {
          title: draft.title.trim(),
          kind: draft.kind,
          collection_id: draft.collection_id || null,
          date_precision: draft.date_precision,
          tentative: draft.tentative,
          starts_on: draft.date_precision === "tba" ? null : draft.starts_on || null,
          ends_on: draft.date_precision === "exact" ? draft.ends_on || null : null,
          date_label: draft.date_label.trim(),
          vacancies: draft.vacancies.trim(),
          pinned: draft.pinned,
          summary: draft.summary.trim(),
          source_url: draft.source_url.trim() || "https://mpsc.mizoram.gov.in",
          source_reference: draft.source_reference.trim() || "MPSC Mizoram Exam Schedule",
          verification_note: draft.verification_note.trim() || "Entered via Exam Dates CMS",
          verified_on: draft.verified_on || indiaToday(),
          state: targetState,
        },
      });
      edit(r);
      setNotice(
        targetState === "published"
          ? `Published live on Home & Calendar (v${r.version}).`
          : `Saved as ${targetState} (v${r.version}).`,
      );
      setReload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function quickTogglePin(e: CalendarEvent) {
    setBusy(true);
    setError("");
    try {
      const r = await reviewRequest<CalendarEvent>("/admin/calendar/" + e.id, {
        expected_version: e.version,
        reason: e.pinned ? "Unpinned from Home" : "Pinned to Home",
        event: {
          title: e.title,
          kind: e.kind,
          collection_id: e.collection_id || null,
          date_precision: e.date_precision || "exact",
          tentative: Boolean(e.tentative),
          starts_on: e.starts_on || null,
          ends_on: e.ends_on || null,
          date_label: e.date_label || "",
          vacancies: e.vacancies || "",
          pinned: !e.pinned,
          summary: e.summary || "",
          source_url: e.source_url || "https://mpsc.mizoram.gov.in",
          source_reference: e.source_reference || "MPSC Official Notice",
          verification_note: e.verification_note || "Updated pin state",
          verified_on: e.verified_on || indiaToday(),
          state: e.state,
        },
      });
      if (id === e.id) edit(r);
      setReload((n) => n + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteCurrent() {
    if (!id) return;
    setBusy(true);
    setError("");
    try {
      await reviewRequest("/admin/calendar/" + id + "/delete", {});
      startNew();
      setNotice("Deleted entry.");
      setReload((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  const [curYear, curMonth] = useMemo(() => {
    const parts = (draft.starts_on || defaultMonthStart().iso).split("-");
    return [parts[0] || "2027", parts[1] || "02"];
  }, [draft.starts_on]);

  const previewDate = formatEventSchedule(draft);
  const linkedExamTitle = exams.find((x) => x.id === draft.collection_id)?.title || null;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
        <div>
          <h2 className="font-display text-2xl font-bold text-ink">
            Upcoming MPSC Exams &amp; Dates CMS
          </h2>
          <p className="mt-0.5 text-sm text-secondary">
            Publish tentative schedules (like <strong>JAO · Feb 2027</strong>), confirmed exam dates, application deadlines, and admit cards directly to Home &amp; Calendar.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/home" className="rounded-full border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink hover:border-ink">
            View on Home ↗
          </Link>
          <Link to="/calendar" className="rounded-full border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink hover:border-ink">
            Public Calendar ↗
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={startNew}
            className="rounded-full bg-ink px-4 py-2 text-xs font-bold text-paper hover:opacity-90 disabled:opacity-40"
          >
            + Add Exam Date
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          {notice}
        </div>
      )}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        {/* Left: Filterable Schedule List */}
        <aside className="space-y-3 rounded-2xl border border-hairline bg-card p-3.5">
          <input
            type="search"
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search JAO, UDC, MCS, Feb 2027…"
            className={INPUT}
          />
          <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by publish state">
            {(["all", "published", "draft", "archived"] as const).map((st) => (
              <button
                key={st}
                type="button"
                aria-pressed={stateFilter === st}
                onClick={() => setStateFilter(st)}
                className={`rounded-full px-3 py-1 text-xs font-semibold capitalize transition ${
                  stateFilter === st
                    ? "bg-ink text-paper"
                    : "border border-hairline bg-paper text-secondary hover:text-ink"
                }`}
              >
                {st === "published" ? "Live" : st}
              </button>
            ))}
          </div>

          <div className="max-h-[640px] space-y-2 overflow-y-auto pr-0.5">
            {loading && <p className="py-4 text-center text-xs text-muted">Loading schedule…</p>}
            {!loading && items.length === 0 && (
              <p className="py-6 text-center text-xs text-muted">No matching exam dates yet.</p>
            )}
            {items.map((e) => {
              const selected = id === e.id;
              return (
                <div
                  key={e.id}
                  className={`rounded-xl border p-3 transition ${
                    selected ? "border-ink bg-paper shadow-sm" : "border-hairline bg-card hover:border-ink/50"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => edit(e)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                        <span className="rounded bg-paper px-1.5 py-0.5 font-mono text-ink border border-hairline">
                          {formatEventSchedule(e)}
                        </span>
                        {e.tentative && (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            Tentative
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            e.state === "published"
                              ? "bg-emerald-100 text-emerald-900"
                              : e.state === "draft"
                                ? "bg-slate-200 text-slate-800"
                                : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          {e.state === "published" ? "Live" : e.state}
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-bold leading-snug text-ink">
                        {e.title}
                      </div>
                      <div className="mt-0.5 text-[11.5px] text-secondary">
                        {EVENT_KINDS[e.kind]}
                        {e.exam_title ? ` · ${e.exam_title}` : ""}
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void quickTogglePin(e)}
                      title={e.pinned ? "Unpin from Home" : "Pin to top of Home"}
                      aria-label={e.pinned ? "Unpin from Home" : "Pin to top of Home"}
                      className={`rounded-lg px-2 py-1 text-xs font-bold transition ${
                        e.pinned
                          ? "bg-amber-100 text-amber-900"
                          : "text-muted hover:bg-paper hover:text-ink"
                      }`}
                    >
                      {e.pinned ? "★" : "☆"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right: Guided Editor + Live Preview */}
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            void saveWithState("published");
          }}
          className="space-y-5 rounded-2xl border border-hairline bg-card p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-lg font-bold text-ink">
              {id ? `Edit entry · v${version}` : "New upcoming exam / date"}
            </h3>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-hairline bg-paper px-3 py-1.5 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={draft.pinned}
                onChange={(e) => field("pinned", e.target.checked)}
              />
              <span>★ Pin to top of Home</span>
            </label>
          </div>

          {/* Live Home Card Preview */}
          <div className="rounded-xl border border-dashed border-hairline bg-paper/70 p-3.5">
            <div className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-muted">
              Live preview on Home
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-card px-4 py-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex flex-col items-center justify-center rounded-lg bg-paper px-2.5 py-1.5 text-center border border-hairline min-w-[78px]">
                  <span className="font-mono text-xs font-bold text-ink">{previewDate}</span>
                  <span className={`text-[10px] font-bold ${draft.tentative ? "text-amber-700" : "text-emerald-700"}`}>
                    {draft.tentative ? "Tentative" : "Confirmed"}
                  </span>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-bold text-ink">
                      {draft.title || "Junior Accounts Officer (JAO)"}
                    </span>
                    {draft.vacancies && (
                      <span className="rounded-full bg-paper px-2 py-0.5 text-[11px] font-semibold text-secondary border border-hairline">
                        {draft.vacancies}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-secondary">
                    {EVENT_KINDS[draft.kind]}
                    {linkedExamTitle ? ` · Links to ${linkedExamTitle}` : ""}
                  </div>
                </div>
              </div>
              {draft.collection_id && (
                <span className="text-xs font-bold text-link">Practise →</span>
              )}
            </div>
          </div>

          {/* Core Fields */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1 text-xs font-semibold text-secondary">
              Link to MPSC exam module (optional)
              <select
                className={INPUT}
                value={draft.collection_id}
                onChange={(e) => {
                  const cid = e.target.value;
                  const found = exams.find((x) => x.id === cid);
                  setDraft((d) => ({
                    ...d,
                    collection_id: cid,
                    title: !d.title.trim() && found ? found.title : d.title,
                  }));
                }}
              >
                <option value="">— No linked exam module —</option>
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title}
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-xs font-semibold text-secondary">
              Event type
              <select
                className={INPUT}
                value={draft.kind}
                onChange={(e) => field("kind", e.target.value as EventKind)}
              >
                {Object.entries(EVENT_KINDS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <label className="grid gap-1 text-xs font-semibold text-secondary">
              Display title
              <input
                required
                minLength={3}
                maxLength={180}
                placeholder="e.g. Junior Accounts Officer (JAO) · Tentative Exam"
                className={INPUT}
                value={draft.title}
                onChange={(e) => field("title", e.target.value)}
              />
            </label>

            <label className="grid gap-1 text-xs font-semibold text-secondary">
              Posts / Dept. tag (optional)
              <input
                maxLength={80}
                placeholder="e.g. 6 posts · Transport"
                className={INPUT}
                value={draft.vacancies}
                onChange={(e) => field("vacancies", e.target.value)}
              />
            </label>
          </div>

          {/* Smart Date Format Picker */}
          <div className="space-y-3 rounded-xl border border-hairline bg-paper/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-secondary">
                Date format
              </span>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={draft.tentative}
                  onChange={(e) => field("tentative", e.target.checked)}
                />
                <span>Mark as Tentative</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Choose date format">
              {(
                [
                  ["month", "Tentative Month (e.g. Feb 2027)"],
                  ["exact", "Exact Date"],
                  ["quarter", "Quarter (e.g. Q1 2027)"],
                  ["tba", "TBA"],
                ] as const
              ).map(([p, label]) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={draft.date_precision === p}
                  onClick={() => setPrecision(p)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                    draft.date_precision === p
                      ? "bg-ink text-paper"
                      : "border border-hairline bg-card text-ink hover:border-ink/60"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {draft.date_precision === "month" && (
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Month
                  <select
                    className={INPUT}
                    value={curMonth}
                    onChange={(e) => updateMonthYear(curYear, e.target.value)}
                  >
                    {MONTHS.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Year
                  <select
                    className={INPUT}
                    value={curYear}
                    onChange={(e) => updateMonthYear(e.target.value, curMonth)}
                  >
                    {YEARS.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Custom label (optional)
                  <input
                    maxLength={80}
                    placeholder="e.g. Feb 2027 or Mid-Feb 2027"
                    className={INPUT}
                    value={draft.date_label}
                    onChange={(e) => field("date_label", e.target.value)}
                  />
                </label>
              </div>
            )}

            {draft.date_precision === "quarter" && (
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Quarter
                  <select
                    className={INPUT}
                    value={
                      QUARTERS.find(([c]) => c === curMonth)?.[0] ||
                      QUARTERS[Math.floor((Number(curMonth) - 1) / 3)]?.[0] ||
                      "01"
                    }
                    onChange={(e) => updateQuarterYear(curYear, e.target.value)}
                  >
                    {QUARTERS.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Year
                  <select
                    className={INPUT}
                    value={curYear}
                    onChange={(e) => updateQuarterYear(e.target.value, curMonth)}
                  >
                    {YEARS.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Custom label (optional)
                  <input
                    maxLength={80}
                    className={INPUT}
                    value={draft.date_label}
                    onChange={(e) => field("date_label", e.target.value)}
                  />
                </label>
              </div>
            )}

            {draft.date_precision === "exact" && (
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Start date
                  <input
                    type="date"
                    required
                    className={INPUT}
                    value={draft.starts_on}
                    onChange={(e) => field("starts_on", e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  End date (optional)
                  <input
                    type="date"
                    className={INPUT}
                    value={draft.ends_on}
                    onChange={(e) => field("ends_on", e.target.value)}
                  />
                </label>
                <label className="grid gap-1 text-xs font-semibold text-secondary">
                  Custom label (optional)
                  <input
                    maxLength={80}
                    placeholder="Auto from date"
                    className={INPUT}
                    value={draft.date_label}
                    onChange={(e) => field("date_label", e.target.value)}
                  />
                </label>
              </div>
            )}
          </div>

          <label className="grid gap-1 text-xs font-semibold text-secondary">
            Short note for students (optional)
            <textarea
              rows={2}
              maxLength={3000}
              placeholder="e.g. Group B Non-Gazetted under Transport Dept. Official dates will be confirmed on mpsc.mizoram.gov.in."
              className={INPUT}
              value={draft.summary}
              onChange={(e) => field("summary", e.target.value)}
            />
          </label>

          {/* Optional Source & Audit Details */}
          <details className="rounded-xl border border-hairline bg-paper/40 px-3.5 py-2.5">
            <summary className="cursor-pointer text-xs font-semibold text-secondary">
              Official MPSC source &amp; audit details (optional)
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-semibold text-secondary">
                Official MPSC URL
                <input
                  type="url"
                  className={INPUT}
                  value={draft.source_url}
                  onChange={(e) => field("source_url", e.target.value)}
                />
              </label>
              <label className="grid gap-1 text-xs font-semibold text-secondary">
                Notice / Schedule Reference
                <input
                  maxLength={300}
                  className={INPUT}
                  value={draft.source_reference}
                  onChange={(e) => field("source_reference", e.target.value)}
                />
              </label>
              <label className="grid gap-1 text-xs font-semibold text-secondary">
                Checked on
                <input
                  type="date"
                  className={INPUT}
                  value={draft.verified_on}
                  onChange={(e) => field("verified_on", e.target.value)}
                />
              </label>
              <label className="grid gap-1 text-xs font-semibold text-secondary">
                Edit note (history log)
                <input
                  maxLength={1000}
                  placeholder="Optional change summary"
                  className={INPUT}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            </div>
          </details>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-full bg-emerald-700 px-5 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:opacity-40"
              >
                {busy ? "Saving…" : "Save & Publish Live"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void saveWithState("draft")}
                className="min-h-10 rounded-full border border-hairline bg-paper px-4 text-xs font-semibold text-ink hover:border-ink disabled:opacity-40"
              >
                Save Draft
              </button>
              {id && draft.state !== "archived" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void saveWithState("archived")}
                  className="min-h-10 rounded-full border border-hairline bg-paper px-4 text-xs font-semibold text-secondary hover:border-ink hover:text-ink disabled:opacity-40"
                >
                  Archive
                </button>
              )}
            </div>

            {id && (
              <div>
                {confirmDelete ? (
                  <span className="inline-flex items-center gap-2 text-xs">
                    <span className="font-semibold text-rose-800">Delete permanently?</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void deleteCurrent()}
                      className="rounded-full bg-rose-700 px-3 py-1 font-bold text-white"
                    >
                      Yes, delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-full border border-hairline px-3 py-1 font-semibold text-ink"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDelete(true)}
                    className="text-xs font-semibold text-rose-700 hover:underline"
                  >
                    Delete
                  </button>
                )}
              </div>
            )}
          </div>

          {history.length > 0 && (
            <details className="rounded-xl border border-hairline bg-paper/40 px-3.5 py-2.5">
              <summary className="cursor-pointer text-xs font-semibold text-secondary">
                Revision history ({history.length})
              </summary>
              <ul className="mt-2 space-y-1 text-xs text-secondary">
                {history.slice(0, 10).map((h) => (
                  <li key={h.version}>
                    <strong>v{h.version}</strong> · {h.reason} ·{" "}
                    {new Date(h.created_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </form>
      </div>
    </section>
  );
}
