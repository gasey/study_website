#!/usr/bin/env node
/**
 * Extract safe, original & public-domain study resources from legacy
 * `india-study-map` into a clean Finna import bundle:
 *
 * Practice Papers (exam_type = 'Compilation', exam_scope_id = 'mizoram-recruitment'):
 *   1. Mizoram Statistical Handbook 2024 (176 Qs: 169 MCQs + 7 descriptive)
 *   2. Indian Polity Concept & Codex Drill Bank (130 MCQs)
 *   3. NCERT Indian History Practice Bank (80 MCQs)
 *   4. English Grammar, Tenses & Voice Practice Bank (476 MCQs)
 *   5. MPSC Past Essay & Writing Prompts Archive (114 prompts, deduped on ingest)
 *
 * Study Guides (for Finna `/materials`, validated against Content Studio Document):
 *   - 11 Subject Concept & Exam-Trap Primers (covering all 15 primers-*.json)
 *   - 4 Everyday Science Guides (Physics, Chemistry, Biology & Health, Earth & Space)
 *   - 1 Indian Polity Complete Reference Guide (21 chapters)
 *   - 1 English Tenses & Active/Passive Voice Reference Guide
 *   - 1 DBMS Normal Forms & Normalization Complete Guide
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const SRC = "/home/hruaia/workspace/projects/personal/india-study-map";
const OUT = process.argv[2] || "/tmp/safe_study_resources.json";

function decodeEntities(s) {
  return String(s || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&rarr;/gi, "→")
    .replace(/&larr;/gi, "←")
    .replace(/&harr;/gi, "↔")
    .replace(/&times;/gi, "×")
    .replace(/&divide;/gi, "÷")
    .replace(/&le;/gi, "≤")
    .replace(/&ge;/gi, "≥")
    .replace(/&ne;/gi, "≠")
    .replace(/&deg;/gi, "°")
    .replace(/&plusmn;/gi, "±")
    .replace(/&empty;/gi, "∅")
    .replace(/&uarr;/gi, "↑")
    .replace(/&darr;/gi, "↓")
    .replace(/&isin;/gi, "∈")
    .replace(/&sube;/gi, "⊆")
    .replace(/&cup;/gi, "∪")
    .replace(/&cap;/gi, "∩")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function cleanText(raw) {
  if (!raw) return "";
  let s = String(raw);
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n");
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  s = s.replace(/\r/g, "");
  s = s.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n");
  s = s.replace(/\n{3,}/g, "\n\n");
  s = s.replace(/[ \t]{2,}/g, " ");
  return s.trim();
}

function clamp(s, maxLen) {
  const t = cleanText(s);
  if (t.length <= maxLen) return t;
  return t.slice(0, maxLen - 1).trimEnd() + "…";
}

function normKey(s) {
  return cleanText(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function parseTsArrayExport(filePath, exportName) {
  const raw = fs.readFileSync(filePath, "utf8");
  const re = new RegExp(
    `export\\s+const\\s+${exportName}\\s*(?::[^=]+)?=\\s*\\[`,
  );
  const m = re.exec(raw);
  if (!m) throw new Error(`Export ${exportName} not found in ${filePath}`);
  const start = m.index + m[0].length - 1;
  let depth = 0;
  let inStr = null;
  let esc = false;
  let end = -1;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inStr) {
      if (esc) {
        esc = false;
      } else if (ch === "\\") {
        esc = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
    } else if (ch === "/" && raw[i + 1] === "/") {
      const nl = raw.indexOf("\n", i);
      i = nl === -1 ? raw.length : nl;
    } else if (ch === "/" && raw[i + 1] === "*") {
      const cl = raw.indexOf("*/", i + 2);
      i = cl === -1 ? raw.length : cl + 1;
    } else if (ch === "[") {
      depth++;
    } else if (ch === "]") {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  if (end === -1) throw new Error(`Unclosed array for ${exportName}`);
  const expr = raw.slice(start, end);
  const sb = {};
  return vm.runInNewContext(`(${expr})`, sb);
}

// ============================================================
// 1. PRACTICE PAPERS
// ============================================================
const papers = [];

