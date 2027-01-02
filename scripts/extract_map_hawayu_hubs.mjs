#!/usr/bin/env node
/**
 * Extract the genuinely missing MPSC PYQ papers, curated Mizo/JAO practice sets,
 * historical UDC writing prompts, and 4-chapter Mizo Subject Study Guide from
 * sibling `india-study-map` into a clean JSON bundle for Finna ingestion.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ISM_ROOT = "/home/hruaia/workspace/projects/personal/india-study-map";
const OUT_PATH = process.argv[2] || "/tmp/map_hawayu_import.json";

function cleanText(s) {
  return String(s ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanOption(s) {
  let out = cleanText(s)
    // Strip trailing empty ballot boxes "( )" or "()" from Group-C OCR
    .replace(/\s*\(\s*\)\s*$/g, "")
    // Strip leading "(a) " / "A. " labels if present
    .replace(/^\([a-dA-D]\)\s*/, "")
    .replace(/^[A-D]\)\s*/, "")
    .trim();
  // Strip leaked OCR ballot fragment like "West ( ) D is to the right of"
  const boxLeak = out.match(/^(.+?)\s*\(\s*\)\s+[A-Z]\s+is\s+/);
  if (boxLeak) out = boxLeak[1].trim();
  return out;
}

function htmlToMarkupAndPlain(raw) {
  const s = cleanText(raw);
  const hasUnderline = /<u>[\s\S]*?<\/u>/i.test(s);
  const plain = cleanText(s.replace(/<\/?u>/gi, "").replace(/<[^>]+>/g, " "));
  const markup = hasUnderline ? s.replace(/<u>([\s\S]*?)<\/u>/gi, "__$1__").replace(/<[^>]+>/g, "") : null;
  return { plain, markup };
}

function cleanMizoStem(raw) {
  let s = cleanText(raw);
  s = s.replace(/,?\s*according to the (?:source|Mizo [a-z]+ notes|notes)\??$/i, "?");
  s = s.replace(/^According to the (?:source|Mizo [a-z]+ notes|notes),\s*/i, (m) => "");
  if (s && s[0] === s[0].toLowerCase()) s = s[0].toUpperCase() + s.slice(1);
  return s;
}

function mapGroupCTopic(t, paperTitle) {
  const k = String(t || "").toLowerCase();
  if (k === "computer") return { subject_id: "computer-science", subject_label: "Computer Science", topic_id: null, topic_label: null };
  if (k === "english") return { subject_id: "english", subject_label: "English", topic_id: null, topic_label: null };
  if (k === "reasoning") return { subject_id: "reasoning-and-aptitude", subject_label: "Reasoning and Aptitude", topic_id: null, topic_label: null };
  if (k === "math" || k === "maths" || k === "arithmetic") return { subject_id: "mathematics", subject_label: "Mathematics", topic_id: null, topic_label: null };
  if (k === "mizo") return { subject_id: "mizo", subject_label: "Mizo", topic_id: null, topic_label: null };
  if (k === "gk" || k === "gs") return { subject_id: "general-knowledge", subject_label: "General Knowledge", topic_id: null, topic_label: null };
  if (/paper-ii/i.test(paperTitle)) return { subject_id: "reasoning-and-aptitude", subject_label: "Reasoning and Aptitude", topic_id: null, topic_label: null };
  return { subject_id: "general-knowledge", subject_label: "General Knowledge", topic_id: null, topic_label: null };
}

const papers = [];
const materials = [];

