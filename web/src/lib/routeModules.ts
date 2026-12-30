/** Shared route loaders let keyboard/pointer intent warm code, never user data. */
export const routeModules={
  StudyHome:()=>import('../screens/FinnaHome'),CreateHub:()=>import('../screens/CreateHub'),
  Bank:()=>import('../screens/Bank'),Exams:()=>import('../screens/Exams'),ExamModule:()=>import('../screens/ExamModule'),SubjectModule:()=>import('../screens/SubjectModule'),
  Revise:()=>import('../screens/Revise'),MockRunner:()=>import('../screens/MockRunner'),Results:()=>import('../screens/Results'),
  QuestionDetail:()=>import('../screens/QuestionDetail'),
  Feed:()=>import('../screens/Feed'),Community:()=>import('../screens/Community'),Garden:()=>import('../screens/Garden'),English:()=>import('../screens/English'),
  Arithmetic:()=>import('../screens/Arithmetic'),Library:()=>import('../screens/Library'),LibrarySubject:()=>import('../screens/LibrarySubject'),
  Mizo:()=>import('../screens/Mizo'),Essay:()=>import('../screens/Essay'),Vocabulary:()=>import('../screens/Vocabulary'),
  Practice:()=>import('../screens/Practice'),Guides:()=>import('../screens/Guides'),Atlas:()=>import('../screens/Atlas'),
  Chronicle:()=>import('../screens/Chronicle'),ExamCalendar:()=>import('../screens/ExamCalendar'),
  DailyBrief:()=>import('../screens/DailyBrief'),PersonalVault:()=>import('../screens/PersonalVault'),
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
  if(path==='/'||path==='/home')return 'StudyHome'
  if(/^\/stats(\/|$)/.test(path))return 'Stats'
  if(/^\/bank\/[^/]+$/.test(path))return 'QuestionDetail'
  if(/^\/exams\/[^/]+\/mock$/.test(path))return 'MockRunner'
  if(/^\/exams\/[^/]+\/paper(?:\/|$)/.test(path))return 'PaperViewer'
  if(/^\/results\/[^/]+$/.test(path))return 'Results'
  if(/^\/exams\/[^/]+$/.test(path))return 'ExamModule'
  if(/^\/subjects\/[^/]+$/.test(path))return 'SubjectModule'
  if(/^\/library\/topics\/[^/]+$/.test(path))return 'LibraryShelf'
  if(/^\/library\/subjects\//.test(path))return 'LibrarySubject'
  if(/^\/guides(?:\/|$)/.test(path))return 'Guides'
  const routes:Record<string,keyof typeof routeModules>={'/bank':'Bank','/exams':'Exams','/practice':'Practice','/library':'Library','/english':'English','/mizo':'Mizo','/essay':'Essay','/arithmetic':'Arithmetic','/vocabulary':'Vocabulary','/community':'Community','/community/feed':'Feed','/create':'CreateHub','/desk':'StudyDesk','/profile':'Profile','/games':'Games','/revise':'Revise','/search':'GlobalSearch','/login':'AccountForm','/join':'AccountForm','/plans':'Plans','/billing':'Billing','/mistakes':'Revise','/revision':'Revise','/garden':'Garden','/atlas':'Atlas','/chronicle':'Chronicle','/calendar':'ExamCalendar','/daily-brief':'DailyBrief','/vault':'PersonalVault'}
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
