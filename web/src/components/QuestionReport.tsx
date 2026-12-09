import {useEffect,useRef, useState} from 'react'
import {Link} from 'react-router-dom'
import {reviewRequest} from '../lib/review'
import {accountContext,accountGeneration} from '../lib/accountContext'

type ReportMarker={report:{id:number;kind:string;note:string;status:string}|null;undo_key?:string}
type PendingReport={qid:string;generation:number;resolve:(m:ReportMarker)=>void;reject:(e:unknown)=>void}
let pendingReports:PendingReport[]=[],reportsScheduled=false
const reportCache=new Map<string,{marker:ReportMarker;expires:number}>()
if(typeof window!=='undefined')window.addEventListener('ism-auth-change',()=>{reportCache.clear()})

function getOwnQuestionReport(qid:string):Promise<ReportMarker>{
  const hit=reportCache.get(qid)
  if(hit&&hit.expires>Date.now())return Promise.resolve(hit.marker)
  return new Promise((resolve,reject)=>{
    pendingReports.push({qid,generation:accountGeneration(),resolve,reject})
    if(!reportsScheduled){reportsScheduled=true;queueMicrotask(()=>void flushReports())}
  })
}

async function flushReports(){
  reportsScheduled=false
  const work=pendingReports.splice(0)
  for(let i=0;i<work.length;i+=50){
    const batch=work.slice(i,i+50)
    const current=batch.filter(p=>p.generation===accountGeneration())
    for(const p of batch)if(!current.includes(p))p.resolve({report:null})
    if(!current.length)continue
    const uniqueIds=Array.from(new Set(current.map(p=>p.qid)))
    try{
      const qs=new URLSearchParams()
      for(const id of uniqueIds)qs.append('ids',id)
      const res=await reviewRequest<{items:Record<string,ReportMarker>}>('/review/questions/reports?'+qs.toString())
      const expires=Date.now()+45_000
      for(const id of uniqueIds){
        const marker=res.items?.[id]||{report:null}
        reportCache.set(id,{marker,expires})
        while(reportCache.size>400)reportCache.delete(reportCache.keys().next().value!)
      }
      for(const p of current){
        if(p.generation!==accountGeneration())p.resolve({report:null})
        else p.resolve(res.items?.[p.qid]||{report:null})
      }
    }catch(e){current.forEach(p=>p.reject(e))}
  }
}

