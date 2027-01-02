import QuestionReport from './QuestionReport'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCanQuickFix, useIsStaff } from '../hooks/useIsStaff'
import { reviewRequest } from '../lib/review'
import type { QuickFixQuestion, QuickFixResult } from './QuickFixCardEditor'
import AtlasQuestionLinks from './AtlasQuestionLinks'
import PracticeAnswerPanel from './PracticeAnswerPanel'
import { CurrentAffairsBadge, CurrentAffairsPreAnswerCard } from './CurrentAffairsBadge'
import { WrittenSolutionPanel } from './WrittenSolutionPanel'
import { ZoomableFigure } from './ZoomableFigure'
import { questionTopicLabel } from '../lib/questionLabels'
import { formatQuestionSource, resolveQuestionGuide } from '../lib/questionGuideLink'
import AnswerProvenance from './AnswerProvenance'
import { scopeLink } from '../lib/examScope'
import { QuestionActions } from './QuestionActions'
import { AnswerOptions } from './AnswerLayout'
import { SourceQuestionContext, SourceQuestionText } from './SourceQuestionText'
import type { Question, AnswerResult } from '../lib/api'

const InlineQuestionFixer = lazy(() => import('./InlineQuestionFixer'))
const LETTERS = ['A','B','C','D','E','F','G','H','I','J']