// ---------------------------------------------------------------------------
// 1. Six missing Group-C / LDC / ESI papers from public/mpsc-group-c-study.html
// ---------------------------------------------------------------------------
{
  const html = fs.readFileSync(path.join(ISM_ROOT, "public/mpsc-group-c-study.html"), "utf8");
  const line = html.split("\n").find((l) => l.includes("const DATA = "));
  const data = JSON.parse(line.slice(line.indexOf("{"), line.lastIndexOf("}") + 1));

  const targetSpecs = {
    "LDC Transport Dept 2024 · Paper-I": {
      id: "intake/map_hubs/ldc-transport-2024-paper-i.json",
      exam_name: "Lower Division Clerk (LDC) under Transport Department, 2024",
      paper_number: "Paper-I",
      paper_subject: "General Knowledge & General English",
      exam_type: "Direct_NG",
      year: 2024,
      collections: ["ldc"],
    },
    "LDC Transport Dept 2024 · Paper-II": {
      id: "intake/map_hubs/ldc-transport-2024-paper-ii.json",
      exam_name: "Lower Division Clerk (LDC) under Transport Department, 2024",
      paper_number: "Paper-II",
      paper_subject: "Computer Knowledge, Simple Arithmetic & Reasoning",
      exam_type: "Direct_NG",
      year: 2024,
      collections: ["ldc"],
    },
    "LDC Accounts & Treasuries 2026 · Paper-I": {
      id: "intake/map_hubs/ldc-accounts-treasuries-2026-paper-i.json",
      exam_name: "Lower Division Clerk (LDC) under Accounts & Treasuries Department, 2026",
      paper_number: "Paper-I",
      paper_subject: "General Knowledge & General English",
      exam_type: "Direct_NG",
      year: 2026,
      collections: ["ldc"],
    },
    "LDC Accounts & Treasuries 2026 · Paper-II": {
      id: "intake/map_hubs/ldc-accounts-treasuries-2026-paper-ii.json",
      exam_name: "Lower Division Clerk (LDC) under Accounts & Treasuries Department, 2026",
      paper_number: "Paper-II",
      paper_subject: "Computer Knowledge, Simple Arithmetic & Reasoning",
      exam_type: "Direct_NG",
      year: 2026,
      collections: ["ldc"],
    },
    "ESI Transport Dept 2024 · Paper-I": {
      id: "intake/map_hubs/esi-transport-2024-paper-i.json",
      exam_name: "Enforcement Sub-Inspector (ESI) under Transport Department, 2024",
      paper_number: "Paper-I",
      paper_subject: "General Knowledge & General English",
      exam_type: "Direct_NG",
      year: 2024,
      collections: ["group-b-non-gazetted"],
    },
    "ESI Transport Dept 2024 · Paper-II": {
      id: "intake/map_hubs/esi-transport-2024-paper-ii.json",
      exam_name: "Enforcement Sub-Inspector (ESI) under Transport Department, 2024",
      paper_number: "Paper-II",
      paper_subject: "Computer Knowledge, Simple Arithmetic & Reasoning",
      exam_type: "Direct_NG",
      year: 2024,
      collections: ["group-b-non-gazetted"],
    },
  };

  const buckets = new Map();
  for (const [k, spec] of Object.entries(targetSpecs)) buckets.set(k, { ...spec, questions: [] });

  for (const q of data.qs || []) {
    const bucket = buckets.get(q.p);
    if (!bucket) continue;
    const opts = (q.o || []).map(cleanOption).filter(Boolean);
    if (opts.length < 2 || new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) continue;
    const stem = cleanText(q.q);
    if (stem.length < 4) continue;
    const ansIdx = typeof q.a === "number" && q.a >= 0 && q.a < opts.length ? q.a : null;
    const ansSrc = ansIdx === null ? "none" : q.k === 1 ? "official" : "derived";
    const cls = mapGroupCTopic(q.t, q.p);
    bucket.questions.push({
      type: "mcq",
      qnum: String(q.n ?? bucket.questions.length + 1),
      qnum_seq: Number(q.n) || bucket.questions.length + 1,
      question: stem,
      question_markup: null,
      direction: cleanText(q.in) || null,
      passage: null,
      options: opts,
      answer_index: ansIdx,
      answer_text: ansIdx !== null ? opts[ansIdx] : null,
      answer_source: ansSrc,
      explanation: null,
      ...cls,
    });
  }
  for (const b of buckets.values()) papers.push(b);
}

