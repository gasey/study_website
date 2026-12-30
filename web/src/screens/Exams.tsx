import "../styles/finna-exams.css";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Pagination from "../components/Pagination";
import { choosePreferredExam } from "../lib/preferredExam";
import { addLocalTrackedExam, removeLocalTrackedExam } from "../lib/trackedExams";
import { MES_GUIDE, SSC_GUIDE } from "../lib/examGuideCatalog";
import { FLAGSHIP_EXAM_IDS, examCategory, EXAM_CATEGORIES } from "../lib/examPresentation";
import { examCard } from "../lib/examBoard";
import { HIDDEN_WRAPPER_EXAMS } from "../lib/examModule";
import { cadreLabel, examCadre, isLdeExam } from "../lib/examCadre";
import {
  TECHNICAL_BRANCHES,
  branchLabel,
  examHrefWithBranch,
  examMatchesTrackView,
  examTrackInfo,
  isTechnicalBranchId,
  isTechnicalExam,
  readTrackPref,
  writeTrackPref,
  type ExamTrack,
  type TechnicalBranchId,
} from "../lib/examTracks";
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

type Filter = "all" | "core" | "gazetted" | "non-gazetted" | "lde" | "saved";
type CatalogEntry =
  | { type: "collection"; collection: Collection }
  | { type: "guide"; id: "mes" | "ssc" };

