import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import ts from 'typescript'
const source=await fs.readFile(new URL('../src/lib/adminNavigation.ts',import.meta.url),'utf8')
const output=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText
const {ADMIN_SECTIONS,CONTROL_CENTRE_SECTIONS,visibleControlCentreSections,sectionForAdminTab,canOpenAdminTab,adminTabHref}=await import('data:text/javascript;base64,'+Buffer.from(output).toString('base64'))
test('owner can reach every declared tool once through the current Control Centre',()=>{
 const n=visibleControlCentreSections([{role:'owner',subject_id:null}])
 assert.deepEqual(n.map(s=>s.id),CONTROL_CENTRE_SECTIONS.map(s=>s.id))
 const ids=n.flatMap(s=>s.tabs.map(t=>t.tab))
 assert.equal(new Set(ids).size,ids.length)
 assert.deepEqual([...ids].sort(),ADMIN_SECTIONS.map(s=>s[0]).sort())
 for(const tab of ids)assert.ok(sectionForAdminTab(tab).tabs.some(t=>t.tab===tab))
 for(const tab of ['questions','retag','workflow','exams','intake','publications','review','database','audit','quality','modules'])assert.ok(ids.includes(tab))
})
test('subject reviewers keep scoped work and do not see global inventory or owner controls',()=>{
 const grants=[{role:'reviewer',subject_id:'english'}],n=visibleControlCentreSections(grants)
 const ids=n.flatMap(s=>s.tabs.map(t=>t.tab))
 for(const id of ['overview','questions','review','reports'])assert.ok(ids.includes(id))
 for(const id of ['people','rewards','workflow','retag','intake','exams','users']){
   assert.equal(canOpenAdminTab(id,grants),false);assert.ok(!ids.includes(id))
 }
 assert.equal(canOpenAdminTab('not-a-tab',grants),false)
 assert.deepEqual(visibleControlCentreSections([]),[])
})
test('global inventory reviewers get existing inventory access without owner settings',()=>{
 const grants=[{role:'reviewer',subject_id:null}]
 assert.equal(canOpenAdminTab('retag',grants),true);assert.equal(canOpenAdminTab('exams',grants),true)
 assert.equal(canOpenAdminTab('people',grants),false)
 const url=new URL(adminTabHref('questions'),'https://study.hawayu.in')
 assert.equal(url.pathname,'/admin/bank');assert.equal(url.searchParams.get('answer_status'),'needs-review')
})