// ---------------------------------------------------------------------------
// 2. Two missing SAS-I 2026 papers from public/quick-practice/quick-revision/data.js
// ---------------------------------------------------------------------------
{
  const js = fs.readFileSync(path.join(ISM_ROOT, "public/quick-practice/quick-revision/data.js"), "utf8");
  const ctx = { window: {} };
  vm.runInNewContext(js, ctx);
  const qrPapers = (ctx.window.QR_DATA || ctx.QR_DATA).papers || [];
  const letterMap = { a: 0, b: 1, c: 2, d: 3 };

  for (const p of qrPapers) {
    const title = String(p.title || p.name || "");
    if (!/SAS-I/i.test(title)) continue;
    const isEnglish = /English/i.test(title);
    const spec = {
      id: isEnglish
        ? "intake/map_hubs/sas-i-2026-general-english.json"
        : "intake/map_hubs/sas-i-2026-general-knowledge.json",
      exam_name: "Subordinate Accounts Service (SAS-I), 2026",
      paper_number: isEnglish ? "Paper-I" : "Paper-II",
      paper_subject: isEnglish ? "General English" : "General Knowledge",
      exam_type: "Direct_NG",
      year: 2026,
      collections: ["group-b-non-gazetted"],
      questions: [],
    };
    for (const q of p.questions || p.qs || []) {
      const rawOpts = q.options;
      let opts = [];
      let ansIdx = null;
      if (Array.isArray(rawOpts)) {
        opts = rawOpts.map(cleanOption).filter(Boolean);
        if (typeof q.answer === "number" && q.answer >= 0 && q.answer < opts.length) ansIdx = q.answer;
      } else if (rawOpts && typeof rawOpts === "object") {
        const keys = ["a", "b", "c", "d"].filter((k) => rawOpts[k] !== undefined);
        opts = keys.map((k) => cleanOption(rawOpts[k])).filter(Boolean);
        const ansKey = String(q.answer || "").trim().toLowerCase();
        if (ansKey in letterMap && letterMap[ansKey] < opts.length) ansIdx = letterMap[ansKey];
      }
      if (opts.length < 2 || new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) continue;
      let stem = cleanText(q.q || q.question);
      if (stem.length < 4) continue;
      let markup = null;
      if (q.focus && stem.includes(q.focus)) {
        markup = stem.replace(q.focus, `__${q.focus}__`);
      }
      const rawPass = cleanText(q.passage || "");
      const isDirectionOnly = /^Directions?\b/i.test(rawPass) && rawPass.length < 320;
      const direction = isDirectionOnly ? rawPass : null;
      const passage = !isDirectionOnly && rawPass.length >= 120 ? rawPass : null;
      const subject_id = isEnglish ? "english" : "general-knowledge";
      const subject_label = isEnglish ? "English" : "General Knowledge";
      const topic_id = isEnglish && passage ? "english/comprehension" : null;
      const topic_label = isEnglish && passage ? "Reading Comprehension" : null;
      spec.questions.push({
        type: "mcq",
        qnum: String(q.n ?? spec.questions.length + 1),
        qnum_seq: Number(q.n) || spec.questions.length + 1,
        question: stem,
        question_markup: markup,
        direction,
        passage,
        options: opts,
        answer_index: ansIdx,
        answer_text: ansIdx !== null ? opts[ansIdx] : null,
        answer_source: ansIdx !== null ? "derived" : "none",
        explanation: null,
        subject_id,
        subject_label,
        topic_id,
        topic_label,
      });
    }
    papers.push(spec);
  }
}