// 1A. Mizoram Statistical Handbook 2024
{
  const arr = parseTsArrayExport(
    path.join(SRC, "src/data/banks/mizoram-statistical-handbook-2024.ts"),
    "mizoramStatHandbook2024Questions",
  );
  const questions = [];
  let seq = 0;
  for (const q of arr) {
    seq++;
    const stem = cleanText(q.question);
    if (!stem) continue;
    const isMcq = Array.isArray(q.options) && q.options.length >= 2;
    if (isMcq) {
      const opts = q.options.map(cleanText).filter(Boolean);
      const ansIdx =
        typeof q.answerIndex === "number" && q.answerIndex >= 0 && q.answerIndex < opts.length
          ? q.answerIndex
          : null;
      questions.push({
        type: "mcq",
        qnum: String(seq),
        qnum_seq: seq,
        question: stem,
        options: opts,
        answer_index: ansIdx,
        answer_text: ansIdx !== null ? opts[ansIdx] : null,
        answer_source: ansIdx !== null ? "derived" : "none",
        explanation: cleanText(q.explanation) || null,
        subject_id: "mizo",
        subject_label: "Mizo",
        topic_id: "mizo/geography-and-economy",
        topic_label: "Mizoram Geography, Economy & Polity",
      });
    } else {
      questions.push({
        type: "descriptive",
        qnum: String(seq),
        qnum_seq: seq,
        question: stem,
        options: [],
        answer_index: null,
        answer_text: null,
        answer_source: "none",
        explanation: cleanText(q.explanation) || null,
        written_kind: "composition",
        essay_kind: "essay",
        subject_id: "mizo",
        subject_label: "Mizo",
        topic_id: "mizo/geography-and-economy",
        topic_label: "Mizoram Geography, Economy & Polity",
      });
    }
  }
  papers.push({
    id: "mshb-2024-statistical-handbook",
    exam_type: "Compilation",
    exam_name: "Mizoram Statistical Handbook 2024 — Practice Bank",
    paper_number: "Handbook 2024",
    paper_subject: "Mizoram Geography, Economy & Statistics",
    year: 2025,
    collections: [],
    questions,
  });
}

// 1B. Indian Polity Concept & Codex Drill Bank
{
  const arr = parseTsArrayExport(
    path.join(SRC, "src/data/banks/polity-codex.ts"),
    "polityCodexBank",
  );
  const questions = [];
  let seq = 0;
  for (const q of arr) {
    seq++;
    const stem = cleanText(q.question);
    const opts = (q.options || []).map(cleanText).filter(Boolean);
    if (!stem || opts.length < 2) continue;
    const ansIdx =
      typeof q.answerIndex === "number" && q.answerIndex >= 0 && q.answerIndex < opts.length
        ? q.answerIndex
        : null;
    questions.push({
      type: "mcq",
      qnum: String(seq),
      qnum_seq: seq,
      question: stem,
      options: opts,
      answer_index: ansIdx,
      answer_text: ansIdx !== null ? opts[ansIdx] : null,
      answer_source: ansIdx !== null ? "derived" : "none",
      explanation: cleanText(q.explanation) || null,
      subject_id: "general-studies",
      subject_label: "General Studies",
      topic_id: "general-studies/indian-polity",
      topic_label: "Indian Polity",
    });
  }
  papers.push({
    id: "polity-codex-reference-bank",
    exam_type: "Compilation",
    exam_name: "Indian Polity Complete Reference — Drill Bank",
    paper_number: "Polity Bank",
    paper_subject: "Indian Polity",
    year: 2026,
    collections: [],
    questions,
  });
}

// 1C. NCERT Indian History Practice Bank
{
  const arr = JSON.parse(
    fs.readFileSync(path.join(SRC, "public/ncert-history/questions.json"), "utf8"),
  );
  const questions = [];
  let seq = 0;
  for (const q of arr) {
    seq++;
    const stem = cleanText(q.prompt || q.question);
    const opts = (q.options || []).map(cleanText).filter(Boolean);
    if (!stem || opts.length < 2) continue;
    const ansIdx =
      typeof q.answerIndex === "number" && q.answerIndex >= 0 && q.answerIndex < opts.length
        ? q.answerIndex
        : null;
    questions.push({
      type: "mcq",
      qnum: String(seq),
      qnum_seq: seq,
      question: stem,
      options: opts,
      answer_index: ansIdx,
      answer_text: ansIdx !== null ? opts[ansIdx] : null,
      answer_source: ansIdx !== null ? "derived" : "none",
      explanation: cleanText(q.explanation) || null,
      subject_id: "general-studies",
      subject_label: "General Studies",
      topic_id: "general-studies/indian-history",
      topic_label: "Indian History",
    });
  }
  papers.push({
    id: "ncert-history-mcq-bank",
    exam_type: "Compilation",
    exam_name: "NCERT Indian History — Foundation Practice Bank",
    paper_number: "NCERT History",
    paper_subject: "Indian History",
    year: 2026,
    collections: [],
    questions,
  });
}

