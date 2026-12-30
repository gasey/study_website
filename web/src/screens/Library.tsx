import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  getExamProgress,
  isSubjectModule,
  listCollections,
  listLibraryShelves,
  type Collection,
  type ExamProgressSummary,
  type LibraryShelf,
  listTaxonomy,
  type TaxonomyFacet,
} from "../lib/api";
import { destinationPath } from "../lib/siteMap";
import ConceptBook, { bookToneFor } from "../components/ConceptBook";
import SubjectBookshelf from "../components/SubjectBookshelf";

const Materials = lazy(() => import("./Materials"));

const VIEWS = [
  ["subjects", "Subjects"],
  ["reading", "From the community"],
  ["saved", "Saved"],
] as const;

const CORE_SUBJECT_IDS = new Set([
  "english",
  "mathematics",
  "reasoning-and-aptitude",
  "general-knowledge",
  "general-studies",
  "gk-gs",
  "mizo",
  "science",
  "computer-science",
]);

const FEATURED_STUDY_TOOLS = [
  {
    title: "Concept Guides (11)",
    href: "/guides",
    tag: "Reading room",
    label: "Edited Polity, Computer, Science, Economy, Maths, Reasoning & English guides linked to bank questions.",
    cta: "Open Guides →",
    image: "/images/discover/guides.webp",
  },
  {
    title: "Interactive Atlas",
    href: "/atlas",
    tag: "Geography maps",
    label: "Explore Mizoram districts, Indian rivers, sanctuaries, passes and historical map layers.",
    cta: "Open Atlas →",
    image: "/images/discover/atlas.webp",
  },
  {
    title: "History Chronicle",
    href: "/chronicle",
    tag: "Timeline & dates",
    label: "Step through constitutional milestones, freedom-struggle eras and linked past-paper years.",
    cta: "Open Chronicle →",
    image: "/images/discover/chronicle.webp",
  },
  {
    title: "Vocabulary Builder",
    href: "/vocabulary",
    tag: "Spaced review",
    label: "Practise exam vocabulary, idioms, synonyms, antonyms and reviewed word decks with automatic scheduling.",
    cta: "Open Vocabulary →",
    image: "/images/discover/guides.webp",
  },
  {
    title: "India & Global Stats",
    href: "/stats",
    tag: "Verified data",
    label: "Official Economic Survey indicators, Mizoram tables and global rankings for quick GK recall.",
    cta: "Open Stats →",
    image: "/images/discover/stats.webp",
  },
  {
    title: "Essay & Writing Studio",
    href: "/essay",
    tag: "By year · 2009–2026",
    label: "Past MPSC essays, official letters, précis & comprehension prompts grouped by year with word targets and pacing timer.",
    cta: "Open Writing Studio →",
    image: "/images/discover/guides.webp",
  },
] as const;

