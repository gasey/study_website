import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Link,useLocation,useNavigate} from 'react-router-dom'
import {isLaterExamCollection,listCollections,type Collection} from '../lib/api'
import {matchDestinations,quickDestinations} from '../lib/quickAccess'
import {cachedQuestionSearch,searchQuestionsQuick,type QuickQuestionHit} from '../lib/questionSearch'
import type {ReviewAccess} from '../lib/reviewNavigation'
import {useExamScope} from '../lib/examScope'
import {applyStudyTheme,getStudyTheme,STUDY_THEMES} from '../lib/theme'
import {registerBackHandler} from '../lib/nativeBridge'
import NavIcon from './NavIcon'

const RECENT_KEY='finna-qf-recent-v1'
function loadRecent():string[]{try{const raw=localStorage.getItem(RECENT_KEY);const arr=raw?JSON.parse(raw):[];return Array.isArray(arr)?arr.filter((x):x is string=>typeof x==='string'&&x.trim().length>0).slice(0,6):[]}catch{return[]}}
function saveRecent(term:string):string[]{const clean=term.trim().slice(0,80);if(clean.length<2)return loadRecent();const next=[clean,...loadRecent().filter(x=>x.toLowerCase()!==clean.toLowerCase())].slice(0,6);try{localStorage.setItem(RECENT_KEY,JSON.stringify(next))}catch{}return next}
function clearRecent():string[]{try{localStorage.removeItem(RECENT_KEY)}catch{}return[]}

interface QuickCommand{id:string;label:string;detail:string;keywords:string;run:()=>void}