// 1D. English Grammar, Tenses & Voice Practice Bank
let tvData = null;
{
  const tv = fs.readFileSync(
    path.join(SRC, "public/quick-practice/tenses-and-voice.html"),
    "utf8",
  );
  const script = (tv.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || "";
  const idx = script.search(/\n(function\s+|document\.|const\s+KEYS)/);
  const sb = {};
  vm.runInNewContext(
    script.slice(0, idx) +
      "\nthis.__out = { TENSES, VOICE_TABLE, EXERCISES, MOCK_SECTIONS, BANK, DEEPDIVE_QUIZZES };",
    sb,
  );
  tvData = sb.__out;

  const rawMcqs = [];
  for (const item of tvData.EXERCISES || []) {
    rawMcqs.push({ ...item, sub: item.topic || "Tenses & Voice" });
  }
  for (const sec of tvData.MOCK_SECTIONS || []) {
    for (const item of sec.items || []) {
      rawMcqs.push({ ...item, sub: sec.title || "Grammar Drill" });
    }
  }
  for (const [cat, items] of Object.entries(tvData.DEEPDIVE_QUIZZES || {})) {
    for (const item of items || []) {
      rawMcqs.push({ ...item, sub: cat });
    }
  }

  const seen = new Set();
  const questions = [];
  let seq = 0;
  for (const q of rawMcqs) {
    const stem = cleanText(q.stem || q.question);
    const opts = (q.opts || q.options || []).map(cleanText).filter(Boolean);
    if (!stem || opts.length < 2) continue;
    const sig = normKey(stem) + "|" + [...opts].map(normKey).sort().join(",");
    if (seen.has(sig)) continue;
    seen.add(sig);
    seq++;
    const ansIdx =
      typeof q.answer === "number" && q.answer >= 0 && q.answer < opts.length
        ? q.answer
        : null;
    questions.push({
      type: "mcq",
      qnum: String(seq),
      qnum_seq: seq,
      question: stem,
      options: opts,
      answer_index: ansIdx,
      answer_text: ansIdx !== null ? opts[ansIdx] : null,
      answer_source: ansIdx !== null ? "derived" : "none",
      explanation: cleanText(q.explain || q.explanation) || null,
      subject_id: "english",
      subject_label: "English",
      topic_id: "english/grammar",
      topic_label: "Grammar",
    });
  }
  papers.push({
    id: "english-tenses-voice-grammar-bank",
    exam_type: "Compilation",
    exam_name: "English Grammar, Tenses & Voice — Complete Drill Bank",
    paper_number: "Grammar Bank",
    paper_subject: "English Grammar",
    year: 2026,
    collections: [],
    questions,
  });
}

// 1E. MPSC Past Essay & Writing Prompts Archive
{
  const arr = JSON.parse(
    fs.readFileSync(path.join(SRC, "src/data/banks/mpsc-essay-topics.json"), "utf8"),
  );
  const seen = new Set();
  const questions = [];
  let seq = 0;
  for (const item of arr) {
    const stem = cleanText(item.question);
    if (!stem || stem.length < 20) continue;
    const k = normKey(stem);
    if (seen.has(k)) continue;
    seen.add(k);
    seq++;
    const lower = stem.toLowerCase();
    let kind = "essay";
    if (/\bprecis\b|\bprécis\b/.test(lower) && !/\bessay\b/.test(lower)) {
      kind = "precis";
    } else if (
      /\b(write a letter|application to|formal letter|informal letter|draft a letter|letter to the editor)\b/.test(
        lower,
      ) &&
      !/\bessay\b/.test(lower)
    ) {
      kind = "letter";
    }
    const meta = [item.exam, item.year].filter(Boolean).join(" ");
    const direction = meta ? `MPSC Past Paper (${meta})` : null;
    questions.push({
      type: "descriptive",
      qnum: String(seq),
      qnum_seq: seq,
      question: stem,
      direction,
      options: [],
      answer_index: null,
      answer_text: null,
      answer_source: "none",
      explanation: null,
      written_kind: "composition",
      essay_kind: kind,
      subject_id: "english",
      subject_label: "English",
      topic_id: "english/writing",
      topic_label: "Writing & Composition",
    });
  }
  papers.push({
    id: "mpsc-past-essay-writing-prompts",
    exam_type: "Compilation",
    exam_name: "MPSC Past Essay & Writing Prompts Archive",
    paper_number: "Essay Archive",
    paper_subject: "General English · Writing",
    year: 2026,
    collections: [],
    questions,
  });
}

// ============================================================
// 2. STUDY GUIDES FOR FINNA `/materials`
// ============================================================
const materials = [];

function buildPrimerGuide({ id, title, summary, subject_id, tags, files, slice }) {
  let entries = [];
  for (const f of files) {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(SRC, "src/data/banks", f), "utf8"),
    );
    entries.push(...parsed);
  }
  if (slice) entries = entries.slice(slice[0], slice[1]);

  const blocks = [];
  let bi = 0;
  const nextId = (p) => `${p}_${++bi}`;

  for (const e of entries) {
    const subtopic = clamp(e.subtopic || "Topic", 200);
    const priority = e.priority ? ` [${String(e.priority).toUpperCase()}]` : "";
    blocks.push({
      id: nextId("h"),
      type: "heading",
      text: `${subtopic}${priority}`,
    });

    const parts = [];
    const primer = cleanText(e.primer);
    if (primer) parts.push(primer);
    const analogy = cleanText(e.analogy);
    if (analogy) parts.push(`Mental model: ${analogy}`);
    if (parts.length) {
      blocks.push({
        id: nextId("p"),
        type: "paragraph",
        text: clamp(parts.join("\n\n"), 11500),
      });
    }

    const listItems = [];
    for (const f of e.formulae || []) {
      const t = clamp(f, 950);
      if (t) listItems.push(`Key fact / rule: ${t}`);
    }
    for (const tr of e.traps || []) {
      const t = clamp(tr, 950);
      if (t) listItems.push(`Exam trap: ${t}`);
    }
    if (listItems.length) {
      blocks.push({
        id: nextId("l"),
        type: "list",
        items: listItems.slice(0, 48),
      });
    }
  }

  if (blocks.length > 80) {
    throw new Error(`Material ${id} exceeded 80 blocks (${blocks.length})`);
  }

  materials.push({
    id,
    title: clamp(title, 180),
    summary: clamp(summary, 580),
    subject_id,
    tags: tags.slice(0, 8),
    blocks,
  });
}

