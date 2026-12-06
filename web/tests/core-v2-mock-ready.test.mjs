import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import ts from 'typescript'
const source=await fs.readFile(new URL('../src/lib/mockReady.ts',import.meta.url),'utf8')
const output=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
const {prepareMock}=await import('data:text/javascript;base64,'+Buffer.from(output).toString('base64'))
const collection={id:'exam',title:'Synthetic exam',scorable:400,practice_count:450,answerable_count:450,section_list:[],paper_list:[]}
const base={collectionId:'exam',collection,shared:null,answerMode:'official',paperMode:'practice',requestedCount:0,requestedMinutes:0}
test('ready metadata preserves defaults and explicitly selected short duration',()=>{
 const full=prepareMock(base);assert.equal(full.request.count,100);assert.equal(full.minutes,120);assert.equal(full.marksCorrect,1);assert.equal(full.marksWrong,0)
 const short=prepareMock({...base,requestedCount:20,requestedMinutes:25});assert.equal(short.request.count,20);assert.equal(short.minutes,25)
 assert.match(full.rules,/Practice scoring/)
})
test('paper display uses the server override, key coverage and practice label',()=>{
 const paper={id:'paper',title:'Original paper',questions:80,scorable:65,practice_count:70,duration_minutes:90,marks_correct:2,marks_wrong:0.5}
 const ready=prepareMock({...base,collection:{...collection,paper_list:[paper]},paperId:'paper',requestedMinutes:25})
 assert.equal(ready.request.duration_minutes,25);assert.equal(ready.minutes,90);assert.equal(ready.marksCorrect,2);assert.equal(ready.marksWrong,0.5)
 assert.equal(ready.countLabel,'Up to 65 eligible questions from 80 in this paper');assert.match(ready.rules,/Practice scoring/)
})
test('full simulation requires readiness and displays the exact scheme revision',()=>{
 const input={...base,collection:{...collection,paper_list:[{id:'paper',title:'Original',questions:80,scorable:80}]},paperId:'paper',paperMode:'full'}
 assert.throws(()=>prepareMock(input),/not ready/)
 const ready=prepareMock({...input,readiness:{full_simulation_ready:true,appearances:80,blockers:[],scheme:{title:'Synthetic sourced scheme',edition:'2025',revision:3,paper:{duration_minutes:120,marks:160,negative_fraction:0.25}}}})
 assert.equal(ready.countLabel,'80 questions');assert.equal(ready.minutes,120);assert.equal(ready.marksCorrect,2);assert.equal(ready.marksWrong,0.5);assert.match(ready.rules,/revision 3/)
})
test('shared ready request locks the published edition and uses its own rules',()=>{
 const ready=prepareMock({...base,shared:{id:'learn_one',revision:4,title:'Shared practice',question_count:12,config:{duration_minutes:18,marks_correct:3,marks_wrong:1,answer_mode:'derived-practice'}}})
 assert.deepEqual(ready.request,{collection_id:'shared-tests',learning_test_id:'learn_one',learning_test_version:4});assert.equal(ready.minutes,18);assert.equal(ready.countLabel,'12 questions');assert.match(ready.coverage,/eligible questions/i)
})