export default function QuickFind({access,admin=false,trigger=true}:{access:ReviewAccess;admin?:boolean;trigger?:boolean}){
 const dialog=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null)
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[exams,setExams]=useState<Collection[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState(false),[retry,setRetry]=useState(0)
 const [recent,setRecent]=useState<string[]>(()=>loadRecent())
 const [qHits,setQHits]=useState<QuickQuestionHit[]>([]),[qTotal,setQTotal]=useState(0),[qLoading,setQLoading]=useState(false)
 const location=useLocation(),navigate=useNavigate(),scope=useExamScope()
 useEffect(()=>{
  const key=(e:KeyboardEvent)=>{
   const target=e.target as HTMLElement|null
   const typing=target&&(/INPUT|TEXTAREA|SELECT/.test(target.tagName)||target.isContentEditable)
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!e.repeat){e.preventDefault();setOpen(value=>!value)}
   else if(e.key==='/'&&!typing&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.repeat){e.preventDefault();setOpen(true)}
  }
  const show=(event:Event)=>{const query=(event as CustomEvent<{query?:string}>).detail?.query;setQuery(typeof query==='string'?query.slice(0,120):'');setOpen(true)}
  window.addEventListener('keydown',key);window.addEventListener('finna-open-find',show)
  return()=>{window.removeEventListener('keydown',key);window.removeEventListener('finna-open-find',show)}
 },[])
 useEffect(()=>{setOpen(false);setQuery('')},[location.key])
 useEffect(()=>{if(!open)return;let live=true;setLoading(true);setError(false);setExams([]);listCollections().then(rows=>{if(live)setExams(rows.filter(e=>e.kind==='exam'&&!isLaterExamCollection(e)))}).catch(()=>{if(live)setError(true)}).finally(()=>{if(live)setLoading(false)});return()=>{live=false}},[open,scope,retry])
 useEffect(()=>{
  if(!open)return
  const trimmed=query.trim()
  if(trimmed.length<2){setQHits([]);setQTotal(0);setQLoading(false);return}
  const cached=cachedQuestionSearch(trimmed,6)
  if(cached){setQHits(cached.items);setQTotal(cached.total);setQLoading(false);return}
  const abort=new AbortController()
  setQLoading(true)
  const timer=window.setTimeout(()=>{
   searchQuestionsQuick(trimmed,{limit:6,signal:abort.signal})
    .then(res=>{if(!abort.signal.aborted){setQHits(res.items);setQTotal(res.total)}})
    .catch(()=>{if(!abort.signal.aborted){setQHits([]);setQTotal(0)}})
    .finally(()=>{if(!abort.signal.aborted)setQLoading(false)})
  },180)
  return()=>{window.clearTimeout(timer);abort.abort()}
 },[open,query,scope])
 useEffect(()=>{
  const el=dialog.current
  if(!open){el?.close();return}
  const unregisterBack=registerBackHandler(()=>{setOpen(false);setQuery('');return true})
  if(el&&!el.open)el.showModal()
  input.current?.focus()
  const previous=document.body.style.overflow
  document.body.style.overflow='hidden'
  return()=>{unregisterBack();document.body.style.overflow=previous;if(el?.open)el.close()}
 },[open])
 const results=matchDestinations(quickDestinations(exams,access),query)
 const trimmedQuery=query.trim()
 const commands:QuickCommand[]=[
  {id:'cmd-theme',label:'Switch study theme',detail:'Cycle between Paper, Focus & Night modes',keywords:'theme dark night paper focus mode appearance',run:()=>{const cur=getStudyTheme();const idx=STUDY_THEMES.findIndex(x=>x.id===cur);const next=STUDY_THEMES[(idx+1)%STUDY_THEMES.length].id;applyStudyTheme(next);close()}},
  {id:'cmd-help',label:'Shortcuts & Help',detail:'View keyboard shortcuts and page tips (?)',keywords:'help shortcuts keyboard guide tips ?',run:()=>{close();window.dispatchEvent(new CustomEvent('finna-open-help'))}},
 ]
 const matchedCommands=trimmedQuery?commands.filter(c=>`${c.label} ${c.detail} ${c.keywords}`.toLowerCase().includes(trimmedQuery.toLowerCase())):commands
 function close(){setOpen(false);setQuery('')}
 return <>
  {trigger&&<button type="button" onClick={()=>setOpen(true)} aria-label="Quick find" aria-haspopup="dialog" className={'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2 text-sm '+(admin?'w-full bg-[#3A3631] text-white':'hover:bg-canvas')}><NavIcon name="search"/><span className={admin?undefined:"hidden min-[360px]:inline"}>Find</span><kbd className="hidden rounded border border-current/20 px-1 text-xs opacity-60 xl:inline">Ctrl K</kbd></button>}
  {createPortal(<dialog ref={dialog} aria-labelledby="quick-find-title" onCancel={close} onClose={close} onClick={e=>{if(e.target===dialog.current)close()}} className="quick-find-dialog rounded-[14px] border border-hairline bg-card p-0 text-ink shadow-xl">
   <div className="flex max-h-[min(640px,85dvh)] flex-col" onKeyDown={e=>{
    if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return
    const links=Array.from(dialog.current?.querySelectorAll<HTMLElement>('[data-quick-result]')||[])
    if(!links.length)return;e.preventDefault();const index=links.indexOf(document.activeElement as HTMLElement)
    if(e.key==='ArrowUp'&&index===0){input.current?.focus();return}
    links[e.key==='ArrowDown'?(index+1)%links.length:index<0?links.length-1:index-1]?.focus()
   }}>
    <div className="flex items-center justify-between border-b border-hairline px-4 py-2"><h2 id="quick-find-title" className="font-display text-xl">Quick find</h2><button type="button" onClick={close} className="min-h-11 px-2 text-sm text-secondary">Close</button></div>
    <form className="flex gap-2 p-4" onSubmit={e=>{e.preventDefault();if(trimmedQuery){setRecent(saveRecent(trimmedQuery));navigate('/search?'+new URLSearchParams({q:trimmedQuery}));close()}}}>
     <input ref={input} type="search" aria-label="Search questions, exams or tools" placeholder="Search questions, exams, topics…" maxLength={120} value={query} onChange={e=>setQuery(e.target.value)} className="min-h-12 min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-3 text-base"/>
     {trimmedQuery&&<button type="submit" className="min-h-12 shrink-0 rounded-lg bg-ink px-3 text-sm font-semibold text-paper">Search all</button>}
    </form>
    <div className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-3">
     <p role="status" className="px-3 pb-2 text-xs text-secondary">{results.length} shortcuts{trimmedQuery.length>=2?(qLoading?' · Searching questions…':` · ${qTotal.toLocaleString('en-IN')} questions`):''}{loading?' · Loading exams…':''}</p>
     {error&&<p className="px-3 text-xs text-secondary">Exams couldn’t load. <button type="button" onClick={()=>setRetry(n=>n+1)} className="min-h-11 underline">Retry</button></p>}
     {!trimmedQuery&&recent.length>0&&<div className="mb-2 px-3">
      <div className="flex items-center justify-between pb-1">
       <p className="font-mono text-xs uppercase tracking-widest text-muted">Recent searches</p>
       <button type="button" onClick={()=>setRecent(clearRecent())} className="text-xs text-secondary underline">Clear</button>
      </div>
      <div className="flex flex-wrap gap-1.5">
       {recent.map(term=><button key={term} type="button" onClick={()=>setQuery(term)} className="min-h-9 rounded-pill border border-hairline bg-canvas px-3 text-xs font-medium text-ink hover:border-ink">{term}</button>)}
      </div>
     </div>}
     {trimmedQuery.length>=2&&(qHits.length>0||qLoading)&&<div className="mb-2">
      <div className="flex items-center justify-between px-3 pb-1 pt-1">
       <p className="font-mono text-xs uppercase tracking-widest text-muted">Questions{qTotal>0?` · ${qTotal.toLocaleString('en-IN')}`:''}</p>
       {qTotal>qHits.length&&<Link data-quick-result to={'/search?'+new URLSearchParams({q:trimmedQuery,category:'questions'})} onClick={()=>{setRecent(saveRecent(trimmedQuery));close()}} className="text-xs font-semibold text-link">See all →</Link>}
      </div>
      {qLoading&&!qHits.length&&<p className="px-3 py-2 text-xs text-secondary">Searching questions…</p>}
      {qHits.map(hit=><Link key={hit.id} data-quick-result to={hit.url} onClick={()=>{setRecent(saveRecent(trimmedQuery));close()}} className="flex min-h-11 items-start justify-between gap-3 rounded-lg px-3 py-2 hover:bg-canvas focus:bg-canvas"><span className="min-w-0"><span className="line-clamp-2 block text-sm font-semibold leading-snug">{hit.title}</span><span className="mt-0.5 block text-xs text-secondary">{hit.meta}</span></span><span aria-hidden="true" className="shrink-0 pt-0.5">→</span></Link>)}
     </div>}
     {matchedCommands.length>0&&<div className="mb-1">
      <p className="px-3 pb-1 pt-2 font-mono text-xs uppercase tracking-widest text-muted">Actions</p>
      {matchedCommands.map(cmd=><button key={cmd.id} type="button" data-quick-result onClick={cmd.run} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left hover:bg-canvas focus:bg-canvas"><span className="min-w-0"><span className="block text-sm font-semibold">{cmd.label}</span><span className="block text-xs text-secondary">{cmd.detail}</span></span><span aria-hidden="true">↵</span></button>)}
     </div>}
     {!results.length&&!qHits.length&&!qLoading&&!matchedCommands.length&&<p className="px-3 py-4 text-sm text-secondary">No matching shortcut or question. Use Search all to check notes and exams.</p>}
     {results.map((item,index)=><div key={item.to}>{item.group!==results[index-1]?.group&&<p className="px-3 pb-1 pt-3 font-mono text-xs uppercase tracking-widest text-muted">{item.group}</p>}<Link data-quick-result to={item.to} onClick={close} className="flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 py-2 hover:bg-canvas focus:bg-canvas"><span className="min-w-0"><span className="block text-sm font-semibold">{item.label}</span><span className="block text-xs text-secondary">{item.detail}</span></span><span aria-hidden="true">→</span></Link></div>)}
    </div>
   </div>
  </dialog>,document.body)}
 </>
}