// 11 Subject Primers covering all 15 primers-*.json
buildPrimerGuide({
  id: "primer-english-grammar-sentence",
  title: "English Grammar & Sentence Structure Primer",
  summary:
    "Core MPSC & SSC English grammar concepts, active/passive voice, tense agreement, connectors, and sentence transformation traps with quick mental models.",
  subject_id: "english",
  tags: ["english", "grammar", "sentence-structure", "primer", "mpsc", "ssc"],
  files: ["primers-eng-grammar.json", "primers-eng-sentence.json"],
});

buildPrimerGuide({
  id: "primer-english-usage-comprehension",
  title: "English Usage, Vocabulary & Reading Comprehension Primer",
  summary:
    "High-yield English usage, idioms, phrasal verbs, précis/comprehension strategies, and common option traps across MPSC and SSC papers.",
  subject_id: "english",
  tags: ["english", "vocabulary", "comprehension", "primer", "mpsc", "ssc"],
  files: ["primers-english.json", "primers-eng-comprehension.json"],
});

buildPrimerGuide({
  id: "primer-indian-history-concepts",
  title: "Indian History Core Concepts & Exam Traps Primer",
  summary:
    "Ancient, medieval, and modern Indian history frameworks — major dynasties, socio-religious movements, freedom struggle milestones, and frequent chronology traps.",
  subject_id: "general-studies",
  tags: ["history", "indian-history", "general-studies", "primer", "mpsc", "ssc"],
  files: ["primers-history.json"],
});

