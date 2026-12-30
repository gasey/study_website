import {Component,useLayoutEffect,type ReactNode} from 'react'
import {useLocation,useNavigationType} from 'react-router-dom'
import {scrollToResults} from '../lib/pagination'
import {CatLoader} from './CatLoader'
const positions=new Map<string,number>()
let previousPath:string|null=null
export function RouteNavigation(){
  const {key,pathname,hash}=useLocation(),navigation=useNavigationType()
  useLayoutEffect(()=>{
    const previous=history.scrollRestoration;history.scrollRestoration='manual'
    const wanted=positions.get(key)||0
    let restoring=navigation==='POP',observer:ResizeObserver|MutationObserver|null=null,timer:number|undefined
    const save=()=>{if(restoring)return;positions.set(key,window.scrollY);while(positions.size>100)positions.delete(positions.keys().next().value!)}
    const stop=()=>{observer?.disconnect();observer=null;if(timer!==undefined)clearTimeout(timer);restoring=false}
    const cancel=()=>{stop();save()}
    const restore=()=>{
      if(hash){
        let id='';try{id=decodeURIComponent(hash.slice(1))}catch{/* malformed hash */}
        const find=()=>{const target=document.getElementById(id);if(!target)return false;if(['exam-question-browser','exam-study-heading','past-paper-results','udc-test-options'].includes(id))scrollToResults(id);else target.scrollIntoView();stop();save();return true}
        if(id&&!find()){restoring=true;observer=new MutationObserver(find);observer.observe(document.body,{subtree:true,childList:true});timer=window.setTimeout(cancel,8000)}else restoring=false
      }else if(navigation==='POP'){
        const attempt=()=>{if(Math.max(0,document.documentElement.scrollHeight-window.innerHeight)<wanted)return;window.scrollTo(0,wanted);stop();save()}
        if(Math.max(0,document.documentElement.scrollHeight-window.innerHeight)>=wanted){window.scrollTo(0,wanted);stop()}
        else{restoring=true;observer=new ResizeObserver(attempt);observer.observe(document.body);timer=window.setTimeout(cancel,8000)}
      }else{restoring=false;if(previousPath!==pathname)window.scrollTo(0,0)}
      previousPath=pathname;save()
    }
    const frame=requestAnimationFrame(restore)
    window.addEventListener('scroll',save,{passive:true});window.addEventListener('pagehide',save)
    for(const event of ['wheel','touchstart','keydown'])window.addEventListener(event,cancel,{passive:true})
    return()=>{cancelAnimationFrame(frame);stop();window.removeEventListener('scroll',save);window.removeEventListener('pagehide',save);for(const event of ['wheel','touchstart','keydown'])window.removeEventListener(event,cancel);history.scrollRestoration=previous}
  },[key,pathname,hash,navigation])
  return null
}

export function WorkspaceLoading(){return <div role="status" aria-live="polite" className="mx-auto flex min-h-[55vh] max-w-shell flex-col items-center justify-center gap-4 px-6 py-12"><CatLoader size="lg" label="Opening workspace…"/><div aria-hidden="true" className="cat-indeterminate-bar"><span/></div></div>}
const CHUNK_RELOAD_KEY='finna:chunk-reload:v1'
const STALE_CHUNK_RE=/ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i

export class RouteErrorBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidCatch(error:Error){
    const msg=`${error?.name||''} ${error?.message||''}`
    if(!STALE_CHUNK_RE.test(msg))return
    try{
      const path=window.location.pathname+window.location.search
      if(sessionStorage.getItem(CHUNK_RELOAD_KEY)!==path){
        sessionStorage.setItem(CHUNK_RELOAD_KEY,path)
        window.location.reload()
      }
    }catch{/* ignore storage/reload errors */}
  }
  render(){return this.state.failed?<section role="alert" className="mx-auto min-h-[50vh] max-w-shell p-8"><h1 className="font-display text-2xl">This workspace couldn’t open</h1><p className="mt-3 text-secondary">Check your connection, then reload this page. Previously saved progress is kept.</p><button className="mt-5 min-h-[44px] rounded-pill bg-ink px-5 text-paper" onClick={()=>window.location.reload()}>Reload this page</button><a className="ml-4 text-link underline" href="/">Home</a></section>:this.props.children}
}