// ---------------------------------------------------------------------------
// 3. Five missing Gazetted / Tax / DSWO / Geologist papers from mpsc-mcq-practice-hub.html
// ---------------------------------------------------------------------------
{
  const html = fs.readFileSync(path.join(ISM_ROOT, "public/quick-practice/mpsc-mcq-practice-hub.html"), "utf8");
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((x) => x[1]).sort((a, b) => b.length - a.length);
  const data = JSON.parse(scripts[0]);

  const targets = [
    {
      matchTitle: /DISTRICT SOCIAL WELFARE OFFICER \(DSWO\) - 2026/i,
      matchSec: /^General Studies 1$/i,
      id: "intake/map_hubs/dswo-2026-general-studies-i.json",
      exam_name: "District Social Welfare Officer (DSWO), 2026",
      paper_number: "Paper-I",
      paper_subject: "General Studies Paper-I",
      exam_type: "Direct",
      year: 2026,
      collections: ["group-b-gazetted"],
      subject_id: "general-studies",
      subject_label: "General Studies",
    },
    {
      matchTitle: /Inspector of Taxes under Taxation Department 2018/i,
      matchSec: /^General Studies 1$/i,
      id: "intake/map_hubs/inspector-of-taxes-2018-general-studies-i.json",
      exam_name: "Inspector of Taxes under Taxation Department, 2018",
      paper_number: "GS Paper-I",
      paper_subject: "General Studies Paper-I",
      exam_type: "Direct",
      year: 2018,
      collections: ["group-b-gazetted"],
      subject_id: "general-studies",
      subject_label: "General Studies",
    },
    {
      matchTitle: /Inspector of Taxes under Taxation Department 2018/i,
      matchSec: /^General Studies 2$/i,
      id: "intake/map_hubs/inspector-of-taxes-2018-general-studies-ii.json",
      exam_name: "Inspector of Taxes under Taxation Department, 2018",
      paper_number: "GS Paper-II",
      paper_subject: "General Studies Paper-II",
      exam_type: "Direct",
      year: 2018,
      collections: ["group-b-gazetted"],
      subject_id: "general-studies",
      subject_label: "General Studies",
    },
    {
      matchTitle: /Inspector of Taxes under Taxation Department 2016/i,
      matchSec: /^General Studies 3$/i,
      id: "intake/map_hubs/inspector-of-taxes-2016-general-studies-iii.json",
      exam_name: "Inspector of Taxes under Taxation Department, 2016",
      paper_number: "GS Paper-III",
      paper_subject: "General Studies Paper-III",
      exam_type: "Direct",
      year: 2016,
      collections: ["group-b-gazetted"],
      subject_id: "general-studies",
      subject_label: "General Studies",
    },
    {
      matchTitle: /Geologist Junior 2023 - General English Paper II/i,
      matchSec: /^General English$/i,
      id: "intake/map_hubs/geologist-junior-2023-general-english-ii.json",
      exam_name: "Geologist Junior under Geology & Mineral Resources, 2023",
      paper_number: "Paper-II",
      paper_subject: "General English Paper-II",
      exam_type: "Direct",
      year: 2023,
      collections: ["group-b-gazetted"],
      subject_id: "english",
      subject_label: "English",
    },
  ];

  for (const t of targets) {
    const p = (data.papers || []).find((x) => t.matchTitle.test(x.title || ""));
    if (!p) continue;
    const sec = (p.sections || []).find((s) => t.matchSec.test(s.subject || ""));
    if (!sec) continue;
    const spec = {
      id: t.id,
      exam_name: t.exam_name,
      paper_number: t.paper_number,
      paper_subject: t.paper_subject,
      exam_type: t.exam_type,
      year: t.year,
      collections: t.collections,
      questions: [],
    };
    for (const q of sec.questions || []) {
      const opts = (q.options || []).map((o) => cleanOption(String(o).replace(/<[^>]+>/g, ""))).filter(Boolean);
      if (opts.length < 2 || new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) continue;
      const { plain, markup } = htmlToMarkupAndPlain(q.text || q.question || q.q);
      if (plain.length < 4) continue;
      const corrArr = Array.isArray(q.correct) ? q.correct : typeof q.correct === "number" ? [q.correct] : [];
      const ansIdx = corrArr.length === 1 && corrArr[0] >= 0 && corrArr[0] < opts.length ? corrArr[0] : null;
      const ansSrc = ansIdx === null ? "none" : p.notOfficial ? "derived" : "official";
      const note = cleanText(q.note || "");
      const isDir = /^Directions?\b/i.test(note) && note.length < 400;
      const passage = !isDir && note.length >= 160 ? note : null;
      const direction = isDir ? note : null;
      const topic_id = t.subject_id === "english" && passage ? "english/comprehension" : null;
      const topic_label = t.subject_id === "english" && passage ? "Reading Comprehension" : null;
      spec.questions.push({
        type: "mcq",
        qnum: String(q.qno ?? spec.questions.length + 1),
        qnum_seq: Number(q.qno) || spec.questions.length + 1,
        question: plain,
        question_markup: markup,
        direction,
        passage,
        options: opts,
        answer_index: ansIdx,
        answer_text: ansIdx !== null ? opts[ansIdx] : null,
        answer_source: ansSrc,
        explanation: null,
        subject_id: t.subject_id,
        subject_label: t.subject_label,
        topic_id,
        topic_label,
      });
    }
    papers.push(spec);
  }
}