buildPrimerGuide({
  id: "primer-indian-polity-concepts",
  title: "Indian Polity & Governance Core Concepts Primer",
  summary:
    "Constitutional structure, fundamental rights, Parliament, judiciary, federalism, and Sixth Schedule essentials distilled with exam traps.",
  subject_id: "general-studies",
  tags: ["polity", "constitution", "general-studies", "primer", "mpsc", "ssc"],
  files: ["primers-polity.json"],
});

buildPrimerGuide({
  id: "primer-geography-concepts",
  title: "Indian & World Geography Concepts Primer",
  summary:
    "Physiography, monsoon dynamics, river basins, soils, natural vegetation, and resource geography concepts tailored for MPSC Prelims and Group B exams.",
  subject_id: "general-studies",
  tags: ["geography", "general-studies", "primer", "mpsc", "ssc"],
  files: ["primers-geography.json", "primers-gs2-geography.json"],
});

buildPrimerGuide({
  id: "primer-indian-economy-concepts",
  title: "Indian Economy & Development Concepts Primer",
  summary:
    "National income, fiscal & monetary policy, inflation, banking, balance of payments, and planning frameworks explained with clear analogies and exam traps.",
  subject_id: "general-studies",
  tags: ["economy", "general-studies", "primer", "mpsc", "ssc"],
  files: ["primers-economy.json", "primers-gs2-economy.json"],
});

buildPrimerGuide({
  id: "primer-economy-high-yield-traps",
  title: "Indian Economy High-Yield Exam Concepts & Traps",
  summary:
    "Twenty-one recurring Indian Economy concepts drawn from past competitive examinations — RBI instruments, taxation, poverty indices, WTO, and public finance.",
  subject_id: "general-studies",
  tags: ["economy", "pyq-concepts", "general-studies", "primer", "mpsc"],
  files: ["primers-economy-old-pyq.json"],
});

buildPrimerGuide({
  id: "primer-current-affairs-institutions",
  title: "Current Events, Schemes & National Institutions Primer",
  summary:
    "Structured frameworks for tracking Indian constitutional bodies, flagship government schemes, international summits, and national awards.",
  subject_id: "general-studies",
  tags: ["current-affairs", "schemes", "institutions", "general-studies", "primer"],
  files: ["primers-gs1-current.json"],
});

buildPrimerGuide({
  id: "primer-mizoram-gs-concepts",
  title: "Mizoram History, Polity, Society & Economy Primer",
  summary:
    "Sixteen core Mizoram General Studies concepts covering traditional society, Lushai Hills administration, Peace Accord, geography, and state economy.",
  subject_id: "mizo",
  tags: ["mizoram", "mizo", "mpsc", "primer", "state-gk"],
  files: ["primers-mizoram.json", "primers-mizoram-pyq.json"],
});

buildPrimerGuide({
  id: "primer-aptitude-reasoning-shortcuts",
  title: "Quantitative Aptitude & Reasoning Shortcuts Primer",
  summary:
    "Ten high-frequency arithmetic and logical reasoning topics — percentages, ratios, time & work, permutations, syllogisms, and coding shortcuts.",
  subject_id: "reasoning-and-aptitude",
  tags: ["aptitude", "reasoning", "maths", "shortcuts", "primer", "mpsc", "ssc"],
  files: ["primers-aptitude.json"],
});

// 4 Everyday Science Guides from science-guide.json (75 subtopics split cleanly)
buildPrimerGuide({
  id: "guide-everyday-science-physics",
  title: "Everyday Science Study Guide — Physics",
  summary:
    "Mechanics, work & energy, waves, optics, electricity, magnetism, and simple machines with clear everyday analogies, formulas, and exam traps.",
  subject_id: "science",
  tags: ["science", "physics", "general-science", "guide", "mpsc", "ssc"],
  files: ["science-guide.json"],
  slice: [0, 18],
});

buildPrimerGuide({
  id: "guide-everyday-science-chemistry",
  title: "Everyday Science Study Guide — Chemistry",
  summary:
    "Atomic structure, periodic trends, bonding, reactions, acids & bases, redox, corrosion, hydrocarbons, and mixtures explained for General Science exams.",
  subject_id: "science",
  tags: ["science", "chemistry", "general-science", "guide", "mpsc", "ssc"],
  files: ["science-guide.json"],
  slice: [18, 35],
});

