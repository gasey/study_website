import {deviceId} from './device'
import {accountGeneration} from './accountContext'
import {scopeLink} from './examScope'
export type AtlasLink={subject?:string;chapter_id:string;layer_id:string|null;event_id:string|null;title:string}
export function atlasUrl(link:AtlasLink){const q=new URLSearchParams({chapter:link.chapter_id});if(link.layer_id)q.set('layer',link.layer_id);if(link.event_id)q.set('event',link.event_id);return scopeLink('/atlas?'+q)}
export async function atlasRead<T>(path:string):Promise<T>{const generation=accountGeneration();const r=await fetch('/api'+path,{credentials:'include',headers:{'x-device-id':deviceId()}});if(!r.ok){let message='Atlas could not load';try{message=(await r.json()).detail||message}catch{}throw Error(message)}const data=await r.json();if(generation!==accountGeneration())throw Error('Your account changed. Reload Atlas.');return data}

type AtlasLinksPending={qid:string;scope:string;generation:number;resolve:(items:AtlasLink[])=>void;reject:(err:unknown)=>void}
const atlasLinksCache=new Map<string,{items:AtlasLink[];expires:number}>()
let atlasLinksPending:AtlasLinksPending[]=[],atlasLinksScheduled=false
if(typeof window!=='undefined')window.addEventListener('ism-auth-change',()=>{atlasLinksCache.clear()})

export function getAtlasQuestionLinks(qid:string,scope:string):Promise<AtlasLink[]>{
 const cacheKey=scope+'\0'+qid
 const hit=atlasLinksCache.get(cacheKey)
 if(hit&&hit.expires>Date.now())return Promise.resolve(hit.items)
 return new Promise((resolve,reject)=>{
  atlasLinksPending.push({qid,scope,generation:accountGeneration(),resolve,reject})
  if(!atlasLinksScheduled){atlasLinksScheduled=true;queueMicrotask(()=>void flushAtlasLinks())}
 })
}

async function flushAtlasLinks(){
 atlasLinksScheduled=false
 const work=atlasLinksPending.splice(0)
 const byScope=new Map<string,AtlasLinksPending[]>()
 for(const item of work){
  const list=byScope.get(item.scope)
  if(list)list.push(item);else byScope.set(item.scope,[item])
 }
 for(const [scope,group] of byScope){
  for(let i=0;i<group.length;i+=50){
   const batch=group.slice(i,i+50)
   const current=batch.filter(p=>p.generation===accountGeneration())
   for(const p of batch)if(!current.includes(p))p.resolve([])
   if(!current.length)continue
   const uniqueIds=Array.from(new Set(current.map(p=>p.qid)))
   try{
    const qs=new URLSearchParams({exam_scope:scope})
    for(const id of uniqueIds)qs.append('ids',id)
    const res=await atlasRead<{items:Record<string,AtlasLink[]>}>('/atlas/questions/links?'+qs.toString())
    const expires=Date.now()+60_000
    for(const id of uniqueIds){
     const links=res.items?.[id]||[]
     atlasLinksCache.set(scope+'\0'+id,{items:links,expires})
     while(atlasLinksCache.size>400)atlasLinksCache.delete(atlasLinksCache.keys().next().value!)
    }
    for(const p of current){
     if(p.generation!==accountGeneration())p.resolve([])
     else p.resolve(res.items?.[p.qid]||[])
    }
   }catch(e){current.forEach(p=>p.reject(e))}
  }
 }
}

export async function atlasAccount<T>(path:string,body?:unknown):Promise<T>{
 const epoch=accountGeneration();const {reviewSession}=await import('./review');const session=await reviewSession();
 const r=await fetch('/api'+path,{method:body===undefined?'GET':'POST',credentials:'include',cache:'no-store',headers:{'content-type':'application/json','x-device-id':deviceId(),'x-learning-user':session.user_id,...(body===undefined?{}:{'x-review-csrf':session.csrf})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(epoch!==accountGeneration())throw Error('Your account changed. Reload Atlas.');
 if(!r.ok){if(r.status===401){const {accountContext,checkSessionRejected}=await import('./accountContext');await checkSessionRejected(await accountContext())}let message='Map activity could not be saved';try{const e=await r.json();message=typeof e.detail==='string'?e.detail:message}catch{}throw Error(message)}return r.json()
}