const PAGE_SIZE = 24;
const STAGE1_CORE_IDS = [
  "group-b-gazetted",
  "group-b-non-gazetted",
  "combined-prelims",
  "ldc",
  "udc",
  "assistant",
  "aao-t-w-aaao-field-facilitator-2",
  "junior-accounts-officer",
  "cooperative-audit-officer",
  "mes",
] as const;
const POPULAR_NON_TECH_IDS = [
  "combined-prelims",
  "udc",
  "ldc",
  "assistant",
  "group-b-gazetted",
  "group-b-non-gazetted",
  "cooperative-audit-officer",
  "junior-accounts-officer",
  "aao-t-w-aaao-field-facilitator-2",
];
const POPULAR_TECH_IDS = [
  "mes",
  "junior-engineer",
  "acf",
  "mizoram-health-service",
  "staff-nurse",
  "iti-instructor-2026",
];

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
  cao: ["cao", "cooperative audit officer", "cooperative audit", "co-operative audit"],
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
  "group b": ["group b", "gazetted", "non gazetted", "non-gazetted"],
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
    assistant: "Assistant Grade",
    "cooperative-audit-officer": "Cooperative Audit Officer (CAO)",
    "junior-accounts-officer": "Junior Accounts Officer (JAO)",
    "combined-prelims": "MCS Combined Prelims",
    "mcs-main": "MCS Mains",
    mes: "MES",
    "junior-engineer": "Junior Engineer (JE)",
    acf: "ACF",
    "group-b-gazetted": "Group B Gazetted",
    "group-b-non-gazetted": "Group B Non-Gazetted",
    "iti-instructor-2026": "ITI Instructor",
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [savedPref, setSavedPref] = useState(() => readTrackPref());

  const urlTrack = params.get("track");
  const urlBranch = params.get("branch");
  const urlIncludeGeneral = params.get("include_general");

  const track: ExamTrack =
    urlTrack === "technical" || urlTrack === "non-technical"
      ? urlTrack
      : isTechnicalBranchId(urlBranch)
        ? "technical"
        : savedPref.track;
  const branch: TechnicalBranchId | "all" =
    urlBranch === "all"
      ? "all"
      : isTechnicalBranchId(urlBranch)
        ? urlBranch
        : savedPref.branch;
  const includeNonTechnical: boolean =
    urlIncludeGeneral === "1"
      ? true
      : urlIncludeGeneral === "0" || urlTrack === "technical" || isTechnicalBranchId(urlBranch)
        ? false
        : savedPref.includeNonTechnical;

  function setTrack(nextTrack: ExamTrack) {
    setSavedPref(writeTrackPref({ track: nextTrack }));
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("track", nextTrack);
        if (nextTrack === "non-technical") {
          next.delete("branch");
          next.delete("include_general");
        } else if (branch !== "all") {
          next.set("branch", branch);
        }
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  function setBranch(nextBranch: TechnicalBranchId | "all") {
    setSavedPref(writeTrackPref({ track: "technical", branch: nextBranch }));
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("track", "technical");
        if (nextBranch === "all") next.delete("branch");
        else next.set("branch", nextBranch);
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  function toggleIncludeNonTechnical() {
    const nextVal = !includeNonTechnical;
    setSavedPref(writeTrackPref({ includeNonTechnical: nextVal }));
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set("track", "technical");
        next.set("include_general", nextVal ? "1" : "0");
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  const rawFilter = params.get("exam_filter");
  const filter: Filter =
    rawFilter === "core" ||
    rawFilter === "gazetted" ||
    rawFilter === "non-gazetted" ||
    rawFilter === "lde" ||
    rawFilter === "saved"
      ? rawFilter
      : "all";
  const query = params.get("q") || "";
  const hasQuery = query.trim().length > 0;
  const page = pageNumber(params.get("page")) - 1;

  function setFilter(value: Filter) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === "all") next.delete("exam_filter");
        else next.set("exam_filter", value);
        next.delete("exam_cat");
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  function setQuery(value: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set("q", value);
        else next.delete("q");
        next.delete("page");
        return next;
      },
      { replace: true },
    );
  }

  function goPage(value: number) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value > 1) next.set("page", String(value));
      else next.delete("page");
      return next;
    });
    requestAnimationFrame(() => scrollToResults("exam-library-heading"));
  }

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
          .filter(
            (c) =>
              c.kind === "exam" &&
              !isLaterExamCollection(c) &&
              !HIDDEN_WRAPPER_EXAMS.has(c.id),
          )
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
        setProgress(Object.fromEntries(rows.map((row) => [row.collection_id, row])));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [retry]);

  const trackViewOpts = useMemo(
    () => ({ track, branch, includeNonTechnical }),
    [track, branch, includeNonTechnical],
  );

  const allDirectExams = useMemo(
    () => examCollections.filter((c) => !isLdeExam(c.id, c.title)),
    [examCollections],
  );
  const nonTechDirectCount = useMemo(
    () =>
      allDirectExams.filter((c) =>
        examMatchesTrackView(c.id, c.title, {
          track: "non-technical",
          branch: "all",
          includeNonTechnical: true,
        }),
      ).length,
    [allDirectExams],
  );
  const techDirectCount = useMemo(
    () => allDirectExams.filter((c) => isTechnicalExam(c.id, c.title)).length,
    [allDirectExams],
  );
  const branchCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const b of TECHNICAL_BRANCHES) {
      counts[b.id] = allDirectExams.filter((c) => {
        const info = examTrackInfo(c.id, c.title);
        return info.track === "technical" && info.branches.includes(b.id);
      }).length;
    }
    return counts;
  }, [allDirectExams]);

  // Scoped exam pool for current track + branch (+ optional Non-Technical exams)
  const scopedExams = useMemo(() => {
    const filtered = examCollections.filter((c) =>
      examMatchesTrackView(c.id, c.title, trackViewOpts),
    );
    if (track === "technical" && includeNonTechnical) {
      // Put matching Technical exams FIRST, then Non-Technical exams below
      return [...filtered].sort((a, b) => {
        const at = isTechnicalExam(a.id, a.title) ? 0 : 1;
        const bt = isTechnicalExam(b.id, b.title) ? 0 : 1;
        return at - bt;
      });
    }
    return filtered;
  }, [examCollections, trackViewOpts, track, includeNonTechnical]);

  const directExams = useMemo(
    () => scopedExams.filter((c) => !isLdeExam(c.id, c.title)),
    [scopedExams],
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
    () => scopedExams.filter((c) => isLdeExam(c.id, c.title)),
    [scopedExams],
  );
  const popularExams = useMemo(() => {
    if (track === "non-technical") {
      return POPULAR_NON_TECH_IDS.map((id) => examCollections.find((c) => c.id === id)).filter(
        (c): c is Collection => Boolean(c),
      );
    }
    if (branch !== "all") {
      return directExams.filter((c) => isTechnicalExam(c.id, c.title)).slice(0, 6);
    }
    return POPULAR_TECH_IDS.map((id) => examCollections.find((c) => c.id === id)).filter(
      (c): c is Collection => Boolean(c),
    );
  }, [examCollections, track, branch, directExams]);

  const hasMesInBank = examCollections.some((c) => c.id === "mes");
  const coreExams = useMemo(() => {
    const byId = new Map(examCollections.map((c) => [c.id, c]));
    return STAGE1_CORE_IDS.map((id) => byId.get(id)).filter((c): c is Collection => Boolean(c));
  }, [examCollections]);
  const mesVisible =
    !hasMesInBank &&
    ((track === "technical" && (filter === "all" || filter === "gazetted")) ||
      filter === "core" ||
      hasQuery) &&
    filter !== "saved" &&
    filter !== "non-gazetted" &&
    filter !== "lde" &&
    matches(MES_GUIDE.title + " " + MES_GUIDE.search, query);

  const sscSearchVisible =
    hasQuery &&
    filter !== "saved" &&
    /\b(ssc|staff\s+selection|cgl|jso|chsl|mts|havaldar|gd|constable|cpo|capf|steno|stenographer)\b/i.test(
      norm(query),
    ) &&
    matches(SSC_GUIDE.title + " " + SSC_GUIDE.search, query);

  const shown = useMemo<CatalogEntry[]>(() => {
    const wantsLdeSearch = /\b(lde|departmental|promotion)\b/i.test(query);
    let pool: Collection[];
    if (filter === "saved") {
      pool = [...examCollections, ...subjectCollections].filter((c) =>
        bookmarks.includes(c.id),
      );
    } else if (filter === "core") {
      pool = coreExams;
    } else if (hasQuery) {
      // Explicit search searches across all tracks so typing "JE" or "Nurse" always finds it
      pool = wantsLdeSearch ? examCollections : allDirectExams;
    } else if (filter === "lde") {
      pool = ldeExams;
    } else if (filter === "gazetted") {
      pool = gazettedExams;
    } else if (filter === "non-gazetted") {
      pool = nonGazettedExams;
    } else {
      pool = directExams;
    }

    const entries: CatalogEntry[] = pool
      .filter((c) => {
        if (!hasQuery) return true;
        const cat = examCategory(c.id, c.title);
        const catLabel = EXAM_CATEGORIES.find((x) => x.id === cat)?.label || "";
        const cadre = cadreLabel(examCadre(c.id, c.title));
        const branchesText = examTrackInfo(c.id, c.title)
          .branches.map(branchLabel)
          .join(" ");
        const shortLabel = examShort(c.id, c.title);
        return matches(`${c.title} ${shortLabel} ${c.id} ${catLabel} ${cadre} ${branchesText}`, query);
      })
      .map((collection) => ({ type: "collection", collection }));

    const guideEntries: CatalogEntry[] = [];
    if (mesVisible) guideEntries.push({ type: "guide", id: "mes" });
    if (sscSearchVisible) guideEntries.push({ type: "guide", id: "ssc" });
    return guideEntries.length ? [...guideEntries, ...entries] : entries;
  }, [
    examCollections,
    subjectCollections,
    coreExams,
    allDirectExams,
    directExams,
    gazettedExams,
    nonGazettedExams,
    ldeExams,
    bookmarks,
    filter,
    query,
    hasQuery,
    mesVisible,
    sscSearchVisible,
  ]);

  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const visible = shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const savedCount = bookmarks.filter((id) =>
    examCollections.some((c) => c.id === id) || subjectCollections.some((c) => c.id === id),
  ).length;
  const extraGuideCount = hasMesInBank ? 0 : 1;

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

  const showSplitSections =
    track === "technical" && includeNonTechnical && !hasQuery && filter !== "saved" && filter !== "core";
  const splitTechEntries = useMemo(
    () =>
      showSplitSections
        ? visible.filter(
            (e) => e.type === "guide" || isTechnicalExam(e.collection.id, e.collection.title),
          )
        : [],
    [showSplitSections, visible],
  );
  const splitNonTechEntries = useMemo(
    () =>
      showSplitSections
        ? visible.filter(
            (e) => e.type === "collection" && !isTechnicalExam(e.collection.id, e.collection.title),
          )
        : [],
    [showSplitSections, visible],
  );

  function renderCatalogCard(entry: CatalogEntry) {
    if (entry.type === "guide") {
      if (entry.id === "ssc") {
        return (
          <Link key="ssc-guide" to="/exams/ssc" className="fdir-card" style={{ textDecoration: "none" }}>
            <div className="fdir-card-top">
              <div className="fdir-card-main">
                <span className="fdir-stamp fh-slot-1">SSC</span>
                <div className="fdir-card-body">
                  <span className="fdir-card-title">{SSC_GUIDE.title}</span>
                  <div className="fdir-tags">
                    <span className="fhome-cadre-tag is-gazetted">Central Govt</span>
                    <span className="fdir-branch-tag">Exam Guide</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="fdir-card-foot">
              <span>{SSC_GUIDE.branchCount} exam tracks · Official Schemes &amp; Syllabus</span>
            </div>
          </Link>
        );
      }
      return (
        <Link key="mes-guide" to="/exams/mes" className="fdir-card" style={{ textDecoration: "none" }}>
          <div className="fdir-card-top">
            <div className="fdir-card-main">
              <span className="fdir-stamp fh-slot-0">MES</span>
              <div className="fdir-card-body">
                <span className="fdir-card-title">Mizoram Engineering Service (MES)</span>
                <div className="fdir-tags">
                  <span className="fhome-cadre-tag is-gazetted">Gazetted</span>
                  <span className="fdir-branch-tag">Engineering Guide</span>
                </div>
              </div>
            </div>
          </div>
          <div className="fdir-card-foot">
            <span>
              {MES_GUIDE.branchCount} branches · {MES_GUIDE.paperCount} papers
            </span>
          </div>
        </Link>
      );
    }

    const c = entry.collection;
    const p = progress[c.id];
    const saved = bookmarks.includes(c.id);
    const isSubject = isSubjectModule(c);
    const trackInfo = examTrackInfo(c.id, c.title);
    const isTech = !isSubject && trackInfo.track === "technical";
    const href = examHrefWithBranch(
      moduleHref(c),
      c.id,
      track === "technical" ? branch : null,
    );
    const title = examShort(c.id, c.title);
    const cardMeta = examCard({ ...c, title });
    const cadre = examCadre(c.id, c.title);
    const lde = isLdeExam(c.id, c.title);
    const badge = isSubject ? "Subject" : lde ? "LDE" : cadreLabel(cadre);
    const cadreClass = isSubject
      ? "is-gazetted"
      : lde
        ? "is-lde"
        : cadre === "gazetted"
          ? "is-gazetted"
          : "is-non-gazetted";
    const techChip = isTech
      ? track === "technical" && branch !== "all" && trackInfo.branches.includes(branch)
        ? branchLabel(branch)
        : trackInfo.multiBranch
          ? "Multi-branch"
          : trackInfo.branches[0]
            ? branchLabel(trackInfo.branches[0])
            : "Technical"
      : null;

    return (
      <article key={c.id} className="fdir-card">
        <div className="fdir-card-top">
          <div className="fdir-card-main">
            <span className={`fdir-stamp fh-slot-${cardMeta.slot}`}>{cardMeta.short}</span>
            <div className="fdir-card-body">
              <Link
                to={href}
                onClick={() => {
                  if (!isSubject) choosePreferredExam(c.id);
                }}
                className="fdir-card-title"
              >
                {title}
              </Link>
              <div className="fdir-tags">
                <span className={`fhome-cadre-tag ${cadreClass}`}>{badge}</span>
                {techChip && (track === "technical" || hasQuery) && (
                  <span className="fdir-branch-tag">{techChip}</span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={busyBookmark !== null}
            onClick={(e) => {
              e.stopPropagation();
              void toggleBookmark(c);
            }}
            aria-pressed={saved}
            aria-label={`${saved ? "Remove" : "Save"} ${title}`}
            className={`fdir-save-btn${saved ? " is-on" : ""}`}
          >
            {saved ? "★ Saved" : "☆ Save"}
          </button>
        </div>

        <div className="fdir-card-foot">
          <span>
            {c.questions.toLocaleString("en-IN")} Qs
            {c.scorable > 0 && c.scorable !== c.questions
              ? ` · ${c.scorable.toLocaleString("en-IN")} MCQs`
              : ""}
          </span>
          {p && p.unique_questions > 0 && (
            <span className="fdir-done">
              ✓ {p.unique_questions.toLocaleString("en-IN")} done
            </span>
          )}
        </div>
      </article>
    );
  }

  return (
    <div className="fdir" data-screen="exams">
      {/* Compact Header + Search */}
      <header className="fdir-head">
        <div>
          <h1 className="fdir-title">Exam directory</h1>
          <p className="fdir-sub">
            {track === "non-technical"
              ? "MPSC General Competitive exams (Gazetted & Non-Gazetted) — switch to Technical for Engineering, Health, Agri & Law."
              : branch === "all"
                ? "MPSC Technical Competitive exams — pick your branch to hide unrelated technical papers."
                : `${branchLabel(branch)} technical exams${includeNonTechnical ? " (plus Non-Technical exams listed separately below)" : " only"} — unrelated branches hidden.`}
          </p>
        </div>

        <label className="fdir-search">
          <span className="sr-only">Search exams</span>
          <input
            id="exam-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search MCS, UDC, LDC, JE, Nurse, SI…"
          />
        </label>
      </header>

      {/* Track Switcher: Non-Technical (default) vs Technical */}
      <section aria-label="Choose exam track" className="fdir-trackbar">
        <div className="fdir-trackrow">
          <div className="fdir-seg" role="group" aria-label="Exam track">
            <button
              type="button"
              aria-pressed={track === "non-technical"}
              onClick={() => setTrack("non-technical")}
              className={`fdir-seg-btn${track === "non-technical" ? " is-on" : ""}`}
            >
              <span>Non-Technical</span>
              {!loading && nonTechDirectCount > 0 && (
                <span className="fdir-count">{nonTechDirectCount}</span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={track === "technical"}
              onClick={() => setTrack("technical")}
              className={`fdir-seg-btn${track === "technical" ? " is-on" : ""}`}
            >
              <span>Technical</span>
              {!loading && techDirectCount > 0 && (
                <span className="fdir-count">{techDirectCount}</span>
              )}
            </button>
          </div>

          {track === "technical" && (
            <button
              type="button"
              aria-pressed={includeNonTechnical}
              onClick={toggleIncludeNonTechnical}
              className={`fdir-toggle${includeNonTechnical ? " is-on" : ""}`}
            >
              <span aria-hidden="true" className="fdir-checkbox">
                {includeNonTechnical ? "✓" : ""}
              </span>
              <span>Also show Non-Technical exams</span>
            </button>
          )}
        </div>

        {/* Technical Branch Picker */}
        {track === "technical" && (
          <div
            className="fdir-branches"
            role="group"
            aria-label="Filter by technical branch"
          >
            <span className="fdir-bar-label">Branch:</span>
            <button
              type="button"
              aria-pressed={branch === "all"}
              onClick={() => setBranch("all")}
              className={`fdir-pill${branch === "all" ? " is-on" : ""}`}
            >
              <span>All Technical</span>
            </button>
            {TECHNICAL_BRANCHES.map((b) => {
              const active = branch === b.id;
              const cnt = branchCounts[b.id] || 0;
              return (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setBranch(b.id)}
                  className={`fdir-pill${active ? " is-on" : ""}`}
                >
                  <span>{b.shortLabel}</span>
                  {!loading && cnt > 0 && <span className="fdir-count">{cnt}</span>}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Quiet SSC Board Strip — does not alter MPSC catalog counts */}
      <Link
        to="/exams/ssc"
        className="fdir-ssc-strip mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-hairline bg-card px-4 py-2.5 text-xs text-secondary no-underline"
      >
        <span>
          <strong className="text-ink">Staff Selection Commission (SSC):</strong> Official schemes, negative marking rules &amp; syllabus checklists for CGL, CHSL, MTS, GD, CPO, JE &amp; Stenographer.
        </span>
        <span className="fdir-ssc-cta font-bold text-link">
          Open SSC Exam Guide →
        </span>
      </Link>

      {/* Compact Popular Quick-Jump Row (default view only) */}
      {!loading && !hasQuery && filter === "all" && page === 0 && popularExams.length > 0 && (
        <section aria-label="Popular MPSC exams" className="fdir-quick">
          <div className="fdir-bar-label">
            {track === "technical" && branch !== "all"
              ? `${branchLabel(branch)} quick jump`
              : "Popular tracks"}
          </div>
          <div className="fdir-quick-row">
            {popularExams.map((c) => {
              const targetHref = examHrefWithBranch(
                moduleHref(c),
                c.id,
                track === "technical" ? branch : null,
              );
              return (
                <Link
                  key={c.id}
                  to={targetHref}
                  onClick={() => choosePreferredExam(c.id)}
                  className="fdir-quick-link"
                >
                  <span>{examShort(c.id, c.title)}</span>
                  <span className="fdir-count">
                    {c.questions.toLocaleString("en-IN")}
                  </span>
                </Link>
              );
            })}
            {!hasMesInBank && track === "technical" && (
              <Link
                to={examHrefWithBranch("/exams/mes", "mes", branch)}
                className="fdir-quick-link"
              >
                <span>MES</span>
                <span className="fdir-count">Guide</span>
              </Link>
            )}
          </div>
        </section>
      )}

      {/* Clean Single Filter Bar */}
      <section aria-labelledby="exam-library-heading">
        <div className="fdir-filterbar">
          <div className="fdir-filter-group" role="group" aria-label="Filter exams">
            {(
              [
                ["all", "All exams", directExams.length + extraGuideCount],
                ["core", "Stage-1 Core", coreExams.length + (hasMesInBank ? 0 : 1)],
                ["gazetted", "Gazetted", gazettedExams.length + extraGuideCount],
                ["non-gazetted", "Non-Gazetted", nonGazettedExams.length],
                ["lde", "Departmental (LDE)", ldeExams.length],
                ["saved", "Saved", savedCount],
              ] as const
            ).map(([key, label, count]) => {
              const active = filter === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(key)}
                  className={`fdir-pill${active ? " is-on" : ""}`}
                >
                  <span>{label}</span>
                  {!loading && count > 0 && <span className="fdir-count">{count}</span>}
                </button>
              );
            })}
          </div>

          <h2 id="exam-library-heading" tabIndex={-1} className="fdir-results-meta scroll-mt-24">
            {loading
              ? "Loading exams…"
              : hasQuery
                ? `${shown.length} match${shown.length === 1 ? "" : "es"} for “${query.trim()}”`
                : `${shown.length} exam${shown.length === 1 ? "" : "s"}`}
          </h2>
        </div>

        {error && (
          <div role="status" className="mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
            {error}{" "}
            {catalogError ? (
              <button
                type="button"
                onClick={() => setRetry((n) => n + 1)}
                className="font-bold underline"
              >
                Retry
              </button>
            ) : (
              <button type="button" onClick={() => setError(null)} className="font-bold underline">
                Dismiss
              </button>
            )}
          </div>
        )}

        {loading && (
          <div className="fdir-grid mt-4" aria-label="Loading exams">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-[16px] border border-hairline bg-card" />
            ))}
          </div>
        )}

        {!loading && visible.length > 0 && !showSplitSections && (
          <div className="fdir-group">
            <div className="fdir-grid">{visible.map(renderCatalogCard)}</div>
          </div>
        )}

        {!loading && visible.length > 0 && showSplitSections && (
          <>
            {splitTechEntries.length > 0 && (
              <div className="fdir-group">
                <div className="fdir-group-head">
                  <h3 className="fdir-group-title">
                    {branch === "all"
                      ? "Technical MPSC exams"
                      : `${branchLabel(branch)} · Technical exams`}
                  </h3>
                  <span className="fdir-group-sub">
                    {splitTechEntries.length} matching technical {splitTechEntries.length === 1 ? "exam" : "exams"}
                  </span>
                </div>
                <div className="fdir-grid">{splitTechEntries.map(renderCatalogCard)}</div>
              </div>
            )}

            {splitNonTechEntries.length > 0 && (
              <div className="fdir-group">
                <div className="fdir-group-head">
                  <h3 className="fdir-group-title">Non-Technical &amp; General MPSC exams</h3>
                  <span className="fdir-group-sub">
                    Shown because “Also show Non-Technical exams” is checked
                  </span>
                </div>
                <div className="fdir-grid">{splitNonTechEntries.map(renderCatalogCard)}</div>
              </div>
            )}
          </>
        )}

        {!loading && !catalogError && !visible.length && (
          <div className="mt-6 rounded-[16px] border border-hairline bg-card p-8 text-center">
            <p className="text-base font-bold text-ink">
              {filter === "saved" ? "No saved exams yet" : "No matching exams"}
            </p>
            <p className="mt-1 text-sm text-secondary">
              {filter === "saved"
                ? "Click ☆ Save on any exam to keep it pinned here and on Home."
                : "Try a shorter search or switch back to All."}
            </p>
            {(filter !== "all" || hasQuery) && (
              <button
                type="button"
                onClick={() =>
                  setParams(
                    (previous) => {
                      const next = new URLSearchParams(previous);
                      next.delete("q");
                      next.delete("exam_filter");
                      next.delete("page");
                      return next;
                    },
                    { replace: true },
                  )
                }
                className="fdir-pill is-on mt-4"
              >
                Reset filters
              </button>
            )}
          </div>
        )}

        <Pagination
          page={page + 1}
          pages={pages}
          disabled={loading}
          onPageChange={goPage}
          label="Exam directory pages"
        />
      </section>
    </div>
  );
}
