import "../styles/exam-experience.css";
import { choosePreferredExam } from "../lib/preferredExam";
import { addLocalTrackedExam, removeLocalTrackedExam } from "../lib/trackedExams";
import { MES_GUIDE } from "../lib/examGuideCatalog";
import {
  EXAM_CATEGORIES,
  FLAGSHIP_EXAM_IDS,
  examCatalogLayout,
  examCategory,
  examPresentation,
  type ExamCategoryId,
} from "../lib/examPresentation";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Pagination from "../components/Pagination";
import "../styles/flagship-modules.css";
import { MasonryCheckboxFilter } from "../components/flagship/MasonryCheckboxFilter";
import FlagshipExamPanels from "../components/FlagshipExamPanels";
import { HIDDEN_WRAPPER_EXAMS } from "../lib/examModule";
import { cadreLabel, examCadre, isLdeExam } from "../lib/examCadre";
import { pageNumber, scrollToResults } from "../lib/pagination";
import {
  getExamBookmarks,
  getExamProgress,
  isLaterExamCollection,
  isSubjectModule,
  listCollections,
  moduleHref,
  removeExamBookmark,
  saveExamBookmark,
  type Collection,
  type ExamProgressSummary,
} from "../lib/api";

type Filter = "featured" | "all" | "gazetted" | "non-gazetted" | "lde" | "subjects" | "saved";
type CatalogEntry =
  | { type: "collection"; collection: Collection }
  | { type: "guide"; id: "mes" };

const FLAGSHIP_SET = new Set<string>(FLAGSHIP_EXAM_IDS);
const PAGE_SIZE_CARDS = 12;
const PAGE_SIZE_LIST = 20;

const ALIASES: Record<string, string[]> = {
  ldc: ["ldc", "lower division clerk"],
  udc: ["udc", "upper division clerk"],
  prelims: ["prelims", "preliminary", "combined prelims"],
  mcs: ["mcs", "mizoram civil service", "combined prelims", "combined"],
  mes: ["mes", "mizoram engineering service", "engineering"],
  acf: ["acf", "assistant conservator of forest", "forest"],
  je: ["je", "junior engineer"],
  si: ["si", "sub inspector", "sub-inspector"],
  mpsc: ["mpsc", "mizoram public service commission"],
  gazetted: ["gazetted", "gazette", "group b"],
  gazette: ["gazetted", "gazette", "group b"],
  nongazetted: ["non gazetted", "non-gazetted", "ldc", "udc"],
  assistant: ["assistant", "assistant grade", "assistant audit"],
  math: ["math", "mathematics", "arithmetic"],
  arithmetic: ["math", "mathematics", "arithmetic"],
  gk: ["gk", "general knowledge", "general studies", "gs"],
  gs: ["gs", "general studies", "general knowledge", "gk"],
  aao: ["aao", "aaao", "assistant accounts", "field facilitator"],
  jao: ["jao", "junior accounts officer", "accounts"],
  ada: ["ada", "assistant divisional accountant", "accounts"],
  mhs: ["mhs", "mizoram health service", "gdmo", "dental", "doctor"],
  mfas: ["mfas", "mizoram finance", "accounts service"],
  mps: ["mps", "mizoram police service"],
  mss: ["mss", "mizoram secretariat service"],
  lde: ["lde", "limited departmental", "departmental", "promotion"],
  departmental: ["departmental", "lde", "promotion"],
  vety: ["veterinary", "vety", "mah"],
  cdpo: ["cdpo", "child development"],
  seo: ["seo", "sericulture extension officer"],
};

const PHRASES: Record<string, string[]> = {
  "non gazetted": ["non gazetted", "ldc", "udc"],
  "group b": ["group b", "gazetted"],
  "combined prelims": ["combined prelims", "preliminary"],
  "lower division clerk": ["lower division clerk", "ldc"],
  "upper division clerk": ["upper division clerk", "udc"],
  "junior engineer": ["junior engineer", "je"],
  "sub inspector": ["sub inspector", "sub-inspector", "si"],
};

