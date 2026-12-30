import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listQuestionPapers, listTaxonomy, type QuestionPaperSummary, type TaxonomyFacet } from '../lib/api'

const PAGE = 8

const MIZO_SYLLABUS_TOPICS = [
  {
    id: 'mizo/society-and-culture',
    kicker: 'Society & heritage',
    title: 'Mizo Society, Culture & Heritage',
    blurb: 'Zawlbuk, Tlawmngaihna, Thangchhuah, customary laws, Kut festivals, dances, Puan attire, folktales & Vangchhia heritage.',
  },
  {
    id: 'mizo/history',
    kicker: 'Mizoram history',
    title: 'History of Mizoram',
    blurb: 'Thlang tlak migration, Lushai Chiefs, British era, Christian missionaries, Mautam, MNF, 1986 Peace Accord & 1987 Statehood.',
  },
  {
    id: 'mizo/geography-and-economy',
    kicker: 'State GK & polity',
    title: 'Mizoram Geography, Economy & Polity',
    blurb: '11 districts, peaks, rivers, Dampa & Phawngpui, Census demography, jhum/sericulture, Article 371G & Autonomous District Councils.',
  },
  {
    id: 'mizo/literature',
    kicker: 'Writers & songs',
    title: 'Mizo Literature & Folk Songs',
    blurb: 'Mizo authors, Padma Shri writers, classic essays & books, Chanchinbu newspapers, Dar Hla, Puma Zai & Lengzem.',
  },
  {
    id: 'mizo/grammar',
    kicker: 'Language proficiency',
    title: 'Mizo Language, Grammar & Idioms',
    blurb: 'Mizo Tawng Ziak Dan, Tawng Upa (idioms), Thufing (proverbs), Mizo–English translation & language usage.',
  },
] as const

