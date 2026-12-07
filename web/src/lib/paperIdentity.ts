import type {CollectionPaper} from './api'

/** Exam identity and printed paper heading are separate from a download filename. */
export function paperIdentity(
  paper: Pick<CollectionPaper,'id'|'title'|'exam'|'paper_label'> & Partial<Pick<CollectionPaper,'subject'|'paper_number'>>
) {
  const filename=paper.id.split('/').pop()?.replace(/\.pdf$/i,'').replace(/[.\s]+$/,'').replace(/_/g,' ').trim()||''
  const exam=paper.exam?.trim()||paper.title?.trim()||''
  const subject=paper.subject?.trim()||''
  const paperNum=paper.paper_number?.trim()||''
  const structuredTitle=subject?(paperNum?`Paper ${paperNum} · ${subject}`:subject):''
  const rawTitle=paper.title?.trim()||''
  const curatedTitle=rawTitle&&(!exam||!rawTitle.toLowerCase().startsWith(exam.toLowerCase()))&&!/\.pdf$/i.test(rawTitle)?rawTitle:''
  const title=paper.paper_label?.trim()||structuredTitle||curatedTitle||filename||paper.title
  return {title,exam:exam===title?'':exam,filename}
}
