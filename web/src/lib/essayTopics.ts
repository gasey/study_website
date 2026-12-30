export type EssayKind = 'essay' | 'letter' | 'precis' | 'comprehension'

export const ESSAY_KIND_META: { id: EssayKind; label: string; short: string; badge: string }[] = [
  { id: 'essay', label: 'Essays', short: 'Essays', badge: 'Essay' },
  { id: 'letter', label: 'Letters', short: 'Letters', badge: 'Letter' },
  { id: 'precis', label: 'Précis', short: 'Précis', badge: 'Précis' },
  { id: 'comprehension', label: 'Comprehension', short: 'Passages', badge: 'Passage' },
]

export const ESSAY_THEME_RULES: { id: string; label: string; short: string; re: RegExp }[] = [
  {
    id: 'mizoram',
    label: 'Mizoram & Regional',
    short: 'Mizoram',
    re: /\b(mizoram|mizo|aizawl|northeast|north.?east|tlawmngaihna|zawlbuk|tribal|border|bamboo|jhum|youth of mizoram|state)\b/i,
  },
  {
    id: 'governance',
    label: 'Governance & Policy',
    short: 'Governance',
    re: /\b(govern|democra|corrupt|administrat|civil service|policy|public|panchayat|constitution|law|citizen|welfare|scheme|election|police|municipal|complaint|office|department|commissioner)\b/i,
  },
  {
    id: 'society',
    label: 'Society, Youth & Education',
    short: 'Society & Youth',
    re: /\b(education|youth|student|women|gender|health|mental health|drug|substance|unemploy|social|society|family|poverty|literacy|school|college|moral|value|media|press|religious)\b/i,
  },
  {
    id: 'environment',
    label: 'Environment & Climate',
    short: 'Environment',
    re: /\b(environment|climate|forest|pollut|water|clean|plastic|sustainab|green|wildlife|disaster|flood|earth|conservation|sanitation)\b/i,
  },
  {
    id: 'economy',
    label: 'Economy & Development',
    short: 'Economy',
    re: /\b(econom|develop|agricult|farmer|tourism|trade|business|startup|infrastruct|road|transport|inflation|budget|banking|rural|urban|industry)\b/i,
  },
  {
    id: 'tech',
    label: 'Digital & Technology',
    short: 'Digital & Tech',
    re: /\b(technolog|digital|internet|social media|screen time|cyber|computer|mobile|smartphone|science|space|online|e-governance|information|artificial intelligence)\b/i,
  },
]

export function detectEssayThemes(text: string): string[] {
  const matched = ESSAY_THEME_RULES.filter((r) => r.re.test(text)).map((r) => r.id)
  return matched.length ? matched : ['general']
}

function cleanChoice(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/\s*\(\d+\s*(?:marks?)?\)\s*$/i, '')
    .replace(/^[\s:;.,–—-]+/, '')
    .replace(/\s*[.;,]+\s*$/, '')
    .trim()
}

function isInstructionPreamble(text: string): boolean {
  return /^(?:write\s+(?:an?\s+)?essay|essay\s+writing|attempt\s+any|choose\s+(?:any\s+)?one|select\s+any)/i.test(
    text.trim(),
  )
}

/** Extract individual essay/letter topic choices from multi-option MPSC prompts. */
export function extractEssayTopicChoices(question: string): string[] {
  const cleaned = question.replace(/\r\n/g, '\n').trim()
  const lines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)

  // 1. Line-leading bullets / letters / numerals
  const lineChoices: string[] = []
  for (const line of lines) {
    const m = line.match(/^(?:\(?[a-f0-9ivx]{1,3}[.)]|[-–—•*])\s+(.{6,220})$/i)
    if (m) {
      const item = cleanChoice(m[1])
      if (item.length >= 6 && !isInstructionPreamble(item) && !lineChoices.includes(item)) {
        lineChoices.push(item)
      }
    }
  }
  if (lineChoices.length >= 2) return lineChoices.slice(0, 8)

  // 2. Inline (a) ... (b) ... (c) ... or i) ... ii) ...
  const inlineAlpha = cleaned.split(/\s+(?=\([a-f]\)\s+|\b[ivx]{1,3}\)\s+)/i)
  if (inlineAlpha.length >= 3) {
    const items = inlineAlpha
      .slice(1)
      .map((part) => cleanChoice(part.replace(/^(?:\([a-f]\)|[ivx]{1,3}\))\s+/i, '')))
      .filter((s) => s.length >= 6 && !isInstructionPreamble(s))
    if (items.length >= 2) return Array.from(new Set(items)).slice(0, 8)
  }

  // 3. Inline hyphen / en-dash / bullet separated topic lists, e.g.:
  //    "Write essay on any one of the following topics: (20) - Topic A. - Topic B. - Topic C."
  const inlineDash = cleaned.split(/\s+[-–—•]\s+/)
  if (inlineDash.length >= 3) {
    const items = inlineDash
      .slice(1)
      .map(cleanChoice)
      .filter((s) => s.length >= 6 && s.length <= 200 && !isInstructionPreamble(s))
    if (items.length >= 2) return Array.from(new Set(items)).slice(0, 8)
  }

  return []
}

export function essayPromptHeadline(question: string, maxLen = 180): string {
  const first = question.replace(/\s+/g, ' ').trim()
  return first.length > maxLen ? first.slice(0, maxLen - 3).trimEnd() + '…' : first
}

export function shortEssayExamLabel(exam: string | null | undefined): string {
  if (!exam) return 'MPSC Paper'
  const raw = exam.trim()
  if (/mizoram civil services.*main|mcs.*main/i.test(raw)) return 'MCS Main'
  if (/mizoram civil services/i.test(raw)) return 'MCS'
  if (/lower division clerk|\bldc\b/i.test(raw)) return 'LDC'
  if (/upper division clerk|\budc\b/i.test(raw)) return 'UDC'
  if (/group\s*['"‘’]?b['"‘’]?\s*\(?non.?gazetted\)?/i.test(raw)) return 'Group B · NG'
  if (/group\s*['"‘’]?b['"‘’]?\s*\(?gazetted\)?/i.test(raw)) return 'Group B · Gazetted'
  if (/limited departmental|\blde\b/i.test(raw)) return 'Departmental (LDE)'
  if (/assistant\s+grade/i.test(raw)) return 'Assistant Grade'
  if (/sub.?inspector/i.test(raw)) return 'Sub-Inspector'
  return raw.length > 34 ? raw.slice(0, 32).trimEnd() + '…' : raw
}

/** Format a compact, readable resume title when the learner left off on a long multi-topic essay prompt. */
export function formatResumeTitle(raw: string): { kicker?: string; title: string } {
  const trimmed = raw.replace(/\s+/g, ' ').trim()
  const parts = trimmed.split(/\s+·\s+/)
  if (parts.length >= 2 && /^(continue|resume)\b/i.test(parts[0])) {
    const rest = parts.slice(1).join(' · ')
    const choices = extractEssayTopicChoices(rest)
    if (choices.length >= 2) {
      return {
        kicker: parts[0],
        title: `${choices[0]} (+${choices.length - 1} more topics)`,
      }
    }
    return {
      kicker: parts[0],
      title: essayPromptHeadline(rest, 118),
    }
  }
  const choices = extractEssayTopicChoices(trimmed)
  if (choices.length >= 2) {
    return { title: `${choices[0]} (+${choices.length - 1} more topics)` }
  }
  return { title: essayPromptHeadline(trimmed, 128) }
}