export default function Mizo() {
  const [facets, setFacets] = useState<TaxonomyFacet[]>([])
  const [papers, setPapers] = useState<QuestionPaperSummary[]>([])
  const [totalPapers, setTotalPapers] = useState(0)
  const [offset, setOffset] = useState(0)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => { listTaxonomy('all').then(setFacets).catch(() => {}) }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(query.trim()); setOffset(0) }, 250)
    return () => window.clearTimeout(timer)
  }, [query])
  useEffect(() => {
    let live = true
    setLoading(true); setError('')
    listQuestionPapers({ subject_id: 'mizo', q: search.length >= 2 ? search : undefined, limit: PAGE, offset })
      .then((page) => { if (live) { setPapers(page.items); setTotalPapers(page.total) } })
      .catch((e) => { if (live) setError(e.message || 'Mizo papers could not be loaded.') })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [search, offset])

  const mizo = useMemo(() => facets.filter((f) => f.subject_id === 'mizo'), [facets])
  const count = mizo[0]?.subject_questions ?? mizo.reduce((sum, f) => sum + f.questions, 0)
  const topicCounts = useMemo(
    () => new Map(mizo.filter((f) => f.topic_id).map((f) => [f.topic_id as string, f.questions])),
    [mizo],
  )
  const pages = Math.max(1, Math.ceil(totalPapers / PAGE))

  return <div className="mx-auto max-w-shell px-6 pb-24 pt-9">
    <Link to="/library" className="text-sm font-semibold text-link">← Study library</Link>
    <header className="mt-5 rounded-[18px] bg-[#E3F1EF] px-6 py-8 text-ink dark:border dark:border-teal-500/30 dark:bg-teal-950/50 sm:px-9">
      <div className="font-mono text-xs uppercase tracking-[.12em] text-[#176F72] dark:text-teal-300">Official MPSC Mizo syllabus · 5 core units</div>
      <h1 className="mt-2 font-display text-[clamp(38px,5vw,56px)] font-medium leading-tight text-ink">Mizo &amp; Mizoram Heritage</h1>
      <p className="mt-3 max-w-[740px] text-base leading-relaxed text-[#315A58] dark:text-teal-100/80">Practise Mizo language, literature, society, Mizoram history, and state geography/polity from past MPSC papers — aligned with MCS Prelims, Mains, Group B, UDC, and LDC syllabi.</p>
      <div className="mt-5 flex flex-wrap items-center gap-3"><Link to="/library/subjects/mizo" className="inline-flex min-h-11 items-center rounded-pill bg-[#176F72] px-5 text-sm font-semibold text-white dark:bg-teal-500 dark:text-[#0B0F24]">Start Mizo practice →</Link><a href="#mizo-papers" className="inline-flex min-h-11 items-center rounded-pill border border-[#8DBFBC] px-5 text-sm font-semibold text-[#176F72] dark:border-teal-400/50 dark:text-teal-200">Browse source papers ↓</a><span className="font-mono text-xs text-[#315A58] dark:text-teal-200/80">{count.toLocaleString('en-IN')} tagged questions</span></div>
    </header>

    <section className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Mizo syllabus units">
      {MIZO_SYLLABUS_TOPICS.map((topic) => {
        const qCount = topicCounts.get(topic.id) ?? 0
        return (
          <Link
            key={topic.id}
            to={`/library/subjects/mizo?topic_id=${encodeURIComponent(topic.id)}`}
            className="flex flex-col justify-between rounded-[14px] border border-hairline bg-card p-5 transition hover:border-[#176F72]"
          >
            <div>
              <div className="font-mono text-xs uppercase tracking-wide text-[#176F72]">{topic.kicker}</div>
              <h2 className="mt-2 font-display text-lg">{topic.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-secondary">{topic.blurb}</p>
            </div>
            <span className="mt-4 inline-block text-sm font-semibold text-link">
              {qCount > 0 ? `${qCount.toLocaleString('en-IN')} questions →` : 'Open unit →'}
            </span>
          </Link>
        )
      })}
      <Link
        to="/library/subjects/mizoram-administration-and-law"
        className="flex flex-col justify-between rounded-[14px] border border-hairline bg-card p-5 transition hover:border-[#176F72]"
      >
        <div>
          <div className="font-mono text-xs uppercase tracking-wide text-[#176F72]">Departmental &amp; legal</div>
          <h2 className="mt-2 font-display text-lg">Mizoram Administration &amp; Law</h2>
          <p className="mt-2 text-sm leading-relaxed text-secondary">State Acts &amp; Rules, Land &amp; Revenue, Police Manual, and Village &amp; District Council Acts for departmental &amp; administrative exams.</p>
        </div>
        <span className="mt-4 inline-block text-sm font-semibold text-link">Open State Acts &amp; Law →</span>
      </Link>
    </section>

    <section id="mizo-papers" className="mt-10 scroll-mt-24"><div className="flex flex-wrap items-end justify-between gap-3 border-b border-ink pb-3"><div><div className="font-mono text-xs uppercase tracking-[.1em] text-muted">Source papers</div><h2 className="mt-1 font-display text-xl">Mizo questions by paper</h2><p className="mt-1 max-w-[700px] text-sm text-secondary">A paper can cover several subjects. Browse opens its Mizo-tagged questions here; the PDF shows the complete original paper.</p></div><span className="font-mono text-xs text-muted">{totalPapers.toLocaleString('en-IN')} papers</span></div>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find an exam or paper" aria-label="Search Mizo source papers" className="mt-4 h-11 w-full rounded-pill border border-hairline bg-card px-4 text-sm placeholder:text-placeholder focus:border-ink focus:outline-none" />
      {error && <p role="alert" className="mt-4 rounded-[10px] border border-mypick bg-mypick-soft p-3 text-sm text-mypick">{error}</p>}
      {loading ? <p className="mt-5 text-sm text-muted">Loading papers…</p> : <div className="mt-4 grid gap-3 md:grid-cols-2">{papers.map((paper) => {
        const title = paper.exam || paper.source_file?.split('/').pop()?.replace(/\.pdf$/i, '') || 'MPSC paper'
        return <article key={paper.id} className="rounded-[13px] border border-hairline bg-card p-4"><div className="font-mono text-xs uppercase tracking-wide text-[#176F72]">{[paper.year, paper.month, paper.paper_number ? `Paper ${paper.paper_number}` : null].filter(Boolean).join(' · ')}</div><h3 className="mt-2 line-clamp-2 font-display text-md">{title}</h3><p className="mt-2 text-xs text-muted">{paper.questions} questions in full paper · {paper.scorable} verified-key MCQs</p><div className="mt-4 flex flex-wrap gap-3"><Link to={`/library/subjects/mizo?paper_id=${encodeURIComponent(paper.id)}&paper_label=${encodeURIComponent(title)}`} className="rounded-pill bg-ink px-3 py-2 text-xs font-semibold text-paper">Browse Mizo questions →</Link>{paper.source_pdf_url && <a href={paper.source_pdf_url} target="_blank" rel="noreferrer" className="py-2 text-xs font-semibold text-link underline">Original PDF</a>}</div></article>
      })}</div>}
      {!loading && !error && papers.length === 0 && <p className="mt-4 text-sm text-secondary">No papers match that search.</p>}
      {!loading && pages > 1 && <nav aria-label="Mizo paper pages" className="mt-5 flex items-center justify-between"><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="min-h-11 rounded-pill border border-hairline px-4 text-sm disabled:opacity-40">← Previous</button><span className="font-mono text-xs text-muted">Page {Math.floor(offset / PAGE) + 1} of {pages}</span><button type="button" disabled={offset + PAGE >= totalPapers} onClick={() => setOffset(offset + PAGE)} className="min-h-11 rounded-pill border border-hairline px-4 text-sm disabled:opacity-40">Next →</button></nav>}
    </section>
  </div>
}
