/** Shared route loaders let keyboard/pointer intent warm code, never user data. */
export const routeModules={
  StudyHome:()=>import('../screens/FinnaHome'),CreateHub:()=>import('../screens/CreateHub'),
  GroupBStudy:()=>import('../screens/GroupBStudy'),
  Mes:()=>import('../screens/Mes'),
  Bank:()=>import('../screens/Bank'),Exams:()=>import('../screens/Exams'),ExamPage:()=>import('../screens/ExamPage'),ExamModule:()=>import('../screens/ExamModule'),SubjectModule:()=>import('../screens/SubjectModule'),
  Revise:()=>import('../screens/Revise'),MockRunner:()=>import('../screens/MockRunner'),Results:()=>import('../screens/Results'),
  Scoring:()=>import('../screens/Scoring'),QuestionDetail:()=>import('../screens/QuestionDetail'),
  Feed:()=>import('../screens/Feed'),Community:()=>import('../screens/Community'),Garden:()=>import('../screens/Garden'),Moderation:()=>import('../screens/Moderation'),English:()=>import('../screens/English'),
  Arithmetic:()=>import('../screens/Arithmetic'),Library:()=>import('../screens/Library'),LibrarySubject:()=>import('../screens/LibrarySubject'),
  Mizo:()=>import('../screens/Mizo'),Essay:()=>import('../screens/Essay'),
  Profile:()=>import('../screens/FinnaProfile'),PaperViewer:()=>import('../screens/PaperViewer'),
  AccountForm:()=>import('../screens/Account').then(m=>({default:m.AccountForm})),
  Billing:()=>import('../screens/Account').then(m=>({default:m.Billing})),
  Plans:()=>import('../screens/Account').then(m=>({default:m.Plans})),
  Stats:()=>import('../screens/Stats'),
  StudyDesk:()=>import('../screens/StudyDesk'),Games:()=>import('../screens/Games'),
  GlobalSearch:()=>import('../screens/GlobalSearch'),LibraryShelf:()=>import('../screens/LibraryShelf'),
}
const warmed=new Set<string>()
export function routeModule(path:string):keyof typeof routeModules|null {
  if(path==='/')return 'StudyHome'
  if(/^\/stats(\/|$)/.test(path))return 'Stats'
  if(path==='/exams/mes')return 'Mes'
  if(/^\/bank\/[^/]+$/.test(path))return 'QuestionDetail'
  if(/^\/exams\/[^/]+\/mock$/.test(path))return 'MockRunner'
  if(/^\/exams\/[^/]+\/paper(?:\/|$)/.test(path))return 'PaperViewer'
  if(/^\/results\/[^/]+$/.test(path))return 'Results'
  if(/^\/exams\/[^/]+$/.test(path))return 'ExamModule'
  if(/^\/subjects\/[^/]+$/.test(path))return 'SubjectModule'
  if(/^\/library\/topics\/[^/]+$/.test(path))return 'LibraryShelf'
  if(/^\/library\/subjects\//.test(path))return 'LibrarySubject'
  const routes:Record<string,keyof typeof routeModules>={'/group-b':'GroupBStudy','/bank':'Bank','/exams':'Exams','/library':'Library','/english':'English','/mizo':'Mizo','/essay':'Essay','/arithmetic':'Arithmetic','/feed':'StudyHome','/community':'Community','/create':'CreateHub','/desk':'StudyDesk','/profile':'Profile','/games':'Games','/revise':'Revise','/search':'GlobalSearch','/login':'AccountForm','/join':'AccountForm','/plans':'Plans','/billing':'Billing','/mistakes':'Revise','/revision':'Revise','/vocabulary':'Revise','/scoring':'Scoring','/garden':'Garden'}
  return routes[path]||null
}
export function warmRoute(href:string) {
  const connection=(navigator as Navigator&{connection?:{saveData?:boolean;effectiveType?:string}}).connection
  if(connection?.saveData||/^(slow-)?2g$/.test(connection?.effectiveType||''))return
  let url:URL;try{url=new URL(href,window.location.href)}catch{return}
  if(url.origin!==window.location.origin)return
  const name=routeModule(url.pathname)
  if(!name||warmed.has(name))return
  warmed.add(name)
  void routeModules[name]().catch(()=>warmed.delete(name))
}