// ---------------------------------------------------------------------------
// 4. Mizo Subject Study Guide (4 chapters -> 4 published Finna Study Materials + 155 MCQs)
// ---------------------------------------------------------------------------
{
  const html = fs.readFileSync(path.join(ISM_ROOT, "public/mizo-subject-study/index.html"), "utf8");
  const line = html.split("\n").find((l) => l.includes("const DATA = "));
  const chapters = JSON.parse(line.slice(line.indexOf("["), line.lastIndexOf("]") + 1));

  const chapterMeta = [
    {
      id: "mizo-study-guide-culture-customs",
      title: "Mizo Culture, Customs & Heritage — Study Guide",
      tags: ["Mizo", "Mizoram", "Culture", "Study Guide"],
      subject_id: "mizo",
      subject_label: "Mizo",
    },
    {
      id: "mizo-study-guide-society-history",
      title: "Mizo Society, History & Heritage (Prelims) — Study Guide",
      tags: ["Mizo", "Mizoram", "History", "Study Guide"],
      subject_id: "mizo",
      subject_label: "Mizo",
    },
    {
      id: "mizo-study-guide-governance-land",
      title: "Governance, Politics & Land in Mizoram — Study Guide",
      tags: ["Mizoram", "Governance", "Polity", "Study Guide"],
      subject_id: "general-studies",
      subject_label: "General Studies",
    },
    {
      id: "mizo-study-guide-admin-economy-geo",
      title: "Mizoram Administration, Budget 2026-27 & Geography — Study Guide",
      tags: ["Mizoram", "Economy", "Geography", "Study Guide"],
      subject_id: "general-studies",
      subject_label: "General Studies",
    },
  ];

  const mizoMcqPaper = {
    id: "intake/map_hubs/mizo-subject-study-mcqs.json",
    exam_name: "Mizo Culture, History, Governance & Mizoram GK — Curated Study Bank",
    paper_number: "Study Bank",
    paper_subject: "Mizo & Mizoram General Studies",
    exam_type: "Compilation",
    year: 2026,
    collections: [],
    questions: [],
  };

  chapters.forEach((ch, ci) => {
    const meta = chapterMeta[ci];
    const blocks = [
      {
        id: "overview",
        type: "callout",
        text: `Structured MPSC Prelims & Mizoram Recruitment Study Guide · ${ch.summary.length} topic sections and ${(ch.mcqs || []).length} practice MCQs covering ${ch.topic || ch.title}.`,
        items: [],
        rows: [],
        url: "",
        alt: "",
        question_id: null,
      },
    ];
    (ch.summary || []).forEach((sec, si) => {
      blocks.push({
        id: `h_${si + 1}`,
        type: "heading",
        text: cleanText(sec.heading),
        items: [],
        rows: [],
        url: "",
        alt: "",
        question_id: null,
      });
      const pts = (sec.points || [])
        .map((p) => cleanText(p).replace(/,?\s*according to the source\.?/gi, ".").replace(/^According to the source,\s*/i, ""))
        .filter(Boolean)
        .slice(0, 50);
      if (pts.length) {
        blocks.push({
          id: `l_${si + 1}`,
          type: "list",
          text: "",
          items: pts.map((pt) => (pt.length > 980 ? pt.slice(0, 977) + "..." : pt)),
          rows: [],
          url: "",
          alt: "",
          question_id: null,
        });
      }
    });

    materials.push({
      id: meta.id,
      title: meta.title,
      summary: `Complete MPSC study notes covering ${ch.topic || ch.title} (${ch.summary.length} structured sections).`,
      tags: meta.tags,
      subject_id: meta.subject_id,
      blocks: blocks.slice(0, 78),
    });

    for (const q of ch.mcqs || []) {
      const opts = (q.options || []).map(cleanOption).filter(Boolean);
      if (opts.length < 2 || new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) continue;
      const stem = cleanMizoStem(q.q || q.question);
      if (stem.length < 8) continue;
      const ansIdx = typeof q.answer === "number" && q.answer >= 0 && q.answer < opts.length ? q.answer : null;
      const expl = cleanText(q.explanation || "")
        .replace(/^The source (?:says|places|notes|values|explains) /i, "Standard Mizoram syllabus notes state ")
        .replace(/according to the source/gi, "in Mizoram syllabus notes");
      mizoMcqPaper.questions.push({
        type: "mcq",
        qnum: String(mizoMcqPaper.questions.length + 1),
        qnum_seq: mizoMcqPaper.questions.length + 1,
        question: stem,
        question_markup: null,
        direction: null,
        passage: null,
        options: opts,
        answer_index: ansIdx,
        answer_text: ansIdx !== null ? opts[ansIdx] : null,
        answer_source: ansIdx !== null ? "derived" : "none",
        explanation: expl || null,
        subject_id: meta.subject_id,
        subject_label: meta.subject_label,
        topic_id: null,
        topic_label: null,
      });
    }
  });
  papers.push(mizoMcqPaper);
}