buildPrimerGuide({
  id: "guide-everyday-science-biology",
  title: "Everyday Science Study Guide — Biology & Human Health",
  summary:
    "Cell biology, genetics, evolution, photosynthesis, respiration, human organ systems, immunity, and disease control for MPSC and SSC General Science.",
  subject_id: "science",
  tags: ["science", "biology", "health", "general-science", "guide", "mpsc", "ssc"],
  files: ["science-guide.json"],
  slice: [35, 57],
});

buildPrimerGuide({
  id: "guide-everyday-science-earth-space",
  title: "Everyday Science Study Guide — Earth, Atmosphere & Space",
  summary:
    "Plate tectonics, earthquakes, rocks, atmosphere, climate patterns, renewable resources, solar system, and space exploration essentials.",
  subject_id: "science",
  tags: ["science", "earth-science", "space", "environment", "guide", "mpsc", "ssc"],
  files: ["science-guide.json"],
  slice: [57, 75],
});

// 15. Indian Polity Complete Reference Guide (21 chapters from codex/index.html)
{
  const codexHtml = fs.readFileSync(path.join(SRC, "public/codex/index.html"), "utf8");
  const sc = (codexHtml.match(/<script>([\s\S]*?)<\/script>/) || [])[1] || "";
  const idx = sc.search(/\nconst KEYS=/);
  const sb = {};
  vm.runInNewContext(sc.slice(0, idx) + "\nthis.__out = { TOPICS, STUDY };", sb);
  const topicMap = new Map(sb.__out.TOPICS.map((t) => [t.id, t]));
  const blocks = [];
  let bi = 0;
  const nextId = (p) => `${p}_${++bi}`;

  blocks.push({
    id: nextId("c"),
    type: "callout",
    text: "Complete 21-chapter Indian Polity quick-revision reference covering constitutional history, fundamental rights, Parliament, executive, judiciary, centre-state relations, local self-government, and constitutional bodies.",
  });

  for (const ch of sb.__out.STUDY) {
    const meta = topicMap.get(ch.topic) || { label: ch.topic, tag: "" };
    const tagPart = meta.tag ? ` (${meta.tag})` : "";
    blocks.push({
      id: nextId("h"),
      type: "heading",
      text: clamp(`${meta.label}${tagPart}`, 200),
    });
    const pts = (ch.points || []).map((p) => clamp(p, 950)).filter(Boolean);
    if (pts.length) {
      blocks.push({
        id: nextId("l"),
        type: "list",
        items: pts.slice(0, 48),
      });
    }
    if (ch.table && Array.isArray(ch.table.headers) && Array.isArray(ch.table.rows)) {
      const colCount = Math.min(ch.table.headers.length, 8);
      const rows = [
        ch.table.headers.slice(0, colCount).map((c) => clamp(c, 450)),
        ...ch.table.rows
          .slice(0, 28)
          .map((r) => {
            const cells = r.slice(0, colCount).map((c) => clamp(c, 450));
            while (cells.length < colCount) cells.push("—");
            return cells;
          }),
      ];
      if (rows.length >= 2 && colCount >= 2 && blocks.length < 78) {
        blocks.push({
          id: nextId("t"),
          type: "table",
          rows,
        });
      }
    }
  }

  materials.push({
    id: "guide-indian-polity-complete-reference",
    title: "Indian Polity Complete Reference Guide (21 Chapters)",
    summary:
      "Concise 21-chapter constitutional reference covering colonial statutes, Making of the Constitution, Fundamental Rights, DPSPs, Parliament, Judiciary, Federalism, Panchayati Raj, Sixth Schedule, and Constitutional Bodies.",
    subject_id: "general-studies",
    tags: ["polity", "constitution", "reference", "guide", "mpsc", "ssc"],
    blocks: blocks.slice(0, 80),
  });
}