export default function Library() {
  const [params, setParams] = useSearchParams();
  const [shelves, setShelves] = useState<LibraryShelf[]>([]);
  const [subjectModules, setSubjectModules] = useState<Collection[]>([]);
  const [examProgress, setExamProgress] = useState<Record<string, ExamProgressSummary>>({});
  const [facets, setFacets] = useState<TaxonomyFacet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);

  const tab = VIEWS.some(([id]) => id === params.get("library_view"))
    ? params.get("library_view")!
    : "subjects";

  function setTab(value: string) {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set("library_view", value);
      for (const key of [
        "offset",
        "q",
        "access",
        "sort",
        "saved",
        "collection_id",
        "subject_id",
      ]) {
        next.delete(key);
      }
      return next;
    });
  }

  useEffect(() => {
    if (tab !== "subjects") return;
    let live = true;
    setLoading(true);
    setError("");
    Promise.allSettled([
      listLibraryShelves().then((rows) => {
        if (live) setShelves(rows);
      }),
      listCollections().then((rows) => {
        if (live) setSubjectModules(rows.filter((c) => isSubjectModule(c)));
      }),
      getExamProgress()
        .then((rows) => {
          if (live) setExamProgress(Object.fromEntries(rows.map((r) => [r.collection_id, r])));
        })
        .catch(() => {}),
      listTaxonomy("all", true).then((rows) => {
        if (live) setFacets(rows);
      }),
    ]).then((results) => {
      if (live) {
        setLoading(false);
        if (results.some((r) => r.status === "rejected")) {
          setError("Some subjects could not load. Please try again.");
        }
      }
    });
    return () => {
      live = false;
    };
  }, [tab, retry]);

  const visibleShelves = useMemo(
    () => shelves.filter((s) => s.id !== "current-affairs"),
    [shelves],
  );

  const subjects = useMemo(() => {
    const grouped = new Map<
      string,
      { id: string; title: string; questions: number }
    >();
    for (const f of facets) {
      if (CORE_SUBJECT_IDS.has(f.subject_id)) continue;
      const old = grouped.get(f.subject_id);
      if (old) old.questions = f.subject_questions ?? old.questions + f.questions;
      else
        grouped.set(f.subject_id, {
          id: f.subject_id,
          title: f.subject,
          questions: f.subject_questions ?? f.questions,
        });
    }
    return [...grouped.values()]
      .sort((a, b) => a.title.localeCompare(b.title))
      .filter((f) => f.title.toLowerCase().includes(query.toLowerCase()));
  }, [facets, query]);

  const computerTotal = useMemo(() => {
    let total = 0;
    for (const f of facets) {
      if (f.subject_id !== "computer-science") continue;
      if (typeof f.subject_questions === "number" && f.subject_questions > 0) {
        return f.subject_questions;
      }
      total += f.questions || 0;
    }
    return total;
  }, [facets]);

  const totalShelfQuestions = useMemo(
    () => visibleShelves.reduce((sum, s) => sum + (s.questions || 0), 0),
    [visibleShelves],
  );

  return (
    <div className="finna-page bk-shell" data-screen="library">
      <header className="av-hero bk-hero">
        <div className="av-hero-copy">
          <span className="cr-eyebrow">Study library · Concept books</span>
          <h1>
            {tab === "subjects"
              ? "Study by subject"
              : tab === "reading"
                ? "From the community"
                : "Your saved library"}
          </h1>
          <p>
            {tab === "subjects"
              ? "Pick a concept volume off the shelf to practice verified past questions, read linked notes, and build subject depth."
              : tab === "reading"
                ? "Notes, summaries and study sheets contributed by learners across Finna."
                : "Your bookmarked questions and saved reading materials in one quiet shelf."}
          </p>
        </div>
        <div className="av-hero-actions">
          <nav aria-label="Library views" className="av-tabs">
            {VIEWS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={tab === id}
                className={`av-tab${tab === id ? " is-active" : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {tab === "subjects" && (
        <>
          {loading && (
            <p role="status" className="text-sm text-secondary">
              Loading subjects…
            </p>
          )}
          {error && (
            <p role="alert" className="at-inline-err">
              {error}{" "}
              <button
                type="button"
                onClick={() => setRetry((n) => n + 1)}
                className="ml-2 font-bold underline"
              >
                Try again
              </button>
            </p>
          )}

          {/* 1. Core Subject Books (6 Cross-Exam Volumes) */}
          {subjectModules.length > 0 && (
            <SubjectBookshelf
              subjects={subjectModules}
              progress={examProgress}
              eyebrow="Core subject books"
              heading="Study a subject across all MPSC exams"
              subtitle="Combined past questions from MCS, UDC, LDC, Group B and allied exams — with topic filters, concept formula cards and checked answers."
            />
          )}

          {/* 1b. Computer Knowledge & Computer Science Bookshelf */}
          <section
            aria-label="Computer Knowledge and Computer Science"
            className="bk-shelf-wrap"
          >
            <div className="bk-shelf-head">
              <div>
                <span className="cr-eyebrow">Computer · Based on official syllabus</span>
                <h2>Computer Knowledge &amp; Computer Science</h2>
                <p className="mt-1 text-sm text-secondary">
                  Practise past computer questions by official syllabus track — basic MS Office &amp; Windows for clerical/non-technical exams, or Coding, DSA &amp; DBMS for technical posts.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {computerTotal > 0 && (
                  <span className="finna-st-pill finna-st-pill--teal">
                    {computerTotal.toLocaleString("en-IN")} Qs
                  </span>
                )}
                <Link to="/guides/computer-fundamentals" className="fhome-head-link">
                  Computer Guide →
                </Link>
              </div>
            </div>

            <div className="bk-shelf-grid">
              <ConceptBook
                to="/library/subjects/computer-science"
                title="All Computer Questions"
                subtitle="Every past computer question across both non-technical and technical exam syllabi."
                eyebrow="All tracks"
                meta={
                  computerTotal > 0
                    ? `${computerTotal.toLocaleString("en-IN")} questions`
                    : "All topics"
                }
                peekTitle="All 7 syllabus units"
                peekNote="Fundamentals, MS Office, Windows OS, Networks, DBMS, Programming & Data Structures."
                tone="cobalt"
              />
              <ConceptBook
                to="/library/subjects/computer-science?track=non-technical"
                title="Non-Technical · Basic Computer"
                subtitle="Basic Computer Knowledge syllabus for clerical, Group B & SSC exams."
                eyebrow="UDC · LDC · Group B · SSC"
                meta="5 syllabus units · MS Office, OS, Net"
                peekTitle="Non-Technical syllabus"
                peekNote="Hardware fundamentals, MS Word/Excel/PowerPoint, Windows OS, Internet, Cyber Security & MS Access."
                tone="teal"
              />
              <ConceptBook
                to="/library/subjects/computer-science?track=technical"
                title="Technical · Computer Science & IT"
                subtitle="Computer Science & IT syllabus for MES, Programmer, Computer Operator & engineering exams."
                eyebrow="MES · Programmer · Comp. Op."
                meta="6 syllabus units · Coding, DSA, DBMS"
                peekTitle="Technical CS & IT syllabus"
                peekNote="Programming Languages, Data Structures & Algorithms, DBMS & SQL, OS Internals, Networks & Digital Logic."
                tone="plum"
              />
            </div>
            <div className="bk-shelf-ledge" aria-hidden="true" />
          </section>

          {/* 2. GK & GS Topic Volumes */}
          {visibleShelves.length > 0 && (
            <section aria-label="GK and GS topic volumes" className="bk-shelf-wrap">
              <div className="bk-shelf-head">
                <div>
                  <span className="cr-eyebrow">Inside GK &amp; GS · By topic</span>
                  <h2>Drill one topic at a time</h2>
                  <p className="mt-1 text-sm text-secondary">
                    Focused shelves breaking down Vol. I (GK &amp; GS) plus Mizoram State Acts &amp; Administration.
                  </p>
                </div>
                <span className="finna-st-pill finna-st-pill--teal">
                  {visibleShelves.length} volumes ·{" "}
                  {totalShelfQuestions.toLocaleString("en-IN")} Qs
                </span>
              </div>

              <div className="bk-shelf-grid">
                {visibleShelves.map((s, idx) => (
                  <ConceptBook
                    key={s.id}
                    to={`/library/topics/${s.id}`}
                    title={s.title}
                    subtitle={s.description}
                    eyebrow={`Vol. ${String(idx + 1).padStart(2, "0")}`}
                    meta={`${s.questions.toLocaleString("en-IN")} questions`}
                    peekTitle="Inside this volume"
                    peekNote={s.description}
                    tone={bookToneFor(s.id || s.title, idx)}
                  />
                ))}
              </div>
              <div className="bk-shelf-ledge" aria-hidden="true" />
            </section>
          )}

          {/* 3. Interactive Reference Rooms */}
          <section className="bk-pocket-section" aria-labelledby="study-tools-gallery">
            <div className="bk-shelf-head">
              <div>
                <span className="cr-eyebrow">Interactive reference rooms</span>
                <h2 id="study-tools-gallery">Guides, maps, timelines &amp; data</h2>
              </div>
            </div>
            <div className="xwb-grid">
              {FEATURED_STUDY_TOOLS.map((tool) => (
                <Link key={tool.href} to={tool.href} className="xwb-card">
                  <img
                    src={tool.image}
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    decoding="async"
                    className="xwb-bg"
                  />
                  <span className="xwb-scrim" aria-hidden="true" />
                  <span className="xwb-content">
                    <span className="xwb-tag">{tool.tag}</span>
                    <strong className="xwb-title">{tool.title}</strong>
                    <span className="xwb-copy">{tool.label}</span>
                    <span className="xwb-cta">{tool.cta}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>

          {!loading && !error && !visibleShelves.length && (
            <section className="at-card">
              <h2>Your subject library is getting ready</h2>
              <p className="text-sm text-secondary">
                Browse technical and departmental subjects below or open the index.
              </p>
            </section>
          )}

          {/* 4. Technical & Departmental Subjects Index Drawer */}
          <details className="at-card">
            <summary className="cursor-pointer text-base font-bold">
              Technical &amp; departmental subjects ({subjects.length})
            </summary>
            <div className="mt-3 space-y-4">
              <label className="at-field">
                <span className="sr-only">Find a library subject</span>
                <input
                  type="search"
                  aria-label="Find a library subject"
                  placeholder="Find a subject…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="bk-mini-grid">
                {subjects.map((s, idx) => (
                  <Link
                    key={s.id}
                    to={`/library/subjects/${encodeURIComponent(s.id)}`}
                    className={`bk-mini-book bk-tone-${bookToneFor(s.id, idx)}`}
                  >
                    <span className="bk-mini-spine" aria-hidden="true" />
                    <span className="bk-mini-body">
                      <strong>{s.title}</strong>
                      <span>
                        {s.questions.toLocaleString("en-IN")} questions
                      </span>
                    </span>
                    <span className="bk-mini-edge" aria-hidden="true" />
                  </Link>
                ))}
              </div>
              {!loading && !subjects.length && (
                <p className="py-2 text-sm text-secondary">
                  No subjects match this search.
                </p>
              )}
            </div>
          </details>
        </>
      )}

      {tab === "reading" && (
        <Suspense fallback={<p role="status">Loading community materials…</p>}>
          <Materials embedded />
        </Suspense>
      )}

      {tab === "saved" && (
        <>
          <section className="at-card">
            <div className="at-card-head">
              <div>
                <h2>Your saved questions &amp; revision queue</h2>
                <p>Questions you add to Revise appear here alongside your mistakes with spaced review.</p>
              </div>
              <Link className="cr-primary-btn" to={destinationPath("revise")}>
                Open Revise →
              </Link>
            </div>
          </section>
          <Suspense fallback={<p role="status">Loading saved materials…</p>}>
            <Materials key="saved" embedded savedOnly />
          </Suspense>
        </>
      )}
    </div>
  );
}