// ---------------------------------------------------------------------------
// 5. JAO Paper-2 Curated GK MCQs from public/quick-practice/jao-paper2-gk.html
// ---------------------------------------------------------------------------
{
  const html = fs.readFileSync(path.join(ISM_ROOT, "public/quick-practice/jao-paper2-gk.html"), "utf8");
  const m = html.match(/const\s+QS\s*=\s*(\[[\s\S]*?\]);/);
  const qs = vm.runInNewContext("(" + m[1] + ")");
  const jaoPaper = {
    id: "intake/map_hubs/jao-paper2-gk-curated.json",
    exam_name: "Junior Accounts Officer (JAO) Paper-II — GK & Current Affairs Compilation",
    paper_number: "Paper-II GK",
    paper_subject: "General Knowledge & Current Affairs",
    exam_type: "Compilation",
    year: 2025,
    collections: ["junior-accounts-officer"],
    questions: [],
  };
  for (const q of qs) {
    const opts = (q.opts || q.o || q.options || []).map(cleanOption).filter(Boolean);
    if (opts.length < 2 || new Set(opts.map((x) => x.toLowerCase())).size !== opts.length) continue;
    const stem = cleanText(q.q || q.question);
    if (stem.length < 8) continue;
    const rawAns = typeof q.correct === "number" ? q.correct : typeof q.a === "number" ? q.a : null;
    const ansIdx = rawAns !== null && rawAns >= 0 && rawAns < opts.length ? rawAns : null;
    jaoPaper.questions.push({
      type: "mcq",
      qnum: String(q.n ?? q.id ?? jaoPaper.questions.length + 1),
      qnum_seq: Number(q.n ?? q.id) || jaoPaper.questions.length + 1,
      question: stem,
      question_markup: null,
      direction: null,
      passage: null,
      options: opts,
      answer_index: ansIdx,
      answer_text: ansIdx !== null ? opts[ansIdx] : null,
      answer_source: ansIdx !== null ? "derived" : "none",
      explanation: cleanText(q.bg || q.e || q.explanation || "") || null,
      subject_id: "general-knowledge",
      subject_label: "General Knowledge",
      topic_id: null,
      topic_label: null,
    });
  }
  papers.push(jaoPaper);
}

