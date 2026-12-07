import type { CollectionDetail, MockStart } from './api'
import type { PaperReadiness } from './bankOrganization'
import type { SharedTest } from './sharedTests'

export interface MockReady {
  request: MockStart
  title: string
  countLabel: string
  minutes: number
  marksCorrect: number
  marksWrong: number
  coverage: string
  rules: string
}

/** Display the existing start contract without creating an assessment. */
export function prepareMock(input: {
  collectionId: string; collection: CollectionDetail | null; shared: SharedTest | null
  paperId?: string; sectionPath?: string; answerMode: 'official' | 'derived-practice'
  paperMode: 'practice' | 'full'; requestedCount: number; requestedMinutes: number
  requestedMarksWrong?: number
  readiness?: PaperReadiness | null
}): MockReady {
  const {collectionId,collection,shared,paperId,sectionPath,answerMode,paperMode,requestedCount,requestedMinutes,requestedMarksWrong,readiness}=input
  if(shared)return {
    request:{collection_id:'shared-tests',learning_test_id:shared.id,learning_test_version:shared.revision},
    title:`${shared.title} · edition ${shared.revision}`,countLabel:`${shared.question_count} questions`,
    minutes:shared.config.duration_minutes,marksCorrect:shared.config.marks_correct,marksWrong:shared.config.marks_wrong,
    coverage:'Includes all eligible questions in this test.',
    rules:'Published test settings; this is a shared practice test.',
  }
  if(!collection)throw new Error('Exam details are unavailable. Please retry.')
  const paper=paperId?collection.paper_list.find(p=>p.id===paperId):undefined
  if(paperId&&!paper)throw new Error('This paper is no longer available in this exam.')
  const section=collection.section_list.find(s=>s.path===sectionPath)
  const availablePool=answerMode==='derived-practice'?(collection.practice_count||collection.answerable_count||100):(collection.scorable||100)
  // Preserve existing defaults. Choosing a shorter default needs a product decision.
  const count=paperId?Math.max(1,Math.min(200,paper?.questions||100)):Math.max(10,Math.min(200,
    Number.isFinite(requestedCount)&&requestedCount>=10?Math.round(requestedCount):Math.min(100,Math.max(20,availablePool))))
  const requestedDuration=Number.isFinite(requestedMinutes)&&requestedMinutes>=5&&requestedMinutes<=240
    ?Math.round(requestedMinutes):paper?.duration_minutes||Math.max(30,Math.min(180,Math.round(count*1.2)))
  let minutes=paper?.duration_minutes||requestedDuration
  let marksCorrect=paper?.marks_correct??1
  let marksWrong=(!paperId && Number.isFinite(requestedMarksWrong) && (requestedMarksWrong as number)>=0 && (requestedMarksWrong as number)<=1)
    ? (requestedMarksWrong as number)
    : (paper?.marks_wrong??0)
  let rules='Practice scoring. These settings do not establish an official exam scheme.'
  if(paperMode==='full'){
    const scheme=readiness?.scheme
    const spec=scheme?.paper
    if(!readiness?.full_simulation_ready||!spec?.duration_minutes||spec.marks==null||spec.negative_fraction==null||!readiness.appearances)
      throw new Error('Full-paper simulation is not ready: '+(readiness?.blockers.join('; ')||'a verified paper scheme is required.'))
    minutes=spec.duration_minutes;marksCorrect=spec.marks/readiness.appearances;marksWrong=marksCorrect*spec.negative_fraction
    rules=`${scheme!.title} · ${scheme!.edition} · scheme revision ${scheme!.revision}`
  }
  const eligible=paper?(answerMode==='official'?paper.scorable:paper.practice_count):null
  return {
    request:{collection_id:collectionId,section_path:sectionPath,paper_id:paperId,answer_mode:answerMode,paper_mode:paperMode,count,duration_minutes:requestedDuration,...(marksWrong>0&&!paperId?{marks_wrong:marksWrong}:{})},
    title:`${collection.title}${paper?' · '+(paper.paper_label||paper.title):section?' · '+section.title:''}`,
    countLabel:paperMode==='full'?`${readiness!.appearances} questions`:paper?`Up to ${eligible} eligible questions from ${paper.questions} in this paper`:`${count} questions`,
    minutes,marksCorrect,marksWrong,rules,
    coverage:'All eligible MCQs are scored automatically.',
  }
}
