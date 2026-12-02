import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import './i18n'
import './utils/staleChunk'

// Collegamento della postazione magazzino (/postazione/<chiave>): stessa idea, ma qui si fa l'accesso.
const StationConnect = lazy(() => import('./pages/StationConnect'))
const stationToken = (window.location.pathname.match(/^\/postazione\/([^/?#]+)/) || [])[1]
// Solo in locale (npm run dev): anteprima della home del Freelance con dati finti — non esiste nella versione pubblicata.
const FreelanceDemo = import.meta.env.DEV ? lazy(() => import('./dev/FreelanceDemo.jsx')) : null
const isFreelanceDemo = import.meta.env.DEV && window.location.pathname === '/demo/freelance'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {isFreelanceDemo
      ? <Suspense fallback={null}><FreelanceDemo /></Suspense>
      : stationToken
        ? <Suspense fallback={null}><StationConnect token={stationToken} /></Suspense>
        : <App />}
  </React.StrictMode>
)