// 16. English Tenses & Active/Passive Voice Reference Guide
{
  const blocks = [];
  let bi = 0;
  const nextId = (p) => `${p}_${++bi}`;

  blocks.push({
    id: nextId("c"),
    type: "callout",
    text: "Complete English Tenses and Active-to-Passive Voice reference for MPSC & SSC English papers: formulas, signal words, usage rules, transformation tables, and quick-revision drill keys.",
  });

  blocks.push({
    id: nextId("h"),
    type: "heading",
    text: "All 12 English Tenses — Formula, Usage & Signal Words",
  });

  const tenseRows = [["Tense", "Formula", "Primary Use", "Example"]];
  for (const t of tvData.TENSES || []) {
    tenseRows.push([
      clamp(t.name, 200),
      clamp(t.formula, 250),
      clamp(t.use, 350),
      clamp(t.ex, 250),
    ]);
  }
  blocks.push({ id: nextId("t"), type: "table", rows: tenseRows.slice(0, 30) });

  const signalItems = (tvData.TENSES || []).map((t) => {
    const sigs = (t.signals || []).join(", ");
    const neg = t.neg ? ` | Neg: ${t.neg}` : "";
    return clamp(`${t.name}: signals [${sigs}]${neg}`, 950);
  });
  blocks.push({
    id: nextId("h"),
    type: "heading",
    text: "Tense Signal Words & Negative Forms",
  });
  blocks.push({ id: nextId("l"), type: "list", items: signalItems });

  blocks.push({
    id: nextId("h"),
    type: "heading",
    text: "Active to Passive Voice Conversion Table",
  });
  const voiceRows = [["Tense", "Active Voice", "Passive Voice"]];
  for (const r of tvData.VOICE_TABLE || []) {
    voiceRows.push([clamp(r[0], 200), clamp(r[1], 350), clamp(r[2], 350)]);
  }
  blocks.push({ id: nextId("t"), type: "table", rows: voiceRows.slice(0, 30) });

  // Group the 184 BANK quick drills by category (max ~6 categories)
  const byCat = new Map();
  for (const b of tvData.BANK || []) {
    const cat = cleanText(b.cat) || "General Grammar";
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat).push(clamp(`${cleanText(b.q)} → ${cleanText(b.a)}`, 950));
  }
  for (const [cat, items] of byCat.entries()) {
    if (blocks.length >= 76) break;
    blocks.push({ id: nextId("h"), type: "heading", text: `Quick Drill Key: ${cat}` });
    blocks.push({ id: nextId("l"), type: "list", items: items.slice(0, 50) });
  }

  materials.push({
    id: "guide-english-tenses-and-voice",
    title: "English Tenses & Active/Passive Voice Reference Guide",
    summary:
      "All 12 English tenses with formulas, signal words, active-to-passive voice conversion tables, and categorized quick-revision grammar drills.",
    subject_id: "english",
    tags: ["english", "tenses", "voice", "grammar", "guide", "mpsc", "ssc"],
    blocks,
  });
}

