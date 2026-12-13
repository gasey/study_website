import {accountGeneration} from '../lib/accountContext'
import {useEffect,useRef,useState} from 'react'
import {reviewRequest} from '../lib/review'
type Selection={papers:string[];modules:string[];excluded_papers:string[]}
type Item={id:string;title:string;source_module:string;papers:string[];current_papers:string[];existing:boolean}
type Plan={reason:string;items:Item[]}
type Setup={module:{id:string;title:string;live_version:number|null;visibility:string};draft:{revision:number;base_version:number|null;selection:Selection}}
type Preview={token:string;revision:number;before:{papers:number;questions:number};after:{papers:number;questions:number};added_papers:{id:string}[];removed_papers:{id:string}[];removed_appearances:number}
type Ready={item:Item;preview:Preview;key:string;state:'ready'|'unchanged'|'published';version?:number}
const B='min-h-11 rounded-lg border border-hairline px-4 py-2 text-sm font-semibold disabled:opacity-40'
/** Uses the same owner/CSRF/version/token-bound composer as a single module. */
export default function ExamModuleBatch({needsMfa}:{needsMfa:boolean}){
 const [plan,setPlan]=useState<Plan|null>(null),[rows,setRows]=useState<Ready[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('')
 const working=useRef(false),alive=useRef(true),epoch=useRef(accountGeneration()),lastWrite=useRef(0)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 async function request<T=unknown>(path:string,body?:unknown):Promise<T>{
  if(body!==undefined){const wait=Math.max(0,1200-(Date.now()-lastWrite.current));if(wait)await new Promise(resolve=>setTimeout(resolve,wait))}
  if(!alive.current||epoch.current!==accountGeneration())throw Error('Account or workspace changed. Reload the module plan.')
  if(body!==undefined)lastWrite.current=Date.now()
  return reviewRequest<T>(path,body)
 }
 async function read(file:File){try{if(file.size>1000000)throw Error('Keep the plan below 1 MB.');const value=JSON.parse(await file.text()) as Plan
  if(typeof value.reason!=='string'||value.reason.trim().length<15||value.reason.length>1600||!Array.isArray(value.items)||!value.items.length||value.items.length>50)throw Error('Supply a reason and 1–50 exam modules.')
  const ids=new Set<string>();for(const item of value.items){if(!/^[a-z][a-z0-9-]{2,70}$/.test(item.id)||ids.has(item.id)||typeof item.title!=='string'||item.title.length<3||item.title.length>160||typeof item.source_module!=='string'||typeof item.existing!=='boolean'||!Array.isArray(item.current_papers)||item.current_papers.some(p=>typeof p!=='string'||!p)||!Array.isArray(item.papers)||!item.papers.length||item.papers.length>1000||item.papers.some(p=>typeof p!=='string'||!p||p.length>600)||new Set(item.papers).size!==item.papers.length)throw Error('Invalid or duplicate exam module or paper selection.');ids.add(item.id)}
  setPlan(value);setRows([]);setError('');setStatus('Plan loaded. Review the module list before preparing previews.')
 }catch(e){setError((e as Error).message);setPlan(null);setRows([])}}
 async function prepare(){if(!plan||working.current||needsMfa)return;working.current=true;epoch.current=accountGeneration();setBusy(true);setError('');setRows([]);const ready:Ready[]=[]
 try{
  const catalog=await request<{items:{id:string;title:string;visibility:string}[]}>('/editorial/module-setup/catalog')
  const sources=new Map<string,Set<string>>()
  // Validate every source binding before creating any draft.
  for(const item of plan.items){if(!sources.has(item.source_module)){const source=await request<{paper_list:{id:string}[]}>('/collections/'+item.source_module);sources.set(item.source_module,new Set(source.paper_list.map(p=>p.id)))}if(item.papers.some(p=>!sources.get(item.source_module)!.has(p)))throw Error(item.title+': selected paper is no longer in its source module.')
   const found=catalog.items.find(c=>c.id===item.id);if(item.existing&&!found)throw Error(item.id+': existing module missing.');if(!item.existing&&found&&(found.visibility!=='hidden'||found.title!==item.title))throw Error(item.id+': module ID already in use.')}
  for(const item of plan.items){setStatus('Preparing '+item.title)
   if(!catalog.items.some(c=>c.id===item.id))await request('/editorial/module-setup/create',{id:item.id,title:item.title,source_module:item.source_module})
   const setup=await request<Setup>('/editorial/module-setup/'+item.id)
   let selection:Selection={papers:item.papers,modules:[],excluded_papers:[]}
   if(item.existing){if(item.papers.some(p=>setup.draft.selection.excluded_papers.includes(p)))throw Error(item.title+': an intended paper is explicitly excluded. Review it individually.');selection={...setup.draft.selection,papers:[...new Set([...setup.draft.selection.papers,...item.papers])]}}
   await request('/editorial/module-setup/'+item.id+'/draft',{revision:setup.draft.revision,base_version:setup.draft.base_version,selection})
   const preview=await request<Preview>('/editorial/module-setup/'+item.id+'/preview',{})
   const expectedAdded=item.papers.filter(p=>!item.current_papers.includes(p));const actualAdded=preview.added_papers.map(p=>p.id);if(preview.before.papers!==item.current_papers.length||preview.after.papers!==new Set([...item.current_papers,...item.papers]).size||expectedAdded.length!==actualAdded.length||expectedAdded.some(p=>!actualAdded.includes(p)))throw Error(item.title+': live source membership or saved draft differs from the reviewed plan. Refresh the plan.');
   if(preview.removed_papers.length||preview.removed_appearances)throw Error(item.title+': preview removes published content. Review it individually.')
   const row:Ready={item,preview,key:crypto.randomUUID(),state:setup.module.visibility==='public'&&!preview.added_papers.length?'unchanged':'ready'};ready.push(row);setRows([...ready])
  }setStatus('All previews prepared. Review before publication.')
 }catch(e){setError((e as Error).message);setStatus('Preparation stopped; saved drafts remain available. No automatic publication.')}
 finally{working.current=false;setBusy(false)}}
 async function publish(){if(!plan||working.current||needsMfa||rows.length!==plan.items.length)return;working.current=true;epoch.current=accountGeneration();setBusy(true);setError('')
 try{for(const row of rows){if(row.state!=='ready')continue;setStatus('Publishing '+row.item.title);const result=await request<{version:number}>('/editorial/module-setup/'+row.item.id+'/publish',{revision:row.preview.revision,token:row.preview.token,reason:plan.reason+' Module: '+row.item.title+'.',request_key:row.key});row.state='published';row.version=result.version;setRows([...rows])}window.dispatchEvent(new Event('ism-content-change'));setStatus('All exam modules published or already current.')}
 catch(e){setError((e as Error).message);setStatus('Publication stopped. Completed modules are retained; retry uses the same publication keys.')}
 finally{working.current=false;setBusy(false)}}
 return <details className="rounded-lg border border-hairline p-3"><summary className="min-h-11 cursor-pointer py-2 font-semibold">Prepare standalone exam modules</summary><p className="mt-2 text-sm">Import an explicit paper plan. Existing modules retain their sources; new modules get only their selected papers. Each module uses the normal saved draft, preview and owner publication checks.</p><label className="mt-3 block text-sm">Exam module plan<input type="file" accept="application/json,.json" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void read(f)}} className="mt-2 block w-full"/></label>{error&&<p role="alert" className="mt-2 text-sm">{error}</p>}<p role="status" className="mt-2 text-sm">{status}</p>{plan&&<><p className="mt-2 text-xs">{plan.reason}</p><ul className="mt-3 max-h-96 space-y-2 overflow-auto">{plan.items.map(item=>{const row=rows.find(r=>r.item.id===item.id);return <li key={item.id} className="border-b border-hairline py-2 text-sm"><strong>{item.title}</strong> · {item.existing?'Extend existing':'New module'} · {item.papers.length} selected papers{row&&<span className="block">{row.preview.before.papers} → {row.preview.after.papers} papers · {row.preview.after.questions} questions · {row.state}{row.version?' v'+row.version:''}</span>}</li>})}</ul><div className="mt-3 flex flex-wrap gap-2"><button className={B} disabled={busy||needsMfa} onClick={()=>void prepare()}>Prepare module previews</button><button className={B} disabled={busy||needsMfa||rows.length!==plan.items.length||!rows.some(r=>r.state==='ready')} onClick={()=>void publish()}>Publish prepared exam modules</button></div></>}</details>
}
