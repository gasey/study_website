import {accountContext} from './lib/accountContext'
import {installContentProtection} from './lib/contentProtection'
import {applyStudyTheme,getStudyTheme} from './lib/theme'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './styles/index.css'
import './styles/exam-paper.css'
import './styles/finna.css'
import './styles/finna-mobile.css'
import './styles/finna-home.css'
import './styles/finna-phone.css'

applyStudyTheme(getStudyTheme())
installContentProtection()
// Prime session status in parallel with route chunk loading and public catalog
// fetches instead of blocking initial React mount on /api/auth/session.
void accountContext().catch(()=>null)
if (
  import.meta.env.PROD &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  !window.location.pathname.startsWith('/admin')
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
