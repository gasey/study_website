import {Link} from 'react-router-dom'

export interface BankProgress {
  coverage?: {
    live_questions: number; live_mcq: number; live_mcq_with_answer: number
    live_official: number; live_verified: number; live_needs_review: number
    missing_subject: number; missing_topic: number; subject_and_topic: number
    held_mcq: number; held_without_answer: number; written: number
  }
  publication_health?: {failed_receipts:number;historical_failed:number;open_followups:number;unpublished_failed_drafts?:number}
  recovery?: {
    status:string;lane:string;reviewed:number;published:number;disagreements:number
    active_accounts:number;cooling_accounts:number;seen_at:string;fresh:boolean;error?:boolean
    classify_pending?:number;classify_ready?:number
  } | null
}

const fmt=(n:number)=>n.toLocaleString('en-IN')
const questions='/admin/bank?tab=questions'

export default function AdminBankProgress({data}:{data:BankProgress}) {
  const c=data.coverage,p=data.publication_health,r=data.recovery
  if(!c)return null
  const active=r?.fresh&&r.status==='running'
  const phase=r?.lane==='classify'?'classification and tags':'missing explanations'
  return <section className="finna-card mb-5" aria-label="Current bank coverage">
    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
      <div><h2>Current bank coverage</h2><p className="text-xs text-muted mt-1">Live questions, answer review and learning tags are counted separately.</p></div>
      <Link className="cc-row-btn" to={questions}>Check questions →</Link>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div className="rounded-xl border border-[#E4DBC9] p-4">
        <p className="text-xs text-muted">Live MCQs with an answer</p>
        <p className="text-2xl font-extrabold mt-1">{fmt(c.live_mcq_with_answer)} <span className="text-sm font-normal text-muted">/ {fmt(c.live_mcq)}</span></p>
        <p className="text-xs leading-relaxed mt-2"><Link to={questions+'&answer_status=official'}>{fmt(c.live_official)} official</Link> · <Link to={questions+'&answer_status=verified'}>{fmt(c.live_verified)} verified</Link> · <Link to={questions+'&status=live&answer_status=needs-review'}>{fmt(c.live_needs_review)} need review</Link></p>
        <p className="text-xs text-muted mt-2">Recorded answer status; coverage alone does not establish correctness.</p>
      </div>
      <div className="rounded-xl border border-[#E4DBC9] p-4">
        <p className="text-xs text-muted">Classification and tags</p>
        <p className="text-2xl font-extrabold mt-1">{fmt(c.subject_and_topic)} <span className="text-sm font-normal text-muted">with subject + topic</span></p>
        <p className="text-xs leading-relaxed mt-2"><Link to="/admin/bank?tab=retag&tag_issue=no-topic">{fmt(c.missing_topic)} still need a topic</Link> · <Link to="/admin/bank?tab=retag&tag_issue=no-subject">{fmt(c.missing_subject)} missing a subject</Link></p>
        <p className="text-xs text-muted mt-2">Across {fmt(c.live_questions)} live questions. Optional subtopics are separate.</p>
      </div>
      <div className="rounded-xl border border-[#E4DBC9] p-4">
        <p className="text-xs text-muted">Held from scoring</p>
        <p className="text-2xl font-extrabold mt-1"><Link to={questions+'&issue=held'}>{fmt(c.held_mcq)} MCQs</Link></p>
        <p className="text-xs leading-relaxed mt-2">{fmt(c.held_without_answer)} have no recorded answer. Existing holds and conflicts remain in force.</p>
        <p className="text-xs text-muted mt-2"><Link to={questions+'&answer_status=written'}>{fmt(c.written)} live written questions</Link> are outside MCQ answer coverage.</p>
      </div>
    </div>
    {r&&<div className="mt-4 rounded-xl bg-[#FBF8F1] border border-[#E4DBC9] p-4" role="status">
      <div className="flex flex-wrap items-center gap-2"><span className={'cc-kind-pill '+(active?'is-ok':r.fresh&&r.status==='error'?'is-bad':'is-muted')}>{active?'Running':!r.fresh?'Update overdue':r.status.replace(/_/g,' ')}</span><strong className="text-sm">{active?'Reviewing ':''}{phase}</strong></div>
      <p className="text-sm mt-2">{fmt(r.reviewed)} rechecked · {fmt(r.published)} published fixes · {fmt(r.disagreements)} answer disagreements retained</p>
      <p className="text-xs text-muted mt-2">{r.active_accounts} accounts available · {r.cooling_accounts} on cooldown. {r.lane!=='classify'?'Classification follows the explanation pass. ':''}Updated {new Date(r.seen_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST.</p>
      {r.error&&<p className="text-xs text-[#99291A] mt-2">Recovery needs attention. Check the local recovery monitor.</p>}
    </div>}
    {p&&<p className="text-xs text-muted leading-relaxed mt-4"><Link to="/admin/bank?tab=workflow">{fmt(p.open_followups)} open publication {p.open_followups===1?'follow-up':'follow-ups'}</Link>{!!p.unpublished_failed_drafts&&<> (including {fmt(p.unpublished_failed_drafts)} failed drafts without an export)</>} · {fmt(p.failed_receipts)} historical failed receipts retained, including {fmt(p.historical_failed)} withdrawn or reconciled. Historical receipts are not a count of currently broken questions.</p>}
  </section>
}
