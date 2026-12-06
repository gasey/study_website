import {consumeMobileReturn} from '../lib/mobileReturn'
import {safeReturnPath,resetAccountContext} from '../lib/accountContext'
import {useCallback,useEffect,useRef,useState} from 'react'
import {Link} from 'react-router-dom'
import {googleRequest} from '../components/GoogleSignIn'

function consumeWebGoogleReturn():string|null{
 try{
  const raw=sessionStorage.getItem('finna.google.return')
  sessionStorage.removeItem('finna.google.return')
  return raw?safeReturnPath(raw):null
 }catch{return null}
}

interface PendingState{
 linking:boolean
 mfa_required:boolean
 email?:string
}

export default function GoogleFinish(){
 const [pending,setPending]=useState<PendingState|null>(null)
 const [code,setCode]=useState('')
 const [error,setError]=useState('')
 const [busy,setBusy]=useState(false)
 const autoStarted=useRef(false)

 const finish=useCallback(async(mfaCode:string)=>{
  setBusy(true);setError('')
  try{
   const r=await googleRequest<{next:string}>('finish',{code:mfaCode})
   resetAccountContext()
   window.dispatchEvent(new Event('ism-auth-change'))
   window.location.assign(r.next==='/account/security'?r.next:(consumeMobileReturn()||consumeWebGoogleReturn()||'/home'))
  }catch(e){
   setError((e as Error).message)
   setBusy(false)
  }
 },[])

 useEffect(()=>{
  let live=true
  googleRequest<PendingState>('pending')
   .then(p=>{
    if(!live)return
    setPending(p)
    if(!p.linking&&!p.mfa_required&&!autoStarted.current){
     autoStarted.current=true
     void finish('')
    }
   })
   .catch(e=>{if(live)setError((e as Error).message)})
  return()=>{live=false}
 },[finish])

 const autoCompleting=Boolean(pending&&!pending.linking&&!pending.mfa_required&&busy&&!error)

 return (
  <main className="mx-auto max-w-lg px-4 py-14">
   <section className="rounded-2xl border border-hairline bg-card p-7 shadow-sm">
    <p className="text-xs font-semibold uppercase tracking-wider text-secondary">Google sign-in</p>
    <h1 className="mt-1 font-display text-3xl text-ink">
     {pending?.linking
      ?'Confirm Google linking'
      :autoCompleting
      ?'Signing you in…'
      :'Finish signing in'}
    </h1>

    {pending?.email&&(
     <p className="mt-2 text-sm text-secondary">
      Selected account: <strong className="text-ink">{pending.email}</strong>
     </p>
    )}

    {!pending&&!error&&(
     <p className="mt-5 text-sm text-secondary" role="status">Verifying your Google sign-in…</p>
    )}

    {autoCompleting&&(
     <p className="mt-5 text-sm text-secondary" role="status">Completing your Finna session. You’ll be redirected in a moment.</p>
    )}

    {pending&&!autoCompleting&&(pending.mfa_required||pending.linking||!error)&&(
     <form className="mt-5 space-y-4" onSubmit={e=>{e.preventDefault();void finish(code)}}>
      <p className="text-sm leading-relaxed text-secondary">
       {pending.linking
        ?'Link this Google identity to your current Finna account so you can sign in with one click.'
        :pending.mfa_required
        ?'Enter your 6-digit authenticator or recovery code to complete Google sign-in.'
        :'Continue to your Finna study account with this Google identity.'}
      </p>
      {pending.mfa_required&&(
       <label className="block text-sm font-semibold text-ink">
        Authenticator or recovery code
        <input
         required
         autoFocus
         autoComplete="one-time-code"
         maxLength={64}
         value={code}
         onChange={e=>setCode(e.target.value)}
         className="mt-2 min-h-11 w-full rounded-xl border border-hairline bg-paper p-3 text-base"
        />
       </label>
      )}
      <button disabled={busy} className="min-h-11 rounded-pill bg-ink px-6 py-3 text-sm font-semibold text-paper disabled:opacity-50">
       {busy?'Checking…':pending.linking?'Confirm Google link':'Continue'}
      </button>
     </form>
    )}

    {error&&(
     <div role="alert" className="mt-5 rounded-xl border border-mypick/30 bg-mypick/5 p-4 text-sm text-mypick">
      {error}
     </div>
    )}

    <div className="mt-6 flex flex-wrap gap-4 border-t border-hairline pt-4 text-sm">
     <Link to="/login" className="font-semibold text-link underline">Back to sign-in</Link>
     {pending?.linking&&<Link to="/account/security" className="text-secondary underline">Account security</Link>}
    </div>
   </section>
  </main>
 )
}
