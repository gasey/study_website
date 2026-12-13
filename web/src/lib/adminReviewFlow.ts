/** Navigation only: never modifies review, publication or scoring state. */
export function nextReviewTarget<T extends {id:string}>(items:T[],total:number,offset:number,selected:string){
 const index=items.findIndex(q=>q.id===selected)
 if(index<0)return null
 if(index+1<items.length)return {kind:'question' as const,question:items[index+1]}
 if(offset+items.length<total)return {kind:'page' as const,offset:offset+items.length}
 return null
}
export function adminReadCanCoalesce(path:string){
 return path.startsWith('/admin/bank/')
  || path.startsWith('/admin/cc/')
  || path==='/admin/ops'
  || path.startsWith('/admin/leaderboard-picker/')
  || path.startsWith('/guides/admin')
  || path==='/review/taxonomy'
  || path==='/review/session'
}
export function adminReadTtl(path:string):number{
 if(path==='/review/taxonomy'||path==='/admin/bank/inventory/exams')return 300_000
 if(path==='/admin/bank/summary'||path.startsWith('/admin/bank/quality')||path.startsWith('/admin/bank/intake')||path==='/admin/cc/metrics/search'||path==='/admin/ops'||path.startsWith('/admin/leaderboard-picker/upcoming')||path==='/guides/admin')return 20_000
 if(path.startsWith('/admin/bank/questions')||path.startsWith('/admin/cc/questions/')||path==='/admin/cc/exams'||path.startsWith('/admin/bank/audit')||path.startsWith('/admin/bank/publication-history'))return 12_000
 return 0
}
export const ADMIN_TAXONOMY_TABS=['edit','questions','retag','review','people','taxonomy','quality']