// 17. DBMS Normal Forms & Normalization Complete Guide (Computer Science)
{
  const html = fs.readFileSync(
    path.join(SRC, "public/dbms-normalization/index.html"),
    "utf8",
  );
  // Extract main content sections cleanly
  const mainMatch = html.match(/<main[\s\S]*?<\/main>/i);
  const body = mainMatch ? mainMatch[0] : html;
  // Split by <section ...> blocks or <h2> headings
  const sectionParts = body.split(/<h2[^>]*>/i).slice(1);
  const blocks = [];
  let bi = 0;
  const nextId = (p) => `${p}_${++bi}`;

  blocks.push({
    id: nextId("c"),
    type: "callout",
    text: "Complete DBMS Normalization reference for Informatics Officer, Programmer, System Analyst, and Computer Science papers: Keys, Functional Dependencies, Attribute Closure, Anomalies, 1NF, 2NF, 3NF, BCNF, 4NF, 5NF, Lossless Join, and Dependency Preservation.",
  });

  for (const part of sectionParts) {
    if (blocks.length >= 74) break;
    const hEnd = part.indexOf("</h2>");
    if (hEnd === -1) continue;
    const heading = clamp(part.slice(0, hEnd), 180);
    if (!heading || /^on this page$/i.test(heading)) continue;
    const rest = part.slice(hEnd + 5);

    blocks.push({ id: nextId("h"), type: "heading", text: heading });

    // Extract tables first if present (max 1 per section to stay crisp & under 80 blocks)
    const tableMatch = rest.match(/<table[\s\S]*?<\/table>/i);
    let tableRows = null;
    if (tableMatch) {
      const trs = [...tableMatch[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
      const parsedRows = [];
      for (const tr of trs) {
        const cells = [...tr[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(
          (c) => clamp(c[1], 420) || "—",
        );
        if (cells.length >= 2) parsedRows.push(cells);
      }
      if (parsedRows.length >= 2) {
        const colCount = Math.min(parsedRows[0].length, 8);
        tableRows = parsedRows.slice(0, 20).map((r) => {
          const row = r.slice(0, colCount);
          while (row.length < colCount) row.push("—");
          return row;
        });
      }
    }

    // Extract prose (removing tables, scripts, styles, buttons)
    const withoutTables = rest
      .replace(/<table[\s\S]*?<\/table>/gi, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<button[\s\S]*?<\/button>/gi, "");

    const liItems = [...withoutTables.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)]
      .map((m) => clamp(m[1], 900))
      .filter((t) => t.length >= 4);

    const proseOnly = cleanText(withoutTables.replace(/<ul[\s\S]*?<\/ul>|<ol[\s\S]*?<\/ol>/gi, ""));
    if (proseOnly) {
      blocks.push({
        id: nextId("p"),
        type: "paragraph",
        text: clamp(proseOnly, 6000),
      });
    }
    if (liItems.length && blocks.length < 78) {
      blocks.push({
        id: nextId("l"),
        type: "list",
        items: liItems.slice(0, 40),
      });
    }
    if (tableRows && blocks.length < 78) {
      blocks.push({
        id: nextId("t"),
        type: "table",
        rows: tableRows,
      });
    }
  }

  materials.push({
    id: "guide-dbms-normal-forms-normalization",
    title: "DBMS Normal Forms & Normalization Complete Guide",
    summary:
      "Keys, functional dependencies, attribute closure (X+), data anomalies, 1NF, 2NF, 3NF, BCNF, 4NF, 5NF, lossless join, and dependency preservation for CS & IT exams.",
    subject_id: "computer-science",
    tags: ["dbms", "normalization", "computer-science", "database", "guide"],
    blocks: blocks.slice(0, 80),
  });
}

// ============================================================
// FINAL AUDIT: ZERO RESTRICTED / AI / RAW HTML LEAKS
// ============================================================
const bundle = { papers, materials };
const serialized = JSON.stringify(bundle, null, 2);

const forbiddenRe =
  /\b(laxmikanth|laxmikant|dd\s*basu|ramesh\s*singh|nitin\s*singhania|shankar\s*ias|wren\s*(&|and)\s*martin|sp\s*bakshi|rs\s*aggarwal|arihant|lucent|kiran|pinnacle|blackbook|testbook|adda247|drishti|vision\s*ias|sanfoundry|geeksforgeeks|chatgpt|openai|claude|anthropic|gemini|llm|ai-generated|map\.hawayu|india-study-map)\b/gi;
const forbiddenHits = [...new Set((serialized.match(forbiddenRe) || []).map((x) => x.toLowerCase()))];
if (forbiddenHits.length) {
  console.error("FORBIDDEN TERMS DETECTED:", forbiddenHits);
  process.exit(1);
}

const rawHtmlHits = serialized.match(/<(?:b|i|u|strong|em|span|div|p|br|ul|li|table|tr|td|th|h[1-6])\b/gi) || [];
if (rawHtmlHits.length) {
  console.error("RAW HTML DETECTED:", rawHtmlHits.slice(0, 10));
  process.exit(1);
}

fs.writeFileSync(OUT, serialized, "utf8");
console.log(
  JSON.stringify(
    {
      out: OUT,
      papers: papers.map((p) => ({
        id: p.id,
        total: p.questions.length,
        mcqs: p.questions.filter((q) => q.type === "mcq").length,
        desc: p.questions.filter((q) => q.type === "descriptive").length,
      })),
      total_questions: papers.reduce((a, p) => a + p.questions.length, 0),
      materials: materials.map((m) => ({
        id: m.id,
        subject_id: m.subject_id,
        blocks: m.blocks.length,
      })),
      total_materials: materials.length,
      total_blocks: materials.reduce((a, m) => a + m.blocks.length, 0),
    },
    null,
    2,
  ),
);
