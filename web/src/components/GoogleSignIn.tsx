import {mobileReturn} from '../lib/mobileReturn'
import {accountContext,safeReturnPath} from '../lib/accountContext'
import {extractApiError} from '../lib/extractError'
import {isCapacitorNative} from '../lib/nativeBridge'
import {useEffect,useState} from 'react'

export interface GoogleAuthConfig{
 enabled:boolean
 linked?:boolean
 has_password?:boolean
}

export async function googleRequest<T>(path:string,body?:unknown):Promise<T>{
 const identity=await accountContext()
 const response=await fetch('/api/auth/google/'+path,{
  method:body===undefined?'GET':'POST',
  credentials:'include',
  headers:{'Content-Type':'application/json',...(body===undefined?{}:{'x-review-csrf':identity.csrf||''})},
  cache:'no-store',
  ...(body===undefined?{}:{body:JSON.stringify(body)}),
 })
 let data:any=null
 try{data=await response.json()}catch{/* non-JSON error page */}
 if(!response.ok)throw new Error(extractApiError(data,response.statusText,'Google sign-in failed. Please try again.'))
 return data
}

function GoogleMark(){
 return (
  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0">
   <path fill="#4285F4" d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z"/>
   <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z"/>
   <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z"/>
   <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z"/>
  </svg>
 )
}

export default function GoogleSignIn({
 link=false,
 referralCode,
 disabled=false,
 onBusyChange,
 onEnabledChange,
}:{
 link?:boolean
 referralCode?:string
 disabled?:boolean
 onBusyChange?:(busy:boolean)=>void
 onEnabledChange?:(enabled:boolean)=>void
}){
 const [cfg,setCfg]=useState<GoogleAuthConfig|null>(null)
 const [error,setError]=useState('')
 const [notice,setNotice]=useState('')
 const [busy,setBusy]=useState(false)
 const nativeApp=isCapacitorNative()

 useEffect(()=>{
  if(nativeApp){
   onEnabledChange?.(false)
   return
  }
  let live=true
  googleRequest<GoogleAuthConfig>('config')
   .then(x=>{
    if(!live)return
    setCfg(x)
    onEnabledChange?.(x.enabled)
   })
   .catch(()=>{
    if(live)onEnabledChange?.(false)
   })
  return()=>{live=false}
 },[nativeApp,onEnabledChange])

 async function start(){
  if(busy||disabled)return
  if(!link){
   const rawNext=new URLSearchParams(window.location.search).get('next')
   const next=mobileReturn(rawNext)
   if(next){
    sessionStorage.setItem('ism-mobile-return',next)
    sessionStorage.removeItem('finna.google.return')
   }else{
    sessionStorage.removeItem('ism-mobile-return')
    if(rawNext)sessionStorage.setItem('finna.google.return',safeReturnPath(rawNext))
    else sessionStorage.removeItem('finna.google.return')
   }
  }
  setBusy(true);onBusyChange?.(true);setError('');setNotice('')
  try{
   const r=await googleRequest<{url:string}>('start',{action:link?'link':'login',...(!link&&referralCode?{referral_code:referralCode}:{})})
   window.location.assign(r.url)
  }catch(e){
   setError((e as Error).message)
   setBusy(false);onBusyChange?.(false)
  }
 }

 async function unlink(){
  if(busy||disabled)return
  setBusy(true);onBusyChange?.(true);setError('');setNotice('')
  try{
   await googleRequest<{linked:boolean}>('unlink',{})
   setCfg(prev=>prev?{...prev,linked:false}:prev)
   setNotice('Google sign-in has been unlinked from this account.')
   window.dispatchEvent(new Event('ism-auth-change'))
  }catch(e){
   setError((e as Error).message)
  }finally{
   setBusy(false);onBusyChange?.(false)
  }
 }

 if(nativeApp||!cfg?.enabled)return null

 if(link){
  return (
   <section className="at-card">
    <div className="at-card-head">
     <div>
      <h2>Google sign-in</h2>
      <p>
       {cfg.linked
        ?'You can sign in to this account with your linked Google identity.'
        :'Link a Google account for faster one-click sign-in. Existing progress stays with this account.'}
      </p>
     </div>
     <span className={`finna-st-pill ${cfg.linked?'finna-st-pill--green':'finna-st-pill--gray'}`}>
      {cfg.linked?'Linked':'Not linked'}
     </span>
    </div>
    {cfg.linked?(
     <div className="mt-3 flex flex-wrap items-center gap-3">
      {cfg.has_password?(
       <button type="button" disabled={busy||disabled} onClick={()=>void unlink()} className="finna-st-btn disabled:opacity-50">
        {busy?'Unlinking…':'Unlink Google'}
       </button>
      ):(
       <p className="text-xs text-secondary">This account signs in exclusively with Google (no password set).</p>
      )}
     </div>
    ):(
     <div className="mt-3">
      <button
       type="button"
       disabled={busy||disabled}
       onClick={()=>void start()}
       className="inline-flex min-h-11 items-center justify-center gap-2.5 rounded-pill border border-hairline bg-paper px-5 py-2.5 text-sm font-semibold text-ink transition hover:border-ink disabled:opacity-50"
      >
       <GoogleMark/>
       <span>{busy?'Opening Google…':'Link Google to this account'}</span>
      </button>
      <p className="mt-2 text-xs text-secondary">Requires a recent sign-in and your authenticator if enabled.</p>
     </div>
    )}
    {notice&&<p role="status" className="finna-st-notice mt-3">{notice}</p>}
    {error&&<p role="alert" className="at-inline-err mt-3">{error}</p>}
   </section>
  )
 }

 return (
  <div className="my-5">
   <button
    type="button"
    disabled={busy||disabled}
    onClick={()=>void start()}
    className="inline-flex min-h-11 w-full items-center justify-center gap-2.5 rounded-pill border border-hairline bg-card px-5 py-3 text-sm font-semibold text-ink disabled:opacity-50"
   >
    <GoogleMark/>
    <span>{busy?'Opening Google…':'Continue with Google'}</span>
   </button>
   {error&&<p role="alert" className="mt-3 text-sm text-mypick">{error}</p>}
  </div>
 )
}