export default function StudyQuestionCard({q: initialQ,collectionId,paperId='',positionNumber,sourceCollections,contextCollectionId,result,pick,viewed=false,busy=false,checking=false,disabled=false,onPick,onViewed,onBusy,onRetry,onNext,nextLabel,showPanelNext=true}:{
  q:Question;collectionId:string;paperId?:string;positionNumber?:number;sourceCollections?:Record<string,string>;
  /** Source-only guides can use shared cards without claiming membership in a published collection. */
  contextCollectionId?:string|null;
  result?:AnswerResult;pick?:number;viewed?:boolean;busy?:boolean;checking?:boolean;disabled?:boolean;
  onPick:(index:number)=>void;onViewed:(value:boolean)=>void;onBusy:(value:boolean)=>void;
  onRetry:()=>void;onNext:()=>void|Promise<void>;nextLabel?:string;showPanelNext?:boolean;
}) {
  const [q, setQ] = useState<Question>(initialQ)
  const [editOpen, setEditOpen] = useState(false)
  const [savedNotice, setSavedNotice] = useState<{ message: string; undoRev?: number } | null>(null)
  const [undoBusy, setUndoBusy] = useState(false)
  useEffect(() => {
    setQ(initialQ)
    setEditOpen(false)
    setSavedNotice(null)
  }, [initialQ])

  const combined=collectionId==='combined-prelims'
  const isStaff = useIsStaff()
  const canQuickFix = useCanQuickFix()
  const isWritten = q.type !== 'mcq'

  function applyQuickFix(updated: QuickFixQuestion) {
    setQ((prev) => ({
      ...prev,
      question: updated.question,
      question_markup: updated.question_markup,
      direction: updated.direction,
      passage: updated.passage,
      options: updated.options,
      options_markup: updated.options_markup,
      answer_source: (updated.answer_source || 'none') as Question['answer_source'],
      answer_status: (updated.answer_status || prev.answer_status) as Question['answer_status'],
      held: updated.status === 'held',
      key_disputed: updated.key_disputed,
      dispute_note: updated.dispute_note,
      taxonomy_subject_id: updated.subject_id,
      taxonomy_subject: updated.subject_label,
      taxonomy_topic_id: updated.topic_id,
      taxonomy_topic: updated.topic_label,
      taxonomy_subtopic_id: updated.subtopic_id ?? prev.taxonomy_subtopic_id,
      taxonomy_subtopic: updated.subtopic_label,
    }))
    onRetry()
  }

  function handleInlineSaved(res: QuickFixResult) {
    applyQuickFix(res.item)
    setEditOpen(false)
    setSavedNotice({ message: 'Saved — live everywhere', undoRev: res.previous_revision_no })
  }

  async function handleUndoInline() {
    if (!savedNotice?.undoRev || undoBusy) return
    setUndoBusy(true)
    try {
      const res = await reviewRequest<{ item: QuickFixQuestion }>(
        `/admin/cc/questions/${encodeURIComponent(q.id)}/revert-revision`,
        { revision_no: savedNotice.undoRev },
      )
      applyQuickFix(res.item)
      setSavedNotice({ message: 'Undone — restored previous version' })
    } catch {
      setSavedNotice({ message: 'Could not undo — open Edit → History to restore' })
    } finally {
      setUndoBusy(false)
    }
  }
  const adminFixHref = useMemo(() => {
    const p = new URLSearchParams({ tab: 'retag', tag_q: q.id, tag_issue: 'all', tag_selected: q.id })
    if (q.source_appearance?.paper_id) p.set('tag_paper', q.source_appearance.paper_id)
    return '/admin/bank?' + p.toString()
  }, [q.id, q.source_appearance?.paper_id])
  const blocked=q.held||q.key_disputed||['duplicate-options','unresolved-source'].includes(q.source_defect||'')
  const sourceInfo = useMemo(
    () => formatQuestionSource(q),
    [q.source_appearance, q.first_year, q.last_year],
  )
  const guideMatch = useMemo(
    () => resolveQuestionGuide(q),
    [q.taxonomy_subject_id, q.taxonomy_topic_id, q.taxonomy_subtopic_id, q.subject, q.topic, q.question],
  )
  const actions = <QuestionActions questionType={q.type} qid={q.id} context={{paper_id:q.source_appearance?.paper_id,collection_id:q.source_appearance?.paper_id?(contextCollectionId!==undefined?contextCollectionId:sourceCollections?.[q.source_appearance.paper_id]||(collectionId==='group-b'?null:collectionId)):null}} answeredSignal={result}/>
  return <article id={'question-'+q.id} key={q.id} data-protected-content="true" data-question-type={isWritten ? 'written' : 'mcq'} data-card-outcome={result ? (result.correct ? 'correct' : 'wrong') : undefined} className={`${combined?'cp-question':'udc-question-card'} compact-question sq-card${isWritten ? ' sq-card--written' : ' sq-card--mcq'}`}>
          <div className="sq-meta">{positionNumber!=null&&<span className="sq-meta-pos">#{positionNumber.toLocaleString('en-IN')}</span>}<span className={isWritten ? 'sq-kind-badge is-written' : 'sq-kind-badge is-mcq'}>{isWritten ? '✎ Written · Reading Only' : '◉ MCQ'}</span>{paperId&&q.source_appearance?.paper_id===paperId&&q.source_appearance.qnum&&<span className="sq-meta-qnum">Q{q.source_appearance.qnum}</span>}<span className="sq-meta-year">{q.source_appearance?.year ?? q.first_year ?? q.last_year ?? 'Year unknown'}</span><span className="sq-meta-topic">{questionTopicLabel(q,collectionId)}</span>{!isWritten && <AnswerProvenance source={q.answer_source} reviewed={q.reviewed_derived} disputed={q.key_disputed} defect={q.source_defect} questionType={q.type} statusOverride={q.answer_status} questionId={q.id}/>}<CurrentAffairsBadge compact meta={q.current_affairs_meta} taxonomyTopicId={q.taxonomy_topic_id} year={q.source_appearance?.year ?? q.last_year ?? q.first_year} /></div>
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            {canQuickFix && (
              <button
                type="button"
                aria-expanded={editOpen}
                onClick={() => {
                  setEditOpen((o) => !o)
                  setSavedNotice(null)
                }}
                title="Edit this question or answer right here"
                className={`min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${
                  editOpen
                    ? 'border-ink bg-ink text-paper'
                    : 'border-hairline bg-card text-ink hover:border-ink'
                }`}
              >
                {editOpen ? 'Close' : '✎ Edit'}
              </button>
            )}
            <QuestionReport key={q.id+String(q.source_appearance?.paper_id)} qid={q.id} paperId={q.source_appearance?.paper_id}/>
          </div>
          {savedNotice && (
            <div role="status" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-950">
              <span>✓ {savedNotice.message}</span>
              <div className="flex items-center gap-2">
                {savedNotice.undoRev && (
                  <button
                    type="button"
                    disabled={undoBusy}
                    onClick={() => void handleUndoInline()}
                    className="rounded-md border border-emerald-600/40 bg-white px-2.5 py-1 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    {undoBusy ? 'Undoing…' : 'Undo'}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setSavedNotice(null)}
                  className="text-emerald-800/70 hover:text-emerald-950"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
          {editOpen && (
            <Suspense
              fallback={
                <div className="mt-3 rounded-[12px] border border-hairline bg-paper p-3.5 text-xs text-muted">
                  Opening editor…
                </div>
              }
            >
              <InlineQuestionFixer
                canonicalId={q.id}
                collectionId={collectionId}
                paperHint={q.source_appearance?.paper_id}
                onSaved={handleInlineSaved}
                onCancel={() => setEditOpen(false)}
              />
            </Suspense>
          )}
          <AtlasQuestionLinks qid={q.id} context={q.type==='mcq'&&['official','verified'].includes(q.answer_status||'')}/>
          <SourceQuestionContext direction={q.direction} passage={q.passage}/><h3 className="sq-stem"><SourceQuestionText formatEnumerations instruction={[q.direction,q.question].filter(Boolean).join(' ')} text={q.question_markup||q.question}/></h3>
          {!isWritten && blocked&&<p className="mt-3 rounded-[10px] bg-mypick-soft p-3 text-sm text-mypick">Under review. See answer details below.</p>}
          {!result && !viewed && (
            <CurrentAffairsPreAnswerCard
              meta={q.current_affairs_meta}
              year={q.source_appearance?.year ?? q.last_year ?? q.first_year}
              className="mt-3"
            />
          )}
          {q.figure_image_url && <ZoomableFigure src={q.figure_image_url} alt="Printed question figure" className="mt-3 block max-w-2xl overflow-hidden rounded-[10px] border border-hairline bg-paper" />}
          {!!q.options.length && <AnswerOptions className="mt-3.5">{q.options.map((option,i)=>{
            const correct=result?.answer_index===i
            const wrong=!!result && pick===i && !result.correct
            return <button key={i} type="button" disabled={disabled || busy || !!result || viewed || option==null || blocked || q.answer_source==='none'} onClick={()=>onPick(i)} aria-pressed={pick===i} data-answer-state={correct?'correct':wrong?'wrong':pick===i?'selected':'neutral'} className={`answer-option ${combined?'cp-option':'udc-option-label'} sq-option flex min-h-12 items-start gap-2.5 rounded-[12px] border px-3.5 py-2.5 text-left disabled:cursor-default ${correct?'is-right border-correct bg-correct-soft':wrong?'is-wrong border-wrong bg-wrong-soft':pick===i?'is-chosen border-ink bg-paper':'border-hairline bg-card'}`}><span className={`${combined?'cp-option-letter':'font-mono'} sq-opt-letter`}>{LETTERS[i]}</span><span className="sq-opt-text"><SourceQuestionText text={q.options_markup?.[i]||option||'Option unavailable'}/></span></button>
          })}</AnswerOptions>}
          {checking&&<p role="status" aria-live="polite" aria-atomic="true" className="mt-2 text-xs font-medium text-secondary">Checking your answer…</p>}
          {!isWritten && q.answer_source==='none'&&<p className="mt-3 text-xs text-muted">Answer not available yet.</p>}
          {!isWritten && <PracticeAnswerPanel secondaryActions={actions} options={q.options} qid={q.id} question={q.question} taxonomyTopicId={q.taxonomy_topic_id} currentAffairsMeta={q.current_affairs_meta} context={{reviewed:q.reviewed_derived,disputed:q.key_disputed,defect:q.source_defect,statusOverride:q.answer_status}} result={result} topic={[q.taxonomy_subject,q.taxonomy_topic].filter(Boolean).join(" / ")} paperId={paperId||q.source_appearance?.paper_id} year={q.source_appearance?.year ?? q.first_year ?? q.last_year} available={!blocked&&q.answer_source!=='none'} disabled={disabled||busy} onBusy={onBusy} onViewed={onViewed} onRetry={onRetry} onNext={onNext} nextLabel={nextLabel} showNext={showPanelNext}/>}
          {isWritten && <div className="sq-written-box">
            <div className="sq-written-copy">
              <strong>
                {q.has_written_solution
                  ? '✎ Written Question · Worked Solution Available'
                  : '✎ Written / Descriptive Question — Reading Only'}
              </strong>
              <span>
                {q.has_written_solution
                  ? 'Attempt this question yourself first, then reveal the worked solution below.'
                  : 'For reading and exam-pattern reference only. No MCQ options or answer key apply.'}
              </span>
              <WrittenSolutionPanel questionId={q.id} hasSolution={q.has_written_solution} compact />
            </div>
          </div>}
          {isWritten && actions}
          <footer className="sq-ref-bar" aria-label="Question source and concept guide">
            <div className="sq-source-block">
              <span className="sq-source-kicker">Source</span>
              <span className="sq-source-text" title={sourceInfo.label}>{sourceInfo.label}</span>
              {sourceInfo.pdfUrl && (
                <a href={sourceInfo.pdfUrl} target="_blank" rel="noreferrer" className="sq-source-pdf">
                  PDF ↗
                </a>
              )}
              {q.times_asked > 1 && (
                <Link to={scopeLink(`/bank/${q.id}`)} className="sq-source-repeat">
                  {q.times_asked}× papers ↗
                </Link>
              )}
              {q.sittings && q.sittings.length > 0 && (
                <span className="mt-1 flex flex-wrap items-center gap-1.5" aria-label="Asked in SSC shifts">
                  {q.sittings.slice(0, 3).map((sit) => (
                    <span
                      key={sit}
                      className="inline-flex items-center rounded-md border border-hairline bg-paper px-2 py-0.5 text-[11px] font-medium text-secondary"
                    >
                      Asked in {sit}
                    </span>
                  ))}
                  {q.sittings.length > 3 && (
                    <span className="text-[11px] font-semibold text-secondary">
                      +{q.sittings.length - 3} more shifts
                    </span>
                  )}
                </span>
              )}
              {isStaff && (
                <Link
                  to={adminFixHref}
                  target="_blank"
                  rel="noreferrer"
                  title="Open this exact question in Admin Cross-Check & Fix"
                  className="sq-source-pdf"
                >
                  ✎ Fix ↗
                </Link>
              )}
            </div>
            {guideMatch && (
              <Link to={guideMatch.to} state={{ fromQuestion: true }} className={`sq-guide-pill is-${guideMatch.tone}`}>
                <span className="sq-guide-ico" aria-hidden="true">📖</span>
                <span>{guideMatch.label}</span>
                <span aria-hidden="true">→</span>
              </Link>
            )}
          </footer>
        </article>
}
