import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import QuestionCard from '../components/QuestionCard'
import { getAccountSession, getQuestionFacets, listQuestions, submitAnswer, type CollectionSection, type Question, type QuestionFacets } from '../lib/api'
import { reviewRequest } from '../lib/review'
import { newQuestionSeed, readQuestionOrder, readStudyStatus, type StudyStatus } from '../lib/questionBrowse'
import { learningSubjectTitle } from '../lib/groupBStudy'

/** Exam module → Practice (design_handoff_finna_redesign → Finna Exam Module
 *  v2): search bar with type and order switches, a left filter rail, and the
 *  new QuestionCard. Filters live in the same URL parameters as the older
 *  ModuleQuestionBrowser, so its links, resume checkpoint and Home's
 *  "Continue" keep working; answers are recorded with the exam, paper and
 *  section exactly as before.
 *
 *  The API filters one value per field, so Section, Topic, Exam year and
 *  Answer key are single-choice here where the design draws checkboxes.
 *  "Asked more than once" orders repeated questions first; it does not hide
 *  the rest. */

const PAGE = 20
const STATUS: [StudyStatus, string][] = [['all', 'All'], ['unseen', 'Not answered'], ['wrong', 'Got wrong'], ['answered', 'Answered']]
const KEYS: [string, string, string][] = [
  ['official', 'Official key', 'From the MPSC answer key'],
  ['verified', 'Verified', 'Checked by reviewers'],
  ['needs-review', 'Suggested', 'Answer not yet confirmed'],
]

