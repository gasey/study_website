import type {CollectionPaper, GroupBStudyArea} from './api'

export type GroupBContentScope='common'|'specialist'|'all'
export const isGroupB=(id:string)=>id==='group-b-gazetted'||id==='group-b-non-gazetted'
export function contentScope(value:string|null):GroupBContentScope{
  return value==='specialist'||value==='all'?value:'common'
}
const preferenceKey=(collectionId:string)=>`finna:group-b:content-scope:${collectionId}`
export function effectiveContentScope(collectionId:string,params:URLSearchParams):GroupBContentScope{
  const explicit=params.get('content_scope')
  if(explicit!==null)return contentScope(explicit)
  try{return contentScope(window.localStorage.getItem(preferenceKey(collectionId)))}catch{return 'common'}
}
export function saveContentScope(collectionId:string,scope:GroupBContentScope){
  try{window.localStorage.setItem(preferenceKey(collectionId),scope)}catch{/* Browsing still works without storage. */}
}
export function studyAreaForScope(scope:GroupBContentScope,paperId?:string):GroupBStudyArea|undefined{
  if(paperId)return undefined // Opening an original paper shows its full permitted contents.
  return scope==='common'?'reviewed-common':scope==='specialist'?'technical':undefined
}
// Display families only: original source titles, recruitment classification and
// paper membership remain authoritative. Combined and departmental routes stay separate.
export const normalizeExamSearch=(value:string)=>value.normalize('NFKD').toLowerCase().replace(/[’‘']/g,'').replace(/[^a-z0-9]+/g,' ').trim()
function groupLabel(paper:CollectionPaper){
  return paper.exam?.trim().replace(/\s*[-–]\s*Paper\s+(?:[IVX]+|\d+)\s*\([^)]*\)\s*$/i,'').trim()||null
}
function legacyKey(paper:CollectionPaper){const label=groupLabel(paper);return label?`exam:${label.replace(/\s+/g,' ').toLocaleLowerCase()}`:`paper:${paper.id}`}
function family(paper:CollectionPaper):{id:string;title:string}{
  const label=groupLabel(paper)||paper.title
  const text=normalizeExamSearch(label)
  const known=(id:string,title:string)=>({id,title})
  if(text.includes('departmental examination'))return text.includes('sub inspector')?known('excise-departmental-common','Excise departmental · Inspector & Sub-Inspector'):known('excise-departmental-inspector','Excise departmental · Inspector')
  if(text.includes('gazetted general services')&&!text.includes('non gazetted'))return known('combined-gazetted','Combined Gazetted · Excise & Finance')
  if(text.includes('assistant grade')&&(text.includes('udc')||text.includes('upper division clerk')))return known('assistant-udc','Assistant Grade & UDC · Combined')
  if((text.includes('accounts officer')||text.includes('aao'))&&text.includes('field'))return known('accounts-field','Accounts Officers & Field Facilitator · Combined')
  if(text.includes('sub inspector')&&text.includes('receptionist'))return known('si-receptionist','Sub-Inspector FCS&CA & Receptionist · Combined')
  if(text.includes('assistant leso'))return known('assistant-leso','Assistant LESO')
  if(text.includes('circle education officer'))return known('circle-education','Circle Education Officer')
  if(text.includes('cooperative audit officer'))return known('cooperative-audit','Cooperative Audit Officer')
  if(text.includes('sericulture extension officer'))return known('sericulture-extension','Sericulture Extension Officer')
  if(text.includes('tourist officer'))return known('tourist-officer','Tourist Officer')
  if(text.includes('librarian'))return known('librarian','Librarian')
  if(text.includes('inspector')&&text.includes('excise'))return known('excise-inspector','Inspector of Excise')
  if(text.includes('sub inspector of statistic'))return known('sub-inspector-statistics','Sub-Inspector of Statistics')
  if(text.includes('inspector of statistics'))return known('inspector-statistics','Inspector of Statistics')
  if(text.includes('motor vehicle inspector'))return known('mvi','Motor Vehicle Inspector (MVI)')
  if(text.includes('radiotherapy'))return known('radiotherapy','Radiotherapy Technologist')
  if(text.includes('medical record technician'))return known('medical-records','Medical Record Technician')
  if(text.includes('dialysis technologist'))return known('dialysis','Dialysis Technologist')
  if(text.includes('laboratory technician'))return known('laboratory','Laboratory Technician')
  if(text.includes('tutor')&&text.includes('warden'))return known('tutor-warden','Tutor & Warden')
  if(text.includes('x ray technician'))return known('x-ray','X-Ray Technician')
  if(text.includes('pharmacist'))return known('pharmacist','Pharmacist')
  if(/\b(staff nurse|nursing officer)\b/.test(text))return known('staff-nurse','Staff Nurse')
  if(text.includes('instructor')&&text.includes('iti'))return known('iti','ITI Instructor')
  if(/\b(junior engineer|junior engr|je)\b/.test(text))return known('junior-engineer','Junior Engineer (JE)')
  if(text.includes('language interpreter'))return known('language-interpreter','Language Interpreter')
  if(text.includes('surveyor'))return known('surveyor','Surveyor')
  if(text.includes('stenographer'))return known('stenographer','Stenographer Grade II')
  if(text.includes('circle officer'))return known('circle-officer','Circle Officer')
  if(text.includes('research investigator'))return known('research-investigator','Research Investigator')
  if(text.includes('sub inspector of police'))return known('police-si','Sub-Inspector of Police (UB)')
  if(text.includes('junior accounts officer')||text.includes('jao'))return known('jao','Junior Accounts Officer (JAO)')
  if(/\b(u d c|udc|upper division clerk)\b/.test(text))return known('udc','Upper Division Clerk (UDC)')
  if(text.includes('assistant grade')||/post of assistant under/.test(text))return known('assistant','Assistant Grade')
  if(text.includes('cgsle'))return known('cgsle','Combined Graduate Level (CGSLE)')
  if(text.includes('non gazetted')||text.includes('group b ng'))return text.includes('technical')?known('technical-common','Non-Gazetted Technical · Shared papers'):known('combined-ng','Combined Non-Gazetted · Shared papers')
  // Unknown posts stay distinct; do not guess their recruitment identity.
  return {id:`source:${normalizeExamSearch(label)}`,title:label}
}
export function examGroupKey(paper:CollectionPaper){return `family:${family(paper).id}`}
export function examGroups(papers:CollectionPaper[]){
  const groups=new Map<string,{key:string;title:string;papers:CollectionPaper[];years:number[];aliases:string[]}>()
  for(const paper of papers){
    const key=examGroupKey(paper)
    const current=groups.get(key)||{key,title:family(paper).title,papers:[],years:[],aliases:[]}
    current.papers.push(paper)
    if(paper.year&&!current.years.includes(paper.year))current.years.push(paper.year)
    current.aliases.push(legacyKey(paper))
    groups.set(key,current)
  }
  return [...groups.values()].map(group=>({...group,aliases:[...new Set(group.aliases)],years:group.years.sort((a,b)=>b-a)})).sort((a,b)=>a.title.localeCompare(b.title))
}
export function findExamGroup(papers:CollectionPaper[],key:string){return examGroups(papers).find(group=>group.key===key||group.aliases.includes(key))}
export function matchesExamGroup(group:ReturnType<typeof examGroups>[number],query:string){
  const text=normalizeExamSearch(`${group.title} ${group.years.join(' ')} ${group.papers.map(p=>`${p.exam||''} ${p.title} ${p.subject||''}`).join(' ')}`)
  return normalizeExamSearch(query).split(' ').filter(Boolean).every(token=>text.includes(token))
}

export const GROUP_B_EXAM_MODULES:Record<string,string>={
  "family:accounts-field": "aao-t-w-aaao-field-facilitator-2",
  "family:assistant": "assistant",
  "family:assistant-udc": "assistant-udc-combined",
  "family:circle-officer": "circle-officer",
  "family:cgsle": "cgsle",
  "family:combined-ng": "combined-non-gazetted",
  "family:dialysis": "dialysis-technologist",
  "family:inspector-statistics": "inspector-of-statistics-under-pl",
  "family:iti": "iti-instructor-2026",
  "family:jao": "junior-accounts-officer",
  "family:junior-engineer": "junior-engineer",
  "family:laboratory": "lab-technician",
  "family:language-interpreter": "language-interpreter",
  "family:medical-records": "medical-record-technician-un-mim",
  "family:mvi": "motor-vehicle-inspector",
  "family:technical-common": "non-gazetted-technical-shared",
  "family:pharmacist": "pharmacist",
  "family:radiotherapy": "radiotherapy-under-h-fw-april-20",
  "family:research-investigator": "research-investigator",
  "family:stenographer": "stenographer",
  "family:si-receptionist": "si-receptionist-combined",
  "family:police-si": "sub-inspector-police",
  "family:sub-inspector-statistics": "sub-inspector-of-statistic-janua",
  "family:surveyor": "surveyor-under-land-revenue-sett",
  "family:tutor-warden": "tutor-warden",
  "family:udc": "udc",
  "family:x-ray": "x-ray-technician",
  "family:assistant-leso": "assistant-leso-april-2026",
  "family:circle-education": "circle-education-officer",
  "family:combined-gazetted": "combined-gazetted",
  "family:cooperative-audit": "cooperative-audit-officer",
  "family:excise-departmental-inspector": "excise-departmental-inspector",
  "family:excise-departmental-common": "excise-departmental-common",
  "family:excise-inspector": "inspector-of-excise",
  "family:librarian": "librarian-under-h-fw-dept",
  "family:sericulture-extension": "sericulture-extension-officer-se",
  "family:tourist-officer": "tourist-officer-2012"
}

export const GROUP_B_MODULE_TITLES:Record<string,string>={
  "aao-t-w-aaao-field-facilitator-2": "Accounts Officers & Field Facilitator \u00b7 Combined",
  "assistant": "Assistant Grade",
  "assistant-udc-combined": "Assistant Grade & UDC \u00b7 Combined",
  "circle-officer": "Circle Officer",
  "cgsle": "Combined Graduate Level (CGSLE)",
  "combined-non-gazetted": "Combined Non-Gazetted \u00b7 Shared papers",
  "dialysis-technologist": "Dialysis Technologist",
  "inspector-of-statistics-under-pl": "Inspector of Statistics",
  "iti-instructor-2026": "ITI Instructor",
  "junior-accounts-officer": "Junior Accounts Officer (JAO)",
  "junior-engineer": "Junior Engineer (JE)",
  "lab-technician": "Laboratory Technician",
  "language-interpreter": "Language Interpreter",
  "medical-record-technician-un-mim": "Medical Record Technician",
  "motor-vehicle-inspector": "Motor Vehicle Inspector (MVI)",
  "non-gazetted-technical-shared": "Non-Gazetted Technical \u00b7 Shared papers",
  "pharmacist": "Pharmacist",
  "radiotherapy-under-h-fw-april-20": "Radiotherapy Technologist",
  "research-investigator": "Research Investigator",
  "stenographer": "Stenographer Grade II",
  "si-receptionist-combined": "Sub-Inspector FCS&CA & Receptionist \u00b7 Combined",
  "sub-inspector-police": "Sub-Inspector of Police (UB)",
  "sub-inspector-of-statistic-janua": "Sub-Inspector of Statistics",
  "surveyor-under-land-revenue-sett": "Surveyor",
  "tutor-warden": "Tutor & Warden",
  "udc": "Upper Division Clerk (UDC)",
  "x-ray-technician": "X-Ray Technician",
  "assistant-leso-april-2026": "Assistant LESO",
  "circle-education-officer": "Circle Education Officer",
  "combined-gazetted": "Combined Gazetted \u00b7 Excise & Finance",
  "cooperative-audit-officer": "Cooperative Audit Officer",
  "excise-departmental-inspector": "Excise departmental \u00b7 Inspector",
  "excise-departmental-common": "Excise departmental \u00b7 Inspector & Sub-Inspector",
  "inspector-of-excise": "Inspector of Excise",
  "librarian-under-h-fw-dept": "Librarian",
  "sericulture-extension-officer-se": "Sericulture Extension Officer",
  "tourist-officer-2012": "Tourist Officer"
}
