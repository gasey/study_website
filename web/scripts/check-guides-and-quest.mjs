#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

const webRoot = path.resolve(import.meta.dirname, '..')
const seedPath = path.join(webRoot, 'src/data/guides-seed.json')
const linkPath = path.join(webRoot, 'src/lib/questionGuideLink.ts')

const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'))
const valid = new Map()
const strayLatex = []
const brokenTables = []
const answerlessChapters = []

for (const g of seed) {
  const anchors = new Set()
  for (const ch of g.chapters || []) {
    anchors.add(ch.anchor)
    const md = ch.body_markdown || ''
    if (/\\(frac|sqrt|Delta|theta|infty|pm|times|text)\b/.test(md)) {
      strayLatex.push(`${g.slug}#${ch.anchor}`)
    }
    const lines = md.split('\n')
    let tableCols = null
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim()
      if (l.startsWith('|') && l.endsWith('|')) {
        const cols = l.split('|').length - 2
        if (tableCols === null) tableCols = cols
        else if (cols !== tableCols) brokenTables.push(`${g.slug}#${ch.anchor}:${i + 1}`)
      } else {
        tableCols = null
      }
    }
    const boldOnly = lines.filter((l) => /^- \*\*[^*]+\*\*\s*$/.test(l)).length
    if (boldOnly > 3) answerlessChapters.push(`${g.slug}#${ch.anchor} (${boldOnly})`)
  }
  valid.set(g.slug, anchors)
}

if (strayLatex.length) {
  console.error('check-guides-and-quest: FAIL — stray LaTeX in guides-seed.json:', strayLatex)
  process.exit(1)
}
if (brokenTables.length) {
  console.error('check-guides-and-quest: FAIL — malformed Markdown table(s):', brokenTables)
  process.exit(1)
}
if (answerlessChapters.length) {
  console.error('check-guides-and-quest: FAIL — answerless bold-only bullet chapters:', answerlessChapters)
  process.exit(1)
}

const linkSrc = fs.readFileSync(linkPath, 'utf8')
const matches = [...linkSrc.matchAll(/makeMatch\(\s*['"]([a-z0-9-]+)['"]\s*,\s*(?:['"]([a-z0-9-]+)['"]|null)/g)]
const broken = []
for (const [, slug, anchor] of matches) {
  if (!valid.has(slug) || (anchor && !valid.get(slug).has(anchor))) {
    broken.push(`${slug}#${anchor || ''}`)
  }
}

if (broken.length) {
  console.error('check-guides-and-quest: FAIL — broken guide chapter links:', broken)
  process.exit(1)
}

const auditedScreens = [
  'src/screens/Guides.tsx',
  'src/screens/GuidesStudio.tsx',
  'src/screens/QuestGame.tsx',
  'src/screens/Practice.tsx',
  'src/screens/AnswerConflictsAdmin.tsx',
]
for (const rel of auditedScreens) {
  const src = fs.readFileSync(path.join(webRoot, rel), 'utf8')
  const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  if (stripped.includes('dangerouslySetInnerHTML')) {
    console.error(`check-guides-and-quest: FAIL — dangerouslySetInnerHTML found in ${rel}`)
    process.exit(1)
  }
}

console.log(
  `check-guides-and-quest: OK — ${seed.length} guides, ${matches.length} chapter routes verified, 0 stray LaTeX, 0 raw HTML.`,
)
