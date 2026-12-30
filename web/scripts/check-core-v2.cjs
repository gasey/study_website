// Real React 18 runner interactions; APIs are synthetic and never contact a server.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..'),wr=require('node:module').createRequire(root+'/web/package.json'),React=wr('react'),ts=wr('typescript');
const {create,act}=wr('react-test-renderer');
const events=new Map();global.window={setTimeout,clearTimeout,addEventListener(n,f){if(!events.has(n))events.set(n,new Set());events.get(n).add(f)},removeEventListener(n,f){events.get(n)?.delete(f)}};
let params={id:'udc'},search=new URLSearchParams(),navigation=[],calls=[],existing=null,failMetadata=false,startImpl,tree;
const navigate=(...args)=>navigation.push(args);
const collection={id:'udc',title:'Synthetic UDC',scorable:500,practice_count:600,answerable_count:600,section_list:[],paper_list:[]};
const session={id:'mock-one',collection_id:'udc',answer_mode:'official',paper_mode:'practice',paper_id:null,section_path:null,seconds_remaining:120,duration_seconds:120,started_at:'2026-12-04T00:00:00Z',saved_answers:{},marked_questions:[],current_position:0,questions:[{id:'q',question:'Synthetic question',options:['A','B']}]};
const api={currentMock:async()=>{calls.push('current');return existing},getCollection:async()=>{calls.push('metadata');if(failMetadata)throw Error('Metadata offline');return collection},isLaterExamCollection:()=>false,getPaperReadiness:async()=>null,startMock:async body=>{calls.push(['start',body]);return startImpl(body)},saveMockAnswer:async()=>{},submitMock:async()=>{},getMockResult:async()=>{}};
function load(file){const mod={exports:{}};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2020}}).outputText;
 new Function('module','exports','require',code)(mod,mod.exports,id=>{
  if(id==='react-router-dom')return {useParams:()=>params,useSearchParams:()=>[search],useNavigate:()=>navigate,useLocation:()=>({state:null,pathname:'/',search:''}),Link:({to,children,...rest})=>React.createElement('a',{href:to,...rest},children)};
  if(id.endsWith('/api'))return api;
  if(id.endsWith('/sharedTests'))return {...load(root+'/web/src/lib/sharedTests.ts'),getSharedTest:async()=>({id:'test-one',revision:2,title:'Published test',question_count:8,config:{duration_minutes:12,marks_correct:2,marks_wrong:0.5,answer_mode:'official'}})};
  if(id==='./review')return {};
  if(id.endsWith('/MockResultView'))return {default:()=>null,mmss:n=>String(n)};
  if(id.includes('/components/'))return new Proxy({},{get:(_,key)=>key==='AnswerOptions'?({children})=>React.createElement('div',null,children):()=>null});
  if(id.endsWith('.css'))return {};
  if(id.startsWith('.'))return load(path.resolve(path.dirname(file),id)+'.ts');return wr(id);
 });return mod.exports;
}
const Runner=load(root+'/web/src/screens/MockRunner.tsx').default;
const text=n=>typeof n==='string'?n:(n?.children||[]).map(text).join('');
const button=label=>tree.root.findAllByType('button').find(n=>text(n)===label);
async function mount(){await act(async()=>{tree?.unmount();tree=create(React.createElement(Runner))})}
function reset(){params={id:'udc'};search=new URLSearchParams();navigation=[];calls=[];existing=null;failMetadata=false;startImpl=async()=>session}
(async()=>{
 reset();await mount();assert.ok(button('Start'));assert.equal(calls.filter(Array.isArray).length,0,'mount must never POST');assert.ok(text(tree.toJSON()).includes('100 questions · 120 minutes'));
 let resolveStart;startImpl=()=>new Promise(r=>resolveStart=r);
 await act(async()=>{const click=button('Start').props.onClick;click();click()});assert.equal(calls.filter(Array.isArray).length,1,'double-click creates one request');
 await act(async()=>resolveStart(session));assert.ok(!button('Start'));assert.ok(text(tree.toJSON()).includes('Synthetic UDC'));
 reset();existing={...session,collection_id:'ldc'};await mount();assert.equal(navigation[0][0],'/exams/ldc/mock');assert.equal(calls.filter(Array.isArray).length,0);
 reset();existing=session;await mount();assert.ok(!button('Start'));assert.equal(calls.filter(Array.isArray).length,0);
 reset();startImpl=async()=>{existing=session;throw Error('Response lost')};await mount();await act(async()=>button('Start').props.onClick());assert.equal(calls.filter(Array.isArray).length,1);assert.ok(!button('Start'),'lost response reconciles created session');
 reset();startImpl=async()=>{throw Error('Offline')};await mount();await act(async()=>button('Start').props.onClick());assert.ok(button('Retry Start'));existing=session;await act(async()=>button('Retry Start').props.onClick());assert.equal(calls.filter(Array.isArray).length,1,'retry reads existing session before another POST');
 reset();failMetadata=true;await mount();assert.ok(button('Retry loading'));failMetadata=false;await act(async()=>button('Retry loading').props.onClick());assert.ok(button('Start'));assert.equal(calls.filter(Array.isArray).length,0);
 reset();params={testId:'test-one'};await mount();assert.ok(text(tree.toJSON()).includes('8 questions · 12 minutes'));assert.equal(calls.filter(Array.isArray).length,0);
 reset();await mount();startImpl=()=>new Promise(r=>resolveStart=r);await act(async()=>button('Start').props.onClick());await act(async()=>{for(const fn of events.get('ism-auth-change')||[])fn()});await act(async()=>resolveStart(session));assert.ok(button('Start'),'old account response must not restore its mock');assert.equal(navigation.length,0);
 await act(async()=>tree.unmount());
 const {studySetLink,nextStudySetLink}=load(root+'/web/src/lib/studySetLinks.ts');
 assert.equal(studySetLink('one'),'/exams/udc?view=practice&session=one#exam-question-browser');
 assert.equal(new URL(studySetLink('two','ldc'),'https://fixture.test').pathname,'/exams/ldc');
 assert.equal(new URL(nextStudySetLink({study_status:'wrong',offset:2},10,'ldc'),'https://fixture.test').searchParams.get('offset'),'2');
 const source=fs.readFileSync(root+'/web/src/lib/api.ts','utf8'),ast=ts.createSourceFile('api.ts',source,ts.ScriptTarget.Latest,true);
 const decls=[];function walk(n){if(ts.isVariableDeclaration(n)&&['startStudySet','listStudySets'].includes(n.name.getText(ast)))decls.push(n);ts.forEachChild(n,walk)}walk(ast);
 const requests=[];const funcs=new Function('req',decls.map(n=>'const '+n.getText(ast)).map(s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText).join('\n')+';return {startStudySet,listStudySets}')((url,options)=>requests.push({url,options}));
 funcs.startStudySet('ldc','key',10,{pool:'practice'});funcs.listStudySets('ldc');assert.equal(JSON.parse(requests[0].options.body).collection_id,'ldc');assert.equal(requests[1].url,'/study-sessions?collection_id=ldc');
 const {noticeLink}=load(root+'/web/src/lib/inbox.ts');assert.equal(noticeLink({discussion_post_id:12}).url,'/community?study=12');assert.equal(noticeLink({discussion_post_id:13,discussion_question_id:'q'}).url,'/bank/q?exam_scope=all&post=13#discussion');
 console.log('Core V2: 8 real mock runner interaction scenarios; explicit collection API/links and both inbox targets pass.');
})().catch(e=>{console.error(e);process.exitCode=1;tree?.unmount()});