export default function ExamPractice({ collectionId, sections, title }: { collectionId: string; sections: CollectionSection[]; title: string }) {
  const [url, setURL] = useSearchParams()
  const q = url.get('q') || ''
  const section = url.get('section') || ''
  const subjectId = url.get('subject_id') || ''
  const topicId = url.get('topic_id') || ''
  const yearParam = url.get('year') || ''
  const year = /^\d{4}$/.test(yearParam) ? Number(yearParam) : undefined
  const answerStatus = url.get('answer_status') || ''
  const written = answerStatus === 'written'
  const pool: 'all' | 'practice' = written || url.get('pool') === 'all' ? 'all' : 'practice'
  const kind = written ? 'written' : pool === 'practice' ? 'mcq' : 'all'
  const status: StudyStatus = url.get('status') ? readStudyStatus(url.get('status')) : 'unseen'
  const order = readQuestionOrder(url.get('order'))
  const seed = url.get('seed') || ''
  const offset = Math.max(0, Math.min(100000, Number(url.get('offset')) || 0))

  const [search, setSearch] = useState(q)
  const [facets, setFacets] = useState<QuestionFacets | null>(null)
  const [page, setPage] = useState<{ items: Question[]; total: number } | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [answered, setAnswered] = useState({ n: 0, right: 0 })
  const [account, setAccount] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const top = useRef<HTMLDivElement>(null)

  function set(change: Record<string, string>, keepOffset = false) {
    setURL((prev) => {
      const next = new URLSearchParams(prev)
      for (const [k, v] of Object.entries(change)) v ? next.set(k, v) : next.delete(k)
      if (!keepOffset) next.delete('offset')
      return next
    }, { replace: true })
  }

  useEffect(() => { setSearch(q) }, [q])
  useEffect(() => {
    const t = window.setTimeout(() => { if (search !== q && search.trim().length !== 1) set({ q: search.trim() }) }, 300)
    return () => window.clearTimeout(t)
  }, [search]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (order === 'mixed' && !seed) set({ seed: newQuestionSeed() }, true) }, [order, seed]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { getAccountSession().then((s) => setAccount(s.authenticated)).catch(() => {}) }, [])

  useEffect(() => {
    let live = true
    getQuestionFacets({ collection_id: collectionId, section_path: section || undefined, subject_id: subjectId || undefined, pool })
      .then((f) => live && setFacets(f)).catch(() => {})
    return () => { live = false }
  }, [collectionId, section, subjectId, pool])

  useEffect(() => {
    if (order === 'mixed' && !seed) return
    let live = true
    setLoading(true)
    setError('')
    listQuestions({
      collection_id: collectionId, section_path: section || undefined, subject_id: subjectId || undefined, topic_id: topicId || undefined,
      year_from: year, year_to: year, q: q || undefined, answer_status: (answerStatus || undefined) as 'official' | undefined,
      pool, order, seed, study_status: status, limit: PAGE, offset,
    })
      .then((p) => live && setPage(p))
      .catch((e) => live && setError((e as Error).message))
      .finally(() => live && setLoading(false))
    return () => { live = false }
  }, [collectionId, section, subjectId, topicId, year, q, answerStatus, pool, order, seed, status, offset])

  // Same resume checkpoint the older browser saved, so "Continue" still works.
  useEffect(() => {
    if (!account || !page) return
    const t = window.setTimeout(() => {
      reviewRequest('/me/exam-checkpoint/' + collectionId, { section, paper: '', q, pool, order, seed, status, subject_id: subjectId, topic_id: topicId, subtopic_id: '', offset })
        .then(() => window.dispatchEvent(new Event('ism-study-checkpoint')))
        .catch(() => {})
    }, 700)
    return () => window.clearTimeout(t)
  }, [account, page, collectionId, section, q, pool, order, seed, status, subjectId, topicId, offset])

  const subject = facets?.subjects.find((s) => s.id === subjectId)
  const subjectName = (id: string, t: string) => learningSubjectTitle(id, t, collectionId)
  const chips = useMemo(() => {
    const c: { label: string; clear: Record<string, string> }[] = []
    if (section) c.push({ label: sections.find((s) => s.path === section)?.title || section, clear: { section: '', subject_id: '', topic_id: '' } })
    if (subjectId) c.push({ label: subject ? subjectName(subject.id, subject.title) : subjectId, clear: { subject_id: '', topic_id: '' } })
    if (topicId) c.push({ label: subject?.topics.find((t) => t.id === topicId)?.title || topicId, clear: { topic_id: '' } })
    if (status !== 'all') c.push({ label: STATUS.find(([id]) => id === status)?.[1] || status, clear: { status: 'all' } })
    if (year) c.push({ label: String(year), clear: { year: '' } })
    if (answerStatus && !written) c.push({ label: KEYS.find(([id]) => id === answerStatus)?.[1] || answerStatus, clear: { answer_status: '' } })
    if (q) c.push({ label: '“' + q + '”', clear: { q: '' } })
    return c
  }, [section, subjectId, topicId, status, year, answerStatus, written, q, subject, sections]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheetOpen(false) }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [sheetOpen])

  const clearAll = () => set({ section: '', subject_id: '', topic_id: '', status: 'all', year: '', answer_status: written ? 'written' : '', q: '' })
  const total = page?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const current = Math.floor(offset / PAGE) + 1
  const go = (n: number) => { set({ offset: n > 1 ? String((n - 1) * PAGE) : '' }, true); top.current?.scrollIntoView({ block: 'start' }) }
  const heading = topicId ? chips.find((c) => 'topic_id' in c.clear && !('subject_id' in c.clear))?.label : subject ? subjectName(subject.id, subject.title) : 'All ' + title + ' questions'
  const repeatedFirst = order === 'repeated'

  const filterControls = (
    <>
      {sections.length > 1 && (
        <div className="fprac-group">
          <span className="fprac-label">Paper</span>
          <div className="fprac-seg is-full">
            <button type="button" aria-pressed={!section} className={!section ? 'is-on' : ''} onClick={() => set({ section: '', subject_id: '', topic_id: '' })}>All</button>
            {sections.map((s) => (
              <button key={s.path} type="button" aria-pressed={section === s.path} className={section === s.path ? 'is-on' : ''} title={s.title}
                onClick={() => set({ section: s.path, subject_id: '', topic_id: '' })}>{shortSection(s.title)}</button>
            ))}
          </div>
        </div>
      )}
      {(facets?.subjects.length ?? 0) > 1 && (
        <div className="fprac-group is-list">
          <span className="fprac-label">Section</span>
          {facets!.subjects.map((s) => {
            const on = subjectId === s.id
            return (
              <button key={s.id} type="button" className="fprac-check" aria-pressed={on} onClick={() => set({ subject_id: on ? '' : s.id, topic_id: '' })}>
                <span className={'fprac-box' + (on ? ' is-on' : '')} aria-hidden="true">{on ? '✓' : ''}</span>
                <span className="fprac-grow">{subjectName(s.id, s.title)}</span>
                <span className="fprac-n">{s.questions.toLocaleString('en-IN')}</span>
              </button>
            )
          })}
        </div>
      )}
      {subject && subject.topics.length > 0 && (
        <div className="fprac-group">
          <span className="fprac-label">Topic</span>
          <div className="fprac-pills">
            {subject.topics.map((t) => (
              <button key={t.id} type="button" aria-pressed={topicId === t.id} className={'fprac-pill' + (topicId === t.id ? ' is-on' : '')} onClick={() => set({ topic_id: topicId === t.id ? '' : t.id })}>{t.title} · {t.questions}</button>
            ))}
          </div>
        </div>
      )}
      <div className="fprac-group is-list" role="radiogroup" aria-label="Your status">
        <span className="fprac-label">Your status</span>
        {STATUS.map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={status === id} className="fprac-check" onClick={() => set({ status: id })}>
            <span className={'fprac-radio' + (status === id ? ' is-on' : '')} aria-hidden="true"><i /></span>{label}
          </button>
        ))}
      </div>
      {(facets?.years.length ?? 0) > 0 && (
        <div className="fprac-group">
          <span className="fprac-label">Exam year</span>
          <div className="fprac-pills">
            {facets!.years.map((y) => (
              <button key={y.year} type="button" aria-pressed={year === y.year} className={'fprac-pill is-mono' + (year === y.year ? ' is-on' : '')} onClick={() => set({ year: year === y.year ? '' : String(y.year) })}>{y.year}</button>
            ))}
          </div>
        </div>
      )}
      {!written && (
        <div className="fprac-group is-list">
          <span className="fprac-label">Answer key</span>
          {KEYS.map(([id, label, help]) => {
            const on = answerStatus === id
            return (
              <button key={id} type="button" className="fprac-check" aria-pressed={on} onClick={() => set(on ? { answer_status: '' } : { answer_status: id, pool: 'all' })}>
                <span className={'fprac-box' + (on ? ' is-on' : '')} aria-hidden="true">{on ? '✓' : ''}</span>
                <span className="fprac-grow fprac-two"><b>{label}</b><small>{help}</small></span>
              </button>
            )
          })}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={repeatedFirst}
        className="fprac-switch-row"
        onClick={() => set({ order: repeatedFirst ? 'mixed' : 'repeated' })}
      >
        <span className={'fprac-switch' + (repeatedFirst ? ' is-on' : '')} aria-hidden="true"><i /></span>
        <span>Asked more than once first</span>
      </button>
    </>
  )

  return (
    <div className="fprac" ref={top}>
      <div className="fprac-bar">
        <div className="fprac-bar-row">
          <label className="fprac-search">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search question text" aria-label="Search question text" />
          </label>
          <button
            type="button"
            className={'fprac-mob-btn' + (chips.length > 0 ? ' is-on' : '')}
            onClick={() => setSheetOpen(true)}
          >
            {chips.length > 0 ? `Filters · ${chips.length}` : 'Filters'}
          </button>
          <div role="group" aria-label="Question type" className="fprac-seg">
            {([['all', 'All'], ['mcq', 'MCQ'], ['written', 'Written']] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={kind === id} className={kind === id ? 'is-on' : ''}
                onClick={() => set(id === 'written' ? { pool: 'all', answer_status: 'written' } : { pool: id === 'mcq' ? 'practice' : 'all', answer_status: written ? '' : answerStatus })}>{label}</button>
            ))}
          </div>
          <div role="group" aria-label="Order" className="fprac-seg">
            {([['mixed', 'Mixed'], ['repeated', 'Repeated first']] as const).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={order === id} className={order === id ? 'is-on' : ''} onClick={() => set({ order: id })}>{label}</button>
            ))}
          </div>
        </div>
        <div className="fprac-chips">
          <span className="fprac-count">{page ? total.toLocaleString('en-IN') + ' questions' : '…'}</span>
          {chips.map((c) => (
            <button key={c.label} type="button" className="fprac-chip" onClick={() => set(c.clear)}>{c.label} <span aria-hidden="true">×</span></button>
          ))}
          {chips.length > 0 && <button type="button" className="fprac-clear" onClick={clearAll}>Clear all</button>}
        </div>
      </div>

      <div className="fprac-grid">
        <aside className="fprac-rail" aria-label="Filters">
          {filterControls}
        </aside>

        <div className="fprac-list">
          <div className="fprac-head">
            <h2>{heading}</h2>
            {answered.n > 0 && <span>{answered.n} answered this visit · {answered.right} right</span>}
          </div>
          {error && <p role="alert" className="fprac-error">{error}</p>}
          {!page && loading && <div className="fexam-skel" style={{ height: 300 }} />}
          <div className={'fprac-items' + (loading && page ? ' fprac-dim' : '')}>
            {page?.items.map((item, i) => (
              <QuestionCard key={item.id} q={item} num={offset + i + 1}
                submit={(index) => submitAnswer(item.id, index, 'practice', collectionId, ['udc', 'ldc', 'assistant'].includes(collectionId) ? item.source_appearance?.paper_id || undefined : undefined, section || undefined)}
                onAnswered={(r) => r && setAnswered((a) => ({ n: a.n + 1, right: a.right + (r.correct ? 1 : 0) }))} />
            ))}
          </div>
          {page && !page.items.length && (
            <div className="fprac-empty">
              <span>{status === 'unseen' && chips.length <= 1 ? 'You have answered every question here. Try “Got wrong” to revise.' : 'No questions match these filters.'}</span>
              <button type="button" onClick={clearAll}>Clear filters</button>
            </div>
          )}
          {page && pages > 1 && (
            <nav className="fprac-pager" aria-label="Pages">
              <button type="button" disabled={current <= 1} onClick={() => go(current - 1)}>← Previous</button>
              <span>Page {current} of {pages.toLocaleString('en-IN')}</span>
              <button type="button" disabled={current >= pages} onClick={() => go(current + 1)}>Next →</button>
            </nav>
          )}
        </div>
      </div>

      {sheetOpen && createPortal(
        <div className="fprac-scrim" role="presentation" onClick={() => setSheetOpen(false)}>
          <div
            className="fprac-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Practice filters"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="fprac-grabber" aria-hidden="true" />
            <div className="fprac-sheet-head">
              <strong>Filters</strong>
              {chips.length > 0 && <button type="button" className="fprac-clear" onClick={clearAll}>Clear all</button>}
            </div>
            <div className="fprac-sheet-body">{filterControls}</div>
            <div className="fprac-sheet-foot">
              <button type="button" className="fprac-sheet-apply" onClick={() => setSheetOpen(false)}>
                Show {page ? total.toLocaleString('en-IN') : '…'} questions
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}

/** "Paper I — General Studies" → "Paper I" for the segmented control. */
function shortSection(t: string) {
  const m = t.match(/^(Paper\s+[IVX\d]+)/i)
  return m ? m[1] : t.length > 14 ? t.slice(0, 13) + '…' : t
}
