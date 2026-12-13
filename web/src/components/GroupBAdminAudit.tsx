import {useEffect,useMemo,useState} from 'react'
import {Link} from 'react-router-dom'
import {getCollection,getGroupBRelatedModules,getGroupBStudyConfig,type CollectionDetail} from '../lib/api'
import {examGroups} from '../lib/groupBPreparation'

type Config=Awaited<ReturnType<typeof getGroupBStudyConfig>>
type Related=Awaited<ReturnType<typeof getGroupBRelatedModules>>
export default function GroupBAdminAudit({collectionId}:{collectionId:string}){
  const [data,setData]=useState<CollectionDetail|null>(null)
  const [config,setConfig]=useState<Config|null>(null)
  const [related,setRelated]=useState<Related>([])
  const [error,setError]=useState('')
  const [search,setSearch]=useState('')
  const [onlyGaps,setOnlyGaps]=useState(false)
  const [retry,setRetry]=useState(0)
  useEffect(()=>{let live=true;setData(null);setConfig(null);setError('');Promise.all([getCollection(collectionId),getGroupBStudyConfig(),getGroupBRelatedModules()]).then(([collection,roles,links])=>{if(live){setData(collection);setConfig(roles);setRelated(links)}}).catch(e=>{if(live)setError(e instanceof Error?e.message:'Could not load coverage')});return()=>{live=false}},[collectionId,retry])
  const groups=useMemo(()=>examGroups(data?.paper_list||[]),[data])
  const roles=new Map((config?.rules||[]).filter(rule=>rule.collection_id===collectionId).map(rule=>[rule.paper_id,rule]))
  const unassigned=data?.paper_list.filter(p=>!roles.has(p.id)).length||0
  const empty=data?.paper_list.filter(p=>p.questions===0).length||0
  const visible=groups.filter(group=>{
    const match=(group.title+' '+group.years.join(' ')+' '+group.papers.map(p=>p.title).join(' ')).toLowerCase().includes(search.toLowerCase())
    const gap=group.papers.some(p=>!roles.has(p.id)||p.questions===0||p.blocked_count>0)
    return match&&(!onlyGaps||gap)
  })
  return <section className="mt-4 rounded-xl border border-hairline bg-card p-4" aria-label="Group B source and classification audit">
    <h3 className="font-display text-xl">Group B coverage check</h3>
    <p className="mt-1 text-sm text-secondary">Live published source inventory and explicit paper-role assignments. Expected exams require a separate, dated official-notice inventory before completeness can be certified.</p>
    {error&&<p role="alert" className="mt-3 text-sm text-mypick">Could not check: {error} <button type="button" className="underline" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>}
    {!data&&!error&&<p role="status" className="mt-3 text-sm">Checking published sources…</p>}
    {data&&config&&<>
      <div className="mt-4 grid gap-2 sm:grid-cols-4">{[[String(groups.length),'Source exam labels'],[String(data.paper_list.length),'Original papers'],[String(unassigned),'Roles not assigned'],[String(empty),'No extracted questions']].map(([value,label])=><div key={label} className="rounded-lg border border-hairline bg-paper p-3"><strong className="font-display text-xl">{value}</strong><span className="block text-xs text-secondary">{label}</span></div>)}</div>
      <p className="mt-2 text-xs text-secondary">Role configuration {config.version}. A role entry is a paper-level navigation hint, not proof that every question, answer or required recruitment is verified. Expected denominator: not established.</p>
      <div className="mt-4 flex flex-wrap items-end gap-3"><label className="text-sm font-semibold">Find exam or source<input type="search" value={search} onChange={e=>setSearch(e.target.value)} className="mt-1 block min-h-11 min-w-64 rounded-lg border border-hairline bg-paper px-3"/></label><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={onlyGaps} onChange={e=>setOnlyGaps(e.target.checked)}/>Show actionable gaps</label></div>
      <div className="mt-4 max-h-[560px] space-y-2 overflow-y-auto">{visible.map(group=><details key={group.key} className="rounded-lg border border-hairline bg-paper p-3"><summary className="cursor-pointer text-sm font-semibold">{group.title} <span className="font-normal text-secondary">· {group.years.join(', ')||'Year unknown'} · {group.papers.length} papers · {group.papers.filter(p=>!roles.has(p.id)).length} roles pending</span></summary><div className="mt-3 space-y-2">{group.papers.map(p=>{const role=roles.get(p.id);const links=related.filter(link=>link.hub_id===collectionId&&link.paper_id===p.id);return <div key={p.id} className="border-t border-hairline pt-2 text-xs"><strong className="break-words text-sm">{p.paper_label||p.title}</strong><p className="mt-1 text-secondary">{p.year||'Year unknown'} · {p.questions} extracted · {p.blocked_count} held · Role: {role?.role||'Not assigned'}{role?` (${role.recruitment_stream||'stream unknown'})`:''}</p><p className="mt-1 text-secondary">Source PDF: {p.source_pdf_url?<a href={p.source_pdf_url} target="_blank" rel="noreferrer" className="underline">Open original</a>:'Not linked'} · Separate published exam: {links.length?links.map(link=><Link key={link.collection_id} className="mr-2 underline" to={`/exams/${encodeURIComponent(link.collection_id)}`}>{link.title}</Link>):'None linked'}</p>{role?.evidence&&<p className="mt-1 text-secondary">Role evidence: {role.evidence}</p>}</div>})}</div></details>)}</div>
      {!visible.length&&<p className="mt-3 text-sm">No rows match this audit filter.</p>}
      <div className="mt-4 flex flex-wrap gap-3 text-xs font-semibold"><Link className="text-link underline" to={`/admin/bank?tab=editorial&scope=${encodeURIComponent('module:'+collectionId)}`}>Review composition →</Link><Link className="text-link underline" to={`/admin/bank?tab=retag&tag_module=${encodeURIComponent(collectionId)}`}>Review question tags →</Link><Link className="text-link underline" to={`/exams/${collectionId}?view=exams`}>Learner directory →</Link></div>
    </>}
  </section>
}