// ---------------------------------------------------------------------------
// 6. Historical 2014-2018 UDC Essay / Writing Prompts from mpsc-udc-ldc.ts
// ---------------------------------------------------------------------------
{
  const ts = fs.readFileSync(path.join(ISM_ROOT, "src/data/banks/mpsc-udc-ldc.ts"), "utf8");
  const essayPapers = {
    "mpsc-udc-cooperation-2016-paper-1": {
      id: "intake/map_hubs/udc-cooperation-2016-paper-i-writing.json",
      exam_name: "Upper Division Clerk (UDC) under Cooperation Department, 2016",
      paper_number: "Paper-I (Part-A Writing)",
      paper_subject: "General English — Conventional Writing",
      exam_type: "Direct_NG",
      year: 2016,
      collections: ["udc"],
      questions: [],
    },
    "mpsc-udc-health-coop-2014-paper-1": {
      id: "intake/map_hubs/udc-health-coop-2014-paper-i-writing.json",
      exam_name: "Upper Division Clerk (UDC) under Health & Cooperation Department, 2014",
      paper_number: "Paper-I (Part-A Writing)",
      paper_subject: "General English — Conventional Writing",
      exam_type: "Direct_NG",
      year: 2014,
      collections: ["udc"],
      questions: [],
    },
    "mpsc-udc-efcc-2018-paper-1": {
      id: "intake/map_hubs/udc-efcc-2018-paper-i-writing.json",
      exam_name: "Upper Division Clerk (UDC) under EF&CC Department, 2018",
      paper_number: "Paper-I (Part-A Writing)",
      paper_subject: "General English — Conventional Writing",
      exam_type: "Direct_NG",
      year: 2018,
      collections: ["udc"],
      questions: [],
    },
  };

  const blocks = ts.split(/\n  \{/);
  for (const b of blocks) {
    const pm = b.match(/(?:"paperId"|paperId)\s*:\s*(['"])([^'"]+)\1/);
    if (!pm || !(pm[2] in essayPapers)) continue;
    const isDesc = /(?:"type"|type)\s*:\s*['"]descriptive['"]/i.test(b) || !/(?:"options"|options)\s*:\s*\[[^\]]+\]/.test(b);
    if (!isDesc) continue;
    const qm = b.match(/(?:"question"|question)\s*:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
    if (!qm) continue;
    let stem = "";
    try {
      stem = qm[1].startsWith('"') ? JSON.parse(qm[1]) : vm.runInNewContext(qm[1]);
    } catch {
      continue;
    }
    stem = cleanText(stem);
    if (stem.length < 15) continue;
    let essay_kind = "essay";
    if (/pr[eé]cis/i.test(stem)) essay_kind = "precis";
    else if (/\bletter\b|\bapplication\b|\bdraft\b/i.test(stem)) essay_kind = "letter";
    else if (/comprehension|read the (?:following )?passage/i.test(stem)) essay_kind = "comprehension";
    const bucket = essayPapers[pm[2]];
    bucket.questions.push({
      type: "descriptive",
      essay_kind,
      written_kind: "composition",
      qnum: String(bucket.questions.length + 1),
      qnum_seq: bucket.questions.length + 1,
      question: stem,
      question_markup: null,
      direction: null,
      passage: null,
      options: [],
      answer_index: null,
      answer_text: null,
      answer_source: "none",
      explanation: null,
      subject_id: "english",
      subject_label: "English",
      topic_id: "english/composition",
      topic_label: "Composition",
    });
  }
  for (const ep of Object.values(essayPapers)) {
    if (ep.questions.length > 0) papers.push(ep);
  }
}

const payload = {
  generated_at: new Date().toISOString(),
  papers,
  materials,
};
fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2), "utf8");

console.log(`Wrote ${OUT_PATH}`);
console.log(`Papers: ${papers.length} | Total Questions: ${papers.reduce((a, p) => a + p.questions.length, 0)}`);
for (const p of papers) {
  const off = p.questions.filter((q) => q.answer_source === "official").length;
  const der = p.questions.filter((q) => q.answer_source === "derived").length;
  const desc = p.questions.filter((q) => q.type === "descriptive").length;
  console.log(`  - ${p.id}: ${p.questions.length} Qs (official=${off}, derived=${der}, desc=${desc}) -> [${p.collections.join(",")}]`);
}
console.log(`Materials (Mizo Study Guides): ${materials.length}`);
for (const m of materials) {
  console.log(`  - ${m.id}: "${m.title}" (${m.blocks.length} blocks)`);
}