export default function QuestionReport({qid, paperId, initialOpen=false}: {qid:string; paperId?:string|null; initialOpen?:boolean}) {
  const [open,setOpen]=useState(initialOpen),[note,setNote]=useState(''),[kind,setKind]=useState('ambiguous')
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[signIn,setSignIn]=useState(false)
  const [receipt,setReceipt]=useState<number|null>(null),[message,setMessage]=useState('')
  const [undoKey,setUndoKey]=useState<string|null>(null)
  const sending=useRef(false),generation=useRef(0)
  type Marker=ReportMarker
  function applyMarker(result:Marker){
    const report=result.report
    setReceipt(report&&['open','confirmed'].includes(report.status)?report.id:null)
    setUndoKey(result.undo_key||null)
    if(report){setKind(report.kind);setNote(report.note==='Marked for review.'?'':report.note)}
  }
  useEffect(()=>{
    let live=true
    async function restore(){
      const run=++generation.current
      setReceipt(null);setUndoKey(null);setMessage('');setError('');setSignIn(false);setNote('');setKind('ambiguous');setOpen(false)
      try{
        if(!(await accountContext()).authenticated)return
        const result=await getOwnQuestionReport(qid)
        if(!live||run!==generation.current||!result.report)return
        applyMarker(result)
      }catch{/* Reporting remains available if marker restoration is temporarily unavailable. */}
    }
    void restore()
    window.addEventListener('ism-auth-change',restore)
    return()=>{live=false;generation.current++;window.removeEventListener('ism-auth-change',restore)}
  },[qid])
  async function save(quick=false) {
    if(sending.current)return
    const run=++generation.current
    sending.current=true;setBusy(true);setError('');setSignIn(false);setMessage('')
    try {
      if(!(await accountContext()).authenticated){setSignIn(true);return}
      const result=await reviewRequest<{id:number}>('/review/questions/'+encodeURIComponent(qid)+'/report',{
        kind:quick?'ambiguous':kind,note:quick?'Marked for review.':note.trim()||'Marked for review.',paper_id:paperId||null,
      })
      reportCache.delete(qid)
      if(run!==generation.current)return
      setReceipt(result.id);setUndoKey(null);setOpen(false);setMessage(quick?'Marked for admin review.':'Review note saved.')
    } catch(e){setError((e as Error).message)}
    finally{sending.current=false;setBusy(false)}
  }
  async function changeMarker(action:'unmark'|'restore'){
    if(sending.current)return
    const run=++generation.current
    sending.current=true;setBusy(true);setError('');setSignIn(false);setMessage('')
    try{
      const result=await reviewRequest<Marker>('/review/questions/'+encodeURIComponent(qid)+'/report-marker',{
        action,...(action==='restore'?{undo_key:undoKey}:{}),
      })
      reportCache.delete(qid)
      if(run!==generation.current)return
      applyMarker(result);setOpen(false)
      setMessage(action==='unmark'?'Unmarked.':'Mark restored.')
    }catch(e){if(run===generation.current)setError((e as Error).message)}
    finally{sending.current=false;setBusy(false)}
  }
  function toggleMarker(){
    if(receipt)void changeMarker('unmark')
    else if(undoKey)void changeMarker('restore')
    else void save(true)
  }
  const input='mt-1 w-full rounded-[6px] border border-hairline bg-card p-3 text-base'
  const circle='inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-link disabled:cursor-default'
  return <div className={(open?'w-full basis-full ':'')+'min-w-0 text-left text-xs text-secondary'}>
    <div className="flex flex-wrap items-center gap-2" aria-label="Question review markers">
      <button type="button" aria-label={receipt?'Unmark question for admin review':'Mark question for admin review'} title={receipt?'Unmark':'Mark for review'} aria-pressed={receipt!==null} disabled={busy} onClick={toggleMarker} className={circle+' '+(receipt?'border-link bg-practice-soft text-link':'border-hairline bg-card text-secondary hover:border-ink hover:text-ink')}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill={receipt?'currentColor':'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 21V3m0 0c5-4 9 4 14 0v11c-5 4-9-4-14 0"/></svg>
      </button>
      <button type="button" aria-label="Add a review note" title="Add a review note" aria-expanded={open} disabled={busy} onClick={()=>setOpen(!open)} className={circle+' '+(open?'border-link bg-practice-soft text-link':'border-hairline bg-card text-secondary hover:border-ink hover:text-ink')}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/><path d="m16 3 5 5M10 14l-1 4 4-1L22 8a2.1 2.1 0 0 0-5-5Z"/></svg>
      </button>
      {busy&&<span role="status">Saving…</span>}
      {!busy&&message&&<span role="status">{message}</span>}
      {!busy&&undoKey&&<button type="button" onClick={()=>void changeMarker('restore')} className="min-h-11 px-2 font-semibold text-link underline">Undo</button>}
    </div>
    {open&&<form onSubmit={e=>{e.preventDefault();void save()}} className="mt-2 space-y-3 rounded-[10px] border border-hairline bg-paper p-4">
      <p className="text-sm font-semibold text-ink">Add a review note</p>
      <p className="text-sm">Only admins can read reports. Notes and sources are optional.</p>
      <label className="block">Issue (optional)<select value={kind} onChange={e=>setKind(e.target.value)} className={input}>
        <option value="ambiguous">Anything / other issue</option><option value="wrong_key">Answer or explanation</option><option value="typo_ocr">Question text or options</option><option value="outdated">Outdated information</option>
      </select></label>
      <label className="block">What needs checking? (optional)<textarea maxLength={4000} rows={3} value={note} onChange={e=>setNote(e.target.value)} className={input} placeholder="Add any details or sources that would help."/></label>
      <div className="flex flex-wrap gap-3"><button type="submit" disabled={busy} className="min-h-11 rounded-pill border border-hairline bg-card px-4 font-semibold disabled:opacity-40">{busy?'Saving…':'Save for review'}</button><button type="button" disabled={busy} onClick={()=>setOpen(false)} className="min-h-11 px-3 underline">Cancel</button></div>
    </form>}
    {error&&<p role="alert" className="mt-2 text-mypick">{error}</p>}
    {signIn&&<p role="status" className="mt-2"><Link to={'/login?next='+encodeURIComponent(window.location.pathname+window.location.search)} className="text-link underline">Sign in to save your review marker</Link>. Your note stays here while this page is open.</p>}
  </div>
}