const examShort = (id: string, fallback: string) =>
  ({
    "lecturer-obstetric-obstetrical-n": "Lecturer · Obstetric & Gynaecological Nursing",
    "jag-of-mizoram-legal-service-201": "Mizoram Legal Service · JAG / Senior Grade",
    "assistant-leso-april-2026": "Assistant LESO",
    "cdpo-under-social-welfare-deptt": "Child Development Project Officer (CDPO)",
    "fisheries-extension-officer-dec": "Fisheries Extension Officer",
    "sr-horticulture-demonstrator-und": "Senior Horticulture Demonstrator",
    "sericulture-extension-officer-se": "Sericulture Extension Officer",
    "programmer-under-phe-deptt-2018": "Programmer · PHE",
    "radiotherapy-under-h-fw-april-20": "Radiotherapy Technologist",
    "jr-grade-of-mah-and-vety-science": "Veterinary Officer",
    "surveyor-under-land-revenue-sett": "Surveyor",
    "aao-t-w-aaao-field-facilitator-2": "Assistant Accounts Officer (AAO)",
    "assistant-tourist-officer-ato-un": "Assistant Tourist Officer (ATO)",
    "medical-record-technician-un-mim": "Medical Record Technician",
    "assistant-controller-of-mines-ma": "Assistant Controller of Mines",
    "civil-judge-grade-iii-july-2017": "Civil Judge Grade III",
    "ae-civil-2016-contract-under-tra": "Assistant Engineer · Civil (Contract)",
    "assistant-professor-stage-i-geog": "Assistant Professor · Geography",
    "assistant-sub-inspector-2018-und": "Assistant Sub-Inspector",
    "inspector-of-statistics-under-pl": "Inspector of Statistics",
    "junior-scientific-officer-chemis": "Junior Scientific Officer · Chemistry & Fingerprint",
    "mpe-ss-2015": "MPE&SS",
    "sub-inspector-of-statistic-janua": "Sub-Inspector of Statistics",
    "assistant-divisional-accountant": "Assistant Divisional Accountant",
    "sub-inspector-under-excise-narco": "Sub-Inspector · Excise",
    "librarian-under-h-fw-dept": "Librarian",
    "tourist-officer-2012": "Tourist Officer",
    "assistant-librarian-2013-under-a": "Assistant Librarian",
    "district-organiser-contract-2016": "District Organiser (Contract)",
    "high-school-teacher-science-math": "High School Teacher · Science & Mathematics",
    "assistant-jailor-2014-lde-under": "Assistant Jailor · Departmental",
    udc: "UDC",
    ldc: "LDC",
    assistant: "Assistant",
    "combined-prelims": "Combined Prelims",
    "mcs-main": "MCS Mains",
    mes: "MES",
    "junior-engineer": "Junior Engineer (JE)",
    acf: "ACF",
    "group-b-gazetted": "Group B Gazetted",
    "group-b-non-gazetted": "Group B Non-Gazetted",
    "iti-instructor-2026": "ITI Instructor",
    "subject-english": "English",
    "subject-mathematics": "Mathematics & Arithmetic",
    "subject-reasoning": "Reasoning & Aptitude",
    "subject-gk-gs": "General Knowledge & Studies",
    "subject-mizo": "Mizo",
    "subject-current-affairs": "Current Affairs · Dated & Updated",
  })[id] || fallback;

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function matches(text: string, query: string) {
  const terms = norm(query).split(" ").filter(Boolean);
  if (!terms.length) return true;
  const target = norm(text);
  const groups: string[][] = [];
  for (let i = 0; i < terms.length; ) {
    const phrase = Object.keys(PHRASES)
      .sort((a, b) => b.length - a.length)
      .find((p) => terms.slice(i, i + p.split(" ").length).join(" ") === p);
    if (phrase) {
      groups.push(PHRASES[phrase]);
      i += phrase.split(" ").length;
    } else {
      groups.push(ALIASES[terms[i]] ?? [terms[i]]);
      i++;
    }
  }
  return groups.every((g) => g.some((alias) => target.includes(norm(alias))));
}

export default function Exams() {
  const [examCollections, setExamCollections] = useState<Collection[]>([]);
  const [subjectCollections, setSubjectCollections] = useState<Collection[]>([]);
  const [progress, setProgress] = useState<Record<string, ExamProgressSummary>>({});
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [busyBookmark, setBusyBookmark] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();

  const rawFilter = params.get("exam_filter");
  const filter: Filter =
    rawFilter === "all" ||
    rawFilter === "gazetted" ||
    rawFilter === "non-gazetted" ||
    rawFilter === "lde" ||
    rawFilter === "subjects" ||
    rawFilter === "saved" ||
    rawFilter === "featured"
      ? rawFilter
      : "all";
  const rawCategory = (params.get("exam_cat") || "all") as ExamCategoryId;
  const category: ExamCategoryId = EXAM_CATEGORIES.some((c) => c.id === rawCategory)
    ? rawCategory
    : "all";
  const query = params.get("q") || "";
  const hasQuery = query.trim().length > 0;
  const page = pageNumber(params.get("page")) - 1;
  const layout = examCatalogLayout(params.get("exam_layout"));
  const pageSize = layout === "list" ? PAGE_SIZE_LIST : PAGE_SIZE_CARDS;

  function filterURL(key: string, value: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  }
  const setFilter = (value: Filter) => {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === "all") next.delete("exam_filter");
        else next.set("exam_filter", value);
        if (value !== "all") next.delete("exam_cat");
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  };
  const setCategory = (value: ExamCategoryId) =>
    filterURL("exam_cat", value === "all" ? "" : value);
  const setQuery = (value: string) => filterURL("q", value);
  const goPage = (value: number) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value > 1) next.set("page", String(value));
      else next.delete("page");
      return next;
    });
    requestAnimationFrame(() => scrollToResults("exam-library-heading"));
  };

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setCatalogError(false);
    setError(null);
    listCollections()
      .then((all) => {
        if (!live) return;
        const flagshipOrder = [...FLAGSHIP_EXAM_IDS];
        const rank = (c: Collection) => {
          const i = flagshipOrder.indexOf(c.id as (typeof FLAGSHIP_EXAM_IDS)[number]);
          return i >= 0 ? i : 100;
        };
        const availableExams = all
          .filter((c) => c.kind === "exam" && !isLaterExamCollection(c) && !HIDDEN_WRAPPER_EXAMS.has(c.id))
          .sort((a, b) => {
            const ra = rank(a);
            const rb = rank(b);
            if (ra !== rb) return ra - rb;
            return b.questions - a.questions || a.title.localeCompare(b.title);
          });
        const availableSubjects = all
          .filter((c) => isSubjectModule(c))
          .sort((a, b) => b.questions - a.questions || a.title.localeCompare(b.title));
        setExamCollections(availableExams);
        setSubjectCollections(availableSubjects);
        setLoading(false);
      })
      .catch((e) => {
        if (live) {
          setError(e.message);
          setCatalogError(true);
          setLoading(false);
        }
      });
    Promise.all([getExamBookmarks(), getExamProgress()])
      .then(([saved, rows]) => {
        if (!live) return;
        setBookmarks(saved.collection_ids);
        setProgress(
          Object.fromEntries(rows.map((row) => [row.collection_id, row])),
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [retry]);

  const allCollections = useMemo(
    () => [...examCollections, ...subjectCollections],
    [examCollections, subjectCollections],
  );

  const directExams = useMemo(
    () => examCollections.filter((c) => !isLdeExam(c.id, c.title)),
    [examCollections],
  );
  const gazettedExams = useMemo(
    () => directExams.filter((c) => examCadre(c.id, c.title) === "gazetted"),
    [directExams],
  );
  const nonGazettedExams = useMemo(
    () => directExams.filter((c) => examCadre(c.id, c.title) === "non-gazetted"),
    [directExams],
  );
  const ldeExams = useMemo(
    () => examCollections.filter((c) => isLdeExam(c.id, c.title)),
    [examCollections],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: directExams.length };
    for (const c of directExams) {
      const cat = examCategory(c.id, c.title);
      counts[cat] = (counts[cat] || 0) + 1;
    }
    return counts;
  }, [directExams]);

  const mesVisible =
    (filter === "featured" || filter === "all" || filter === "gazetted" || hasQuery) &&
    filter !== "saved" &&
    filter !== "subjects" &&
    filter !== "non-gazetted" &&
    filter !== "lde" &&
    (category === "all" || category === "engineering-tech" || hasQuery) &&
    !examCollections.some((c) => c.id === "mes") &&
    matches(MES_GUIDE.title + " " + MES_GUIDE.search, query);

  const shown = useMemo<CatalogEntry[]>(() => {
    let pool: Collection[];
    const wantsLdeSearch = /\b(lde|departmental|promotion)\b/i.test(query);
    if (filter === "saved") {
      pool = allCollections.filter((c) => bookmarks.includes(c.id));
    } else if (filter === "subjects") {
      pool = subjectCollections;
    } else if (filter === "lde") {
      pool = ldeExams;
    } else if (filter === "gazetted") {
      pool = gazettedExams;
    } else if (filter === "non-gazetted") {
      pool = nonGazettedExams;
    } else if (filter === "featured" && !hasQuery) {
      pool = directExams.filter((c) => FLAGSHIP_SET.has(c.id));
    } else if (hasQuery) {
      // Searching searches direct exams + subjects; includes LDE only if explicitly searched.
      pool = wantsLdeSearch ? allCollections : [...directExams, ...subjectCollections];
    } else {
      pool =
        category === "all"
          ? directExams
          : directExams.filter((c) => examCategory(c.id, c.title) === category);
    }

    const entries: CatalogEntry[] = pool
      .filter((c) => {
        if (!hasQuery) return true;
        const cat = examCategory(c.id, c.title);
        const catLabel = EXAM_CATEGORIES.find((x) => x.id === cat)?.label || "";
        const cadre = cadreLabel(examCadre(c.id, c.title));
        return matches(`${c.title} ${c.id} ${c.kind} ${catLabel} ${cadre}`, query);
      })
      .map((collection) => ({ type: "collection", collection }));

    return mesVisible ? [{ type: "guide", id: "mes" }, ...entries] : entries;
  }, [allCollections, directExams, gazettedExams, nonGazettedExams, ldeExams, subjectCollections, bookmarks, filter, category, query, hasQuery, mesVisible]);

  const pages = Math.max(1, Math.ceil(shown.length / pageSize));
  const visible = shown.slice(page * pageSize, (page + 1) * pageSize);

  useEffect(() => {
    if (!loading && page >= pages) {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (pages > 1) next.set("page", String(pages));
          else next.delete("page");
          return next;
        },
        { replace: true },
      );
    }
  }, [loading, page, pages, setParams]);

  async function toggleBookmark(c: Collection) {
    const wasSaved = bookmarks.includes(c.id);
    setBusyBookmark(c.id);
    setBookmarks((old) =>
      wasSaved ? old.filter((id) => id !== c.id) : [c.id, ...old],
    );
    try {
      if (wasSaved) {
        await removeExamBookmark(c.id);
        if (c.kind === "exam") removeLocalTrackedExam(c.id);
      } else {
        await saveExamBookmark(c.id);
        if (c.kind === "exam") addLocalTrackedExam(c.id);
      }
    } catch (e) {
      setBookmarks((old) =>
        wasSaved ? [...old, c.id] : old.filter((id) => id !== c.id),
      );
      setError(
        e instanceof Error
          ? `Could not update saved exams: ${e.message}`
          : "Could not update saved exams.",
      );
    } finally {
      setBusyBookmark(null);
    }
  }

  const expanded = params.get("exam_open") || "";
  function expand(id: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (next.get("exam_open") === id) next.delete("exam_open");
        else next.set("exam_open", id);
        return next;
      },
      { replace: true },
    );
  }
  const compared = (params.get("compare") || "")
    .split(",")
    .filter((id) => allCollections.some((c) => c.id === id))
    .slice(0, 3);
  const comparison = allCollections.filter((c) => compared.includes(c.id));
  function toggleCompare(id: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        const ids = compared.includes(id)
          ? compared.filter((x) => x !== id)
          : [...compared, id].slice(0, 3);
        if (ids.length) next.set("compare", ids.join(","));
        else next.delete("compare");
        return next;
      },
      { replace: true },
    );
  }
  const savedCount = bookmarks.filter((id) =>
    allCollections.some((c) => c.id === id),
  ).length;
  const extraGuideCount = examCollections.some((c) => c.id === "mes") ? 0 : 1;

  return (
    <div className="ex-shell" data-screen="exams">
      <header className="av-hero ex-hero">
        <div className="av-hero-copy">
          <span className="cr-eyebrow">Searchable exams &amp; subjects · Verified bank</span>
          <h1>Choose your exam or subject</h1>
          <p>
            Every MPSC &amp; Mizoram recruitment exam packaged as a searchable
            booklet with live coverage, mock-ready papers, and cross-exam subject
            sets — without confusing raw bank filters.
          </p>
        </div>
        <div className="av-hero-actions">
          <Link to="/library" className="cr-glass-btn">
            Subject library
          </Link>
          <Link to="/desk" className="cr-glass-btn cr-glass-btn--accent">
            My study desk ↗
          </Link>
        </div>
      </header>

      {/* Expanding Flagship MPSC Exam Spotlight Panels */}
      {!loading && examCollections.length > 0 && (filter === "all" || filter === "featured") && !hasQuery && (
        <div className="mt-5">
          <FlagshipExamPanels
            exams={examCollections}
            progress={progress}
            bookmarks={bookmarks}
            onToggleBookmark={(c) => void toggleBookmark(c)}
            busyBookmark={busyBookmark}
          />
        </div>
      )}

      {/* Center Stage: All Exam Booklets */}
      <section aria-labelledby="exam-library-heading" className="ex-section mt-5">
        <div className="ex-toolbar">
          <label className="at-field ex-search">
            <span className="sr-only">Search all exams and subjects</span>
            <input
              id="exam-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search exams & subjects: UDC, LDC, MCS, MES, ACF, JE, Staff Nurse, English…"
            />
          </label>
          <div className="ex-toolbar-pills">
            <div className="av-tabs" role="group" aria-label="Filter catalog">
              {(
                [
                  ["all", "All direct", directExams.length + extraGuideCount],
                  ["gazetted", "Gazetted", gazettedExams.length + extraGuideCount],
                  ["non-gazetted", "Non-Gazetted", nonGazettedExams.length],
                  ["lde", "LDE (Promotion)", ldeExams.length],
                  ["saved", "Saved", savedCount],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  className={`av-tab${filter === key ? " is-active" : ""}`}
                  onClick={() => setFilter(key)}
                  aria-pressed={filter === key}
                >
                  {label}
                  {!loading && count > 0 ? (
                    <span className="av-tab-count">{count}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <div className="av-tabs" role="group" aria-label="Exam display">
              {(["cards", "list"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`av-tab${layout === value ? " is-active" : ""}`}
                  aria-pressed={layout === value}
                  onClick={() => filterURL("exam_layout", value)}
                >
                  {value === "cards" ? "Booklets" : "List"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Category masonry checkboxes for effortless browsing of 100+ exam modules */}
        {!loading && filter === "all" && !hasQuery && examCollections.length > 10 && (
          <div className="mt-3">
            <MasonryCheckboxFilter
              label="Filter exams by category"
              options={EXAM_CATEGORIES.filter(
                (cat) => cat.id === "all" || (categoryCounts[cat.id] || 0) > 0,
              ).map((cat) => ({
                id: cat.id,
                label: cat.label,
                count: categoryCounts[cat.id] || 0,
              }))}
              selectedIds={[category]}
              onToggle={(id) => setCategory(id as ExamCategoryId)}
            />
          </div>
        )}

        <div className="ex-results-head">
          <h2
            id="exam-library-heading"
            tabIndex={-1}
            className="scroll-mt-28"
          >
            {hasQuery
              ? `Search results for “${query.trim()}”`
              : filter === "saved"
                ? "Your saved exams"
                : filter === "subjects"
                  ? "Cross-exam subject sets"
                  : filter === "gazetted"
                    ? "Gazetted exam booklets"
                    : filter === "non-gazetted"
                      ? "Non-Gazetted exam booklets"
                      : filter === "lde"
                        ? "Promotion · Departmental & LDE exams"
                        : filter === "featured"
                          ? "Featured exam booklets"
                          : category === "all"
                            ? "All direct recruitment exams"
                            : EXAM_CATEGORIES.find((x) => x.id === category)?.label || "Exam booklets"}
          </h2>
          <span role="status" className="finna-st-pill finna-st-pill--gray">
            {loading ? "Loading…" : `${shown.length} available`}
          </span>
        </div>

        {error && (
          <div role="status" className="at-inline-err">
            {error}
            {catalogError ? (
              <button
                type="button"
                onClick={() => setRetry((n) => n + 1)}
                className="ml-2 font-bold underline"
              >
                Retry exams
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setError(null)}
                className="ml-2 font-bold underline"
              >
                Dismiss
              </button>
            )}
          </div>
        )}

        {loading && (
          <div className="ex-grid" aria-label="Loading exams">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="h-72 animate-pulse rounded-[16px] border border-hairline bg-card"
              />
            ))}
          </div>
        )}

        {!loading && visible.length > 0 && (
          <div className="ex-grid" data-layout={layout}>
            {visible.map((entry) => {
              if (entry.type === "guide")
                return (
                  <MesExamCard
                    key={entry.id}
                    open={expanded === entry.id}
                    onExpand={() => expand(entry.id)}
                  />
                );
              const c = entry.collection;
              const p = progress[c.id];
              const saved = bookmarks.includes(c.id);
              const isSubject = isSubjectModule(c);
              const identity = examPresentation(c.id, c.title);
              const href = moduleHref(c);
              const open = expanded === c.id;
              const completion =
                p && c.questions
                  ? Math.min(
                      100,
                      Math.round((100 * p.unique_questions) / c.questions),
                    )
                  : 0;
              const isCompared = compared.includes(c.id);

              return (
                <article
                  key={c.id}
                  className={`ex-paper-card ex-tone-${identity.tone}`}
                  data-exam-tone={identity.tone}
                >
                  <div className="ex-paper-masthead">
                    <div className="ex-paper-series">
                      <span className="ex-series-stamp">{identity.short}</span>
                      <div className="ex-series-meta">
                        <span className="ex-series-code">
                          {isSubject ? "SUBJECT" : cadreLabel(examCadre(c.id, c.title)).toUpperCase()} · {identity.short}
                        </span>
                        <span className="ex-series-cat">
                          {identity.category}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`ex-paper-save${saved ? " is-saved" : ""}`}
                      disabled={busyBookmark !== null}
                      onClick={() => void toggleBookmark(c)}
                      aria-pressed={saved}
                      aria-label={`${saved ? "Remove" : "Save"} ${c.title} ${saved ? "from" : "to"} saved exams`}
                    >
                      {saved ? "★ Saved" : "☆ Save"}
                    </button>
                  </div>

                  <div className="ex-paper-body">
                    <Link
                      className="ex-title-link"
                      onClick={() => {
                        if (!isSubject) choosePreferredExam(c.id);
                      }}
                      to={href}
                    >
                      <h3>{examShort(c.id, c.title)}</h3>
                      {examShort(c.id, c.title) !== c.title && <details><summary className="text-xs">Original module name</summary><p>{c.title}</p></details>}
                    </Link>

                    <div className="ex-meter-block">
                      <div className="ex-meter-head">
                        <span>
                          {p
                            ? `${p.unique_questions.toLocaleString("en-IN")} answered`
                            : isSubject
                              ? "Cross-exam live set"
                              : "Ready to practise"}
                        </span>
                        <strong>{completion}% covered</strong>
                      </div>
                      <div
                        className="ex-meter-track"
                        role="progressbar"
                        aria-label={`${c.title} coverage`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={completion}
                      >
                        <span style={{ width: `${completion}%` }} />
                      </div>
                    </div>

                    <div className="ex-actions">
                      <Link
                        className="ex-open-btn"
                        onClick={() => {
                          if (!isSubject) choosePreferredExam(c.id);
                        }}
                        to={href}
                      >
                        {isSubject ? "Open subject →" : "Open booklet →"}
                      </Link>
                      <button
                        type="button"
                        className={`finna-st-btn${isCompared ? " finna-st-btn--primary" : ""}`}
                        aria-pressed={isCompared}
                        disabled={compared.length >= 3 && !isCompared}
                        onClick={() => toggleCompare(c.id)}
                        aria-label={`Compare ${c.title}`}
                      >
                        {isCompared ? "Added" : "Compare"}
                      </button>
                      <button
                        type="button"
                        className="ex-options-toggle"
                        aria-expanded={open}
                        aria-controls={"exam-options-" + c.id}
                        aria-label={`${open ? "Hide" : "Show"} study options for ${c.title}`}
                        onClick={() => expand(c.id)}
                      >
                        Options {open ? "⌃" : "⌄"}
                      </button>
                    </div>

                    <div
                      id={"exam-options-" + c.id}
                      hidden={!open}
                      className="ex-options-drawer"
                    >
                      <nav aria-label={`${c.title} study options`}>
                        <Link to={`${href}?view=browse#exam-question-browser`}>
                          Questions
                        </Link>
                        <Link to={`${href}?view=topics#exam-study-heading`}>
                          Subjects &amp; topics
                        </Link>
                        {!isSubject && (
                          <Link to={`${href}?view=papers#past-paper-results`}>
                            Original papers
                          </Link>
                        )}
                        <Link to={`${href}?view=practice#exam-question-browser`}>
                          Open practice →
                        </Link>
                      </nav>
                    </div>
                  </div>

                  <div className="ex-rubric-bar">
                    <div className="ex-rubric-cell">
                      <strong>{c.questions.toLocaleString("en-IN")}</strong>
                      <span>Questions</span>
                    </div>
                    <div className="ex-rubric-cell">
                      <strong>{c.scorable.toLocaleString("en-IN")}</strong>
                      <span>Mock-Ready</span>
                    </div>
                    <div className="ex-rubric-cell">
                      <strong>{c.sections}</strong>
                      <span>{c.sections === 1 ? "Section" : "Sections"}</span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {!loading && !catalogError && !visible.length && (
          <div className="at-card text-center">
            <div className="font-display text-lg font-bold">
              {filter === "saved" ? "No saved exams match" : "No matching exams"}
            </div>
            <p className="text-sm text-secondary">
              {filter === "saved"
                ? "Save an exam with the Save button, or clear your search to see all saved exams."
                : "Try a shorter search or clear the selected filter."}
            </p>
            {(filter === "saved" || query || category !== "all") && (
              <div className="mt-3 flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setParams((previous) => {
                      const next = new URLSearchParams(previous);
                      next.delete("q");
                      next.delete("exam_filter");
                      next.delete("exam_cat");
                      next.delete("page");
                      return next;
                    });
                  }}
                  className="cr-primary-btn"
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>
        )}

        <Pagination
          page={page + 1}
          pages={pages}
          disabled={loading}
          onPageChange={goPage}
          label="Exam collection pages"
        />
      </section>

      {comparison.length > 0 && (
        <section
          className="at-card mt-5 overflow-x-auto"
          aria-labelledby="compare-exams"
        >
          <div className="at-card-head">
            <div>
              <h2 id="compare-exams">Compare exams</h2>
              <p>{comparison.length} of 3 selected · live bank inventory</p>
            </div>
          </div>
          <table className="w-full min-w-[500px] text-left text-sm">
            <thead>
              <tr>
                <th className="py-3 pr-4">In the bank</th>
                {comparison.map((c) => (
                  <th key={c.id} className="px-4 py-3 text-exams-dark">
                    {examShort(c.id, c.title)}
                    <button
                      type="button"
                      onClick={() => toggleCompare(c.id)}
                      aria-label={"Remove " + c.title + " from comparison"}
                      className="ml-2 inline-grid min-h-9 min-w-9 place-items-center text-secondary"
                    >
                      ×
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                ["Sections", (c: Collection) => c.sections],
                ["Questions", (c: Collection) => c.questions],
                ["Mock-ready questions", (c: Collection) => c.scorable],
                [
                  "Questions attempted",
                  (c: Collection) => progress[c.id]?.unique_questions ?? "—",
                ],
              ].map(([label, value]) => (
                <tr key={String(label)} className="border-t border-hairline">
                  <th className="py-3 pr-4 font-semibold text-secondary">
                    {String(label)}
                  </th>
                  {comparison.map((c) => (
                    <td key={c.id} className="px-4 py-3">
                      {typeof value === "function"
                        ? value(c).toLocaleString("en-IN")
                        : ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section
        aria-label="Group B common subjects"
        className="at-trial-banner mt-5"
      >
        <div>
          <strong>Study across Group B exams</strong>
          <p>Common subjects or technical papers across Gazetted tracks.</p>
        </div>
        <div className="at-btn-row">
          <Link className="finna-st-btn" to="/exams/group-b-gazetted">
            English &amp; GK/GS →
          </Link>
          <Link
            className="finna-st-btn"
            to="/exams/group-b-gazetted?study_area=technical"
          >
            Technical papers →
          </Link>
        </div>
      </section>
    </div>
  );
}

function MesExamCard({
  open,
  onExpand,
}: {
  open: boolean;
  onExpand: () => void;
}) {
  return (
    <article
      className="ex-paper-card ex-tone-amber"
      data-exam-tone="amber"
      aria-label={MES_GUIDE.title}
    >
      <div className="ex-paper-masthead">
        <div className="ex-paper-series">
          <span className="ex-series-stamp">MES</span>
          <div className="ex-series-meta">
            <span className="ex-series-code">GUIDE · 2013 REG</span>
            <span className="ex-series-cat">Engineering Service</span>
          </div>
        </div>
        <span className="ex-paper-save is-saved">★ Guide</span>
      </div>

      <div className="ex-paper-body">
        <Link className="ex-title-link" to="/exams/mes">
          <h3>MES</h3>
          <p>{MES_GUIDE.title}</p>
        </Link>

        <p className="ex-mes-blurb">
          Choose your engineering branch and regulations to explore syllabus
          checklists and source-linked past papers.
        </p>

        <div className="ex-actions">
          <Link className="ex-open-btn" to="/exams/mes">
            Open MES →
          </Link>
          <button
            type="button"
            className="ex-options-toggle"
            aria-expanded={open}
            aria-controls="exam-options-mes"
            aria-label={`${open ? "Hide" : "Show"} study options for Mizoram Engineering Service (MES)`}
            onClick={onExpand}
          >
            Options {open ? "⌃" : "⌄"}
          </button>
        </div>

        <div id="exam-options-mes" hidden={!open} className="ex-options-drawer">
          <nav aria-label="MES study options">
            <Link to="/exams/mes?view=browse">Questions</Link>
            <Link to="/exams/mes?view=topics">Subjects &amp; syllabus</Link>
            <Link to="/exams/mes?view=papers">Original papers</Link>
            <Link to="/exams/mes?view=practice">Open practice →</Link>
          </nav>
        </div>
      </div>

      <div className="ex-rubric-bar">
        <div className="ex-rubric-cell">
          <strong>{MES_GUIDE.branchCount}</strong>
          <span>Branches</span>
        </div>
        <div className="ex-rubric-cell">
          <strong>{MES_GUIDE.paperCount}</strong>
          <span>Papers</span>
        </div>
        <div className="ex-rubric-cell">
          <strong>2</strong>
          <span>Schemes</span>
        </div>
      </div>
    </article>
  );
}
