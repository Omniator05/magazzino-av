import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ConfirmProvider } from './context/ConfirmProvider'
import { OperatorProvider, useOperator } from './context/OperatorContext'
import { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react'
// Pagine caricate on-demand (React.lazy), non tutte insieme in un unico
// bundle da 900KB: prima ogni pagina — anche quelle che un dato utente non
// aprirà mai (super admin, fatturazione, brasserie...) — veniva scaricata al
// primo avvio dell'app. Ora ognuna diventa un proprio chunk, richiesto solo
// quando si naviga davvero lì.
const Auth = lazy(() => import('./pages/Auth'))
const Landing = lazy(() => import('./pages/Landing'))
const Welcome = lazy(() => import('./pages/Welcome'))
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'))
const PendingApproval = lazy(() => import('./pages/PendingApproval'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Inventory = lazy(() => import('./pages/Inventory'))
const InventoryItemHistory = lazy(() => import('./pages/InventoryItemHistory'))
const Events = lazy(() => import('./pages/Events'))
import { EventDetailPage as EventDetail } from './utils/lazyPages'
const Scanner = lazy(() => import('./pages/Scanner'))
const Settings = lazy(() => import('./pages/Settings'))
const SettingsProfile = lazy(() => import('./pages/SettingsProfile'))
const SettingsModules = lazy(() => import('./pages/SettingsModules'))
const SettingsBilling = lazy(() => import('./pages/SettingsBilling'))
const SettingsUsers = lazy(() => import('./pages/SettingsUsers'))
const SettingsIntegrations = lazy(() => import('./pages/SettingsIntegrations'))
const SuperAdmin = lazy(() => import('./pages/SuperAdmin'))
const Vehicles = lazy(() => import('./pages/Vehicles'))
const Archive = lazy(() => import('./pages/Archive'))
const Tasks = lazy(() => import('./pages/Tasks'))
const Templates = lazy(() => import('./pages/Templates'))
const Calendar = lazy(() => import('./pages/Calendar'))
const WorkerHome = lazy(() => import('./pages/WorkerHome'))
const StationHome = lazy(() => import('./pages/StationHome'))
const WorkerScanner = lazy(() => import('./pages/WorkerScanner'))
const WorkerInventory = lazy(() => import('./pages/WorkerInventory'))
const WorkerCalendar = lazy(() => import('./pages/WorkerCalendar'))
// Magazziniere: su telefono il calendario a misura di pollice (WorkerCalendar),
// su computer la stessa pagina dell'admin (griglia + colonna + timeline) ma in
// sola lettura — vedi `readOnly` in Calendar.jsx.
function WorkerCalendarRoute() {
  const isMobile = useIsMobile()
  return isMobile ? <WorkerCalendar /> : <Calendar />
}
const Brasserie = lazy(() => import('./pages/Brasserie'))
const EventOrganizerHome = lazy(() => import('./pages/EventOrganizerHome'))
const NotFound = lazy(() => import('./pages/NotFound'))
const Novita = lazy(() => import('./pages/Novita'))
const FreelanceHome = lazy(() => import('./pages/FreelanceHome'))
const WorkHours = lazy(() => import('./pages/WorkHours'))
const SettingsWorkHours = lazy(() => import('./pages/SettingsWorkHours'))
const SettingsWorkHoursWorker = lazy(() => import('./pages/SettingsWorkHoursWorker'))
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'))
const TermsOfService = lazy(() => import('./pages/TermsOfService'))
const CookiePolicy = lazy(() => import('./pages/CookiePolicy'))

// Per un Freelance l'indirizzo di un evento (quello delle notifiche) apre la sua lista di carico nella home
function FreelanceEventRedirect() {
  const { id } = useParams()
  return <Navigate to={`/?view=lists&event=${encodeURIComponent(id)}`} replace />
}
import TabBar from './components/TabBar'
import { applyTheme, watchSystemTheme } from './utils/theme'
import { useIsMobile } from './hooks/useIsMobile'
import ErrorBoundary from './components/ErrorBoundary'
import LoadingBar from './components/LoadingBar'
import PageTransition from './components/PageTransition'
import OnboardingReveal from './components/OnboardingReveal'
import BillingGate from './components/BillingGate'
import QrRedirect from './components/QrRedirect'
import WhatsNewModal from './components/WhatsNewModal'
import AbsenceNotifications from './components/AbsenceNotifications'
import JoinRequestNotifications from './components/JoinRequestNotifications'
import GuidedTour from './components/GuidedTour'
import { RouteSkeleton } from './components/Skeleton'
import AbsenceEditedNotification from './components/AbsenceEditedNotification'
import ActiveShiftBadge from './components/ActiveShiftBadge'
import OfflineIndicator from './components/OfflineIndicator'
import { maybeAutoEnablePush } from './utils/pushNotifications'

// Riusato sia mentre si aspettano i dati di login sia come fallback di
// Suspense per il caricamento lazy di una pagina — stesso spinner ovunque.
function RouteLoadingFallback() {
  // Dashboard, Eventi e Magazzino mostrano la loro forma (intestazione, ricerca, righe) invece di una pagina vuota con lo spinner.
  const path = window.location.pathname.replace(/\/$/, '') || '/'
  const kind = path === '/' ? 'dashboard' : path === '/events' ? 'events' : path === '/inventory' ? 'inventory' : null
  if (kind) return <RouteSkeleton kind={kind} />
  return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100dvh', flexDirection:'column', gap:16, background:'var(--bg)' }}>
      <div style={{ width:40, height:40, border:'3px solid rgba(230,57,70,0.3)', borderTop:'3px solid var(--accent)', borderRadius:'50%', animation:'spin 0.8s linear infinite' }} />
      <p style={{ color:'var(--text2)', fontSize:14 }}>Caricamento...</p>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  )
}

// Pallino sempre visibile (angolo alto a destra) mentre un super admin sta
// "dentro" un'altra azienda (vedi enterGhostTeam in AuthContext) — un tap
// torna subito al menu con tutte le aziende. Volutamente minimo: chi lo vede
// sa già cosa significa, non serve una barra a piena larghezza con nome
// azienda e scritta "Esci" per ricordarglielo ad ogni pagina.
function GhostBanner() {
  const { ghostTeamId, exitGhostTeam, team } = useAuth()
  const navigate = useNavigate()
  if (!ghostTeamId) return null
  return (
    <button
      onClick={() => { exitGhostTeam(); navigate('/super') }}
      aria-label={`Esci dalla modalità ghost (${team?.name || '…'}) e torna al menu aziende`}
      title={`Ghost: ${team?.name || '…'} — tocca per uscire`}
      style={{
        position:'fixed', top:'calc(env(safe-area-inset-top) + 10px)', right:12, zIndex:2000,
        width:32, height:32, borderRadius:'50%',
        background:'rgba(17,24,39,0.85)', color:'white',
        display:'flex', alignItems:'center', justifyContent:'center',
        fontSize:15, border:'none', boxShadow:'0 2px 10px rgba(0,0,0,0.3)', cursor:'pointer',
      }}
    >
      👻
    </button>
  )
}

/* Magazzino dei magazzinieri: la vista completa (aggiungi/modifica/elimina) la vede chi ha il permesso. Alla postazione
   il permesso è di CHI è collegato in quel momento (badge o codice), non dell'account della postazione. */
function useCanManageInventory() {
  const { profile } = useAuth()
  const { operator } = useOperator()
  return profile?.isStation ? !!operator?.canManageInventory : !!profile?.canManageInventory
}
function WorkerInventoryRoute() {
  return useCanManageInventory() ? <Inventory /> : <WorkerInventory />
}
function WorkerInventoryHistoryRoute() {
  return useCanManageInventory() ? <InventoryItemHistory /> : <Navigate to="/inventory" replace />
}

/* Posizione di scorrimento di ogni schermata visitata (per location.key), per ripristinarla con "indietro" */
const scrollByKey = new Map()

/* Wrapper che riattiva l'animazione ad ogni cambio di route */
function AnimatedPage({ children }) {
  const { pathname, state } = useLocation()
  // Navigazioni che devono sembrare la continuazione della schermata di prima (es. colonna di Eventi → pagina intera):
  // niente dissolvenza da zero e niente rimontaggio, altrimenti per un attimo si vede una pagina vuota.
  const noFade = !!state?.noPageFade
  const [key, setKey] = useState(pathname)
  const prev = useRef(pathname)

  // Cambiando pagina si riparte sempre dall'alto: il browser tiene la posizione di scorrimento della finestra, e
  // arrivando in una pagina che non scorre (come il Calendario su computer) restava "a metà" senza modo di tornare su.
  // Con "indietro" del browser (o il tasto Indietro dell'app) si torna invece al punto dove si era: si ricorda la
  // posizione di ogni schermata (per `location.key`) e la si rimette, riprovando per qualche istante finché la
  // pagina (caricata a pezzi) non è abbastanza alta.
  const { key: locKey } = useLocation()
  const navType = useNavigationType()
  const keyRef = useRef(locKey)
  const scrolledFor = useRef(pathname)
  useEffect(() => {
    const onScroll = () => { scrollByKey.set(keyRef.current, window.scrollY) }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useLayoutEffect(() => {
    keyRef.current = locKey
    if (scrolledFor.current === pathname) return
    scrolledFor.current = pathname
    const saved = navType === 'POP' ? scrollByKey.get(locKey) : undefined
    if (!saved) { window.scrollTo(0, 0); return }
    let tries = 0
    const restore = () => {
      window.scrollTo(0, saved)
      if (Math.abs(window.scrollY - saved) > 2 && tries++ < 20) requestAnimationFrame(restore)
    }
    restore()
  }, [pathname, locKey, navType])

  useEffect(() => {
    // Ignora cambio da/verso /login (gestito dall'overlay PageTransition)
    const isLoginChange = prev.current === '/login' || pathname === '/login'
    if (!isLoginChange && prev.current !== pathname && !noFade) {
      setKey(pathname)
    }
    prev.current = pathname
  }, [pathname])

  return (
    <div key={key} className={noFade ? 'page-transition no-page-fade' : 'page-transition'}>
      {children}
    </div>
  )
}

// Presentazione del prodotto in una lingua: per chi è già dentro l'app non ha senso, si torna alla home.
function LandingLang({ lang }) {
  const { user, loading } = useAuth()
  if (loading) return <RouteLoadingFallback />
  return user ? <Navigate to="/" replace /> : <Landing lang={lang} />
}

function PrivateRoutes({ toggleTheme, theme }) {
  const { user, profile, team, loading, signupInProgress, ghostTeamId, isOwner } = useAuth()
  const { pathname, search } = useLocation()
  const onScannerRoute = pathname.endsWith('/scan')
  const onSuperAdminRoute = pathname === '/super'
  const onWelcomeRoute = pathname === '/welcome'

  // Notifiche "accese di default": un solo tentativo automatico per
  // apertura dell'app (non ad ogni cambio pagina, questo componente si
  // ri-renderizza a ogni route), appena il profilo è pronto/approvato/attivo
  // — prima di allora (PendingApproval, ecc.) non ha senso chiedere il
  // permesso. maybeAutoEnablePush gestisce da sola il resto (niente richiesta
  // se già negato, già attivo, o spento a mano in passato — vedi
  // pushNotifications.js). Deve stare PRIMA di qualunque return sotto: gli
  // hook non possono seguire un return condizionale.
  // Notifica toccata con l'app già aperta: il service worker ci dice dove andare (vedi firebase-messaging-sw.js).
  const navigate = useNavigate()
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMessage = e => {
      if (e.data?.type !== 'rc-open-url') return
      try {
        const u = new URL(e.data.url, window.location.origin)
        if (u.origin === window.location.origin) navigate(u.pathname + u.search + u.hash)
      } catch { /* indirizzo non valido: si resta dove si è */ }
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => navigator.serviceWorker.removeEventListener('message', onMessage)
  }, [navigate])
  const pushReady = !loading && !!user && !!profile && profile.approved !== false && profile.active !== false
  // Per uid (non un semplice booleano): se sullo stesso dispositivo/scheda si
  // esce e si accede con un account diverso, deve poter riprovare per quello
  // nuovo invece di restare bloccato al primo mai visto in questa sessione.
  const pushAttemptedUidRef = useRef(null)
  useEffect(() => {
    if (!pushReady || pushAttemptedUidRef.current === user.uid) return
    pushAttemptedUidRef.current = user.uid
    maybeAutoEnablePush()
  }, [pushReady, user])

  // QR di magazzino scansionato con la fotocamera normale del telefono
  // (fuori dall'app): esce subito verso il sito della squadra o quello
  // dell'app, PRIMA di qualunque controllo su login/ruolo — non ha senso
  // provare a instradarlo dentro l'app. Vedi src/components/QrRedirect.jsx.
  if (pathname === '/' && search) {
    const qrCode = new URLSearchParams(search).get('c')
    if (qrCode) return <QrRedirect teamId={new URLSearchParams(search).get('t')} />
  }

  // Durante il signup l'utente Auth esiste già ma il profilo arriva un attimo
  // dopo: senza questa attesa comparirebbe per un secondo la pagina "errore
  // con questo account" prima della Dashboard.
  if (loading || (signupInProgress && !profile)) return <RouteLoadingFallback />

  // Chi arriva sulla home senza essere loggato vede la pagina pubblica
  // (presentazione prodotto/prezzo — serve sia ai clienti che a chi deve
  // verificare l'attività, es. Stripe); qualunque altro link diretto (es.
  // /inventory condiviso per errore) va comunque dritto al login.
  if (!user) return pathname === '/' ? <Landing /> : <Navigate to="/login" replace />

  // Profilo mancante (utente Auth orfano, senza doc in profiles) — mai deve
  // ricadere sul ramo admin di default: mostra errore invece di dare accesso.
  // Un account senza profilo e con l'email non ancora confermata è quasi sempre una registrazione appena fatta il cui
  // link non è stato ancora cliccato (si può accedere con la password prima di confermare): meglio dirlo chiaro.
  if (!profile) return <PendingApproval reason={user.emailVerified ? 'unknown' : 'verify'} />

  // In attesa di approvazione (self-signup "unisciti a squadra") o account
  // disattivato da un admin — bloccato prima di qualunque route applicativa.
  if (profile.approved === false) return <PendingApproval reason="pending" />
  if (profile.active === false)   return <PendingApproval reason="inactive" />

  const KNOWN_ROLES = ['admin', 'worker', 'organizzatore-brasserie', 'organizzatore-evento', 'freelance']
  if (!KNOWN_ROLES.includes(profile.role)) return <PendingApproval reason="unknown" />

  // Pagamento fallito (era abbonato, la carta non è passata) → blocca TUTTA
  // l'app finché non lo sistema, tranne il super admin che deve poter sempre
  // entrare per assistere/sbloccare (stessa eccezione delle regole Firestore,
  // vedi hasValidBilling). Prova scaduta o abbonamento cancellato NON
  // bloccano più: da qui in poi la squadra opera nella versione gratuita
  // (limiti applicati punto per punto, vedi src/utils/planLimits.js) invece
  // di restare fuori dall'app del tutto.
  if (!profile.superAdmin && team?.billingStatus === 'past_due') return <BillingGate />

  // Freelance (personale esterno con account, funzione Pro): solo il calendario dei propri eventi, nessuna tab bar.
  // I dati glieli dà il server (api/_freelance.js); le regole Firestore gli negano l'accesso diretto.
  if (profile?.role === 'freelance') {
    return (
      <AnimatedPage>
        <Routes>
          <Route path="/" element={<FreelanceHome />} />
          {/* le notifiche puntano a /events/…: per un Freelance aprono la lista di carico di quell'evento */}
          <Route path="/events/:id" element={<FreelanceEventRedirect />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AnimatedPage>
    )
  }

  // Worker view
  if (profile?.role === 'worker') {
    return (
      <>
        <WhatsNewModal />
        {!profile?.isStation && <ActiveShiftBadge />}
        <AbsenceEditedNotification />
        <AnimatedPage>
          <Routes>
            {/* Postazione magazzino (account isStation, solo piani a pagamento): home a schermo intero con scansione */}
            <Route path="/" element={profile?.isStation ? <StationHome /> : <WorkerHome />} />
            {/* Magazziniere "senior": stesso ruolo, un permesso in più impostato
                dall'admin per singolo utente (Settings.jsx) — vede il
                magazzino completo (aggiungi/modifica/elimina, etichette,
                bauli, rotture) invece della vista di sola consultazione.
                Pensato per chi lavora davvero il magazzino ma non deve avere
                accesso a utenti/fatturazione/impostazioni squadra. */}
            <Route path="/inventory" element={<WorkerInventoryRoute />} />
            <Route path="/inventory/:itemId/history" element={<WorkerInventoryHistoryRoute />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/calendar" element={<WorkerCalendarRoute />} />
            <Route path="/work-hours" element={profile?.isStation ? <Navigate to="/" replace /> : <WorkHours />} />
            <Route path="/novita" element={<Novita />} />
            <Route path="/events/:id" element={<WorkerScanner />} />
            {/* le notifiche "lista modificata" puntano a /events/:id/scan: per i magazzinieri è la stessa pagina */}
            <Route path="/events/:id/scan" element={<WorkerScanner />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AnimatedPage>
        {/* Lo scanner del magazziniere (/events/:id) è a tutto schermo: c'è già il
            bottone indietro, la tab bar distrae e ruba spazio. */}
        {!onScannerRoute && !/^\/events\/[^/]+$/.test(pathname) && <TabBar />}
      </>
    )
  }

  // Organizzatore Brasserie — accesso solo alla propria sezione, nessuna tab bar
  if (profile?.role === 'organizzatore-brasserie') {
    return (
      <>
        <WhatsNewModal />
        <AnimatedPage>
          <Routes>
            <Route path="/" element={<Brasserie />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AnimatedPage>
      </>
    )
  }

  // Organizzatore evento (generico, un evento specifico) — accesso solo alla propria sezione, nessuna tab bar
  if (profile?.role === 'organizzatore-evento') {
    return (
      <>
        <WhatsNewModal />
        <AnimatedPage>
          <Routes>
            <Route path="/" element={<EventOrganizerHome />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </AnimatedPage>
      </>
    )
  }

  // Admin view — unico ramo rimasto: role è garantito 'admin' dal controllo
  // KNOWN_ROLES sopra (nessun fallback implicito su ruoli sconosciuti).
  // Il super admin resta sempre in questo ramo anche in modalità ghost (il
  // suo profile.role non cambia mai): il banner segnala solo dove opera.

  // Un super admin non deve mai vedere la propria dashboard personale prima
  // di aver scelto (o auto-scelto, se ce n'è una sola — vedi AuthContext)
  // un'azienda in cui operare: finché non l'ha fatto resta su /super.
  if (profile?.superAdmin && !ghostTeamId && pathname !== '/super') {
    return <Navigate to="/super" replace />
  }

  return (
    <>
      <WhatsNewModal />
      <AbsenceNotifications />
      <JoinRequestNotifications />
      <GuidedTour />
      <AbsenceEditedNotification />
      <ActiveShiftBadge />
      <GhostBanner />
      <AnimatedPage>
        <Routes>
          <Route path="/" element={<Dashboard toggleTheme={toggleTheme} theme={theme} />} />
          <Route path="/inventory" element={<Inventory />} />
          <Route path="/inventory/:itemId/history" element={<InventoryItemHistory />} />
          <Route path="/scanner" element={<Scanner />} />
          <Route path="/events" element={<Events />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/archive" element={<Archive />} />
          <Route path="/events/:id" element={<EventDetail />} />
          <Route path="/events/:id/scan" element={<WorkerScanner />} />
          <Route path="/novita" element={<Novita />} />
          <Route path="/admin/settings" element={<Settings />} />
          <Route path="/admin/settings/profile" element={<SettingsProfile />} />
          <Route path="/admin/settings/modules" element={<SettingsModules />} />
          <Route path="/admin/settings/billing" element={isOwner ? <SettingsBilling /> : <Navigate to="/admin/settings" replace />} />
          <Route path="/admin/settings/users" element={<SettingsUsers />} />
          <Route path="/admin/settings/integrations" element={<SettingsIntegrations />} />
          <Route path="/admin/settings/work-hours" element={<SettingsWorkHours />} />
          <Route path="/admin/settings/work-hours/:workerId" element={<SettingsWorkHoursWorker />} />
          <Route path="/super" element={<SuperAdmin />} />
          <Route path="/welcome" element={<Welcome />} />
          <Route path="/vehicles" element={<Vehicles />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/templates" element={<Templates />} />
          <Route path="/work-hours" element={<WorkHours />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </AnimatedPage>
      {!onScannerRoute && !onSuperAdminRoute && !onWelcomeRoute && <TabBar toggleTheme={toggleTheme} theme={theme} />}
    </>
  )
}

export default function App() {
  // Il tema (chiaro/scuro/automatico) lo imposta PRIMA del primo paint lo
  // script in index.html (altrimenti ci sarebbe un lampo dei token di default);
  // qui si riallinea e si segue il sistema se la scelta è "automatico". Il
  // cambio manuale avviene dal Profilo (utils/theme.js).
  const theme = 'light'
  const toggleTheme = () => {}
  useEffect(() => { applyTheme(); return watchSystemTheme() }, [])

  return (
    <AuthProvider>
      <ConfirmProvider>
        <OperatorProvider>
        <BrowserRouter>
          <LoadingBar />
          <OfflineIndicator />
          <PageTransition />
          <OnboardingReveal />
          {/* Un solo confine Suspense in cima basta: cattura il caricamento
              lazy di QUALSIASI pagina, anche quelle annidate nelle <Routes>
              interne di PrivateRoutes più sotto — non serve ripeterlo lì. */}
          <ErrorBoundary>
          <Suspense fallback={<RouteLoadingFallback />}>
            <Routes>
              <Route path="/login" element={<Auth initialMode="login" />} />
              <Route path="/signup" element={<Auth initialMode="signup" />} />
              {/* Link nell'email di conferma: crea la squadra e fa entrare (pubblica: chi arriva non è ancora loggato) */}
              <Route path="/verify" element={<VerifyEmail />} />
              {/* Pagina pubblica nelle altre lingue (la home "/" è l'italiano): indirizzi propri, indicizzabili */}
              <Route path="/en" element={<LandingLang lang="en" />} />
              <Route path="/pt" element={<LandingLang lang="pt" />} />
              <Route path="/ar" element={<LandingLang lang="ar" />} />
              <Route path="/de" element={<LandingLang lang="de" />} />
              {/* Pagine legali: sempre raggiungibili, loggati o no — stesso
                  motivo per cui login/signup sono qui e non dentro
                  PrivateRoutes (che richiederebbe di essere autenticati). */}
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/terms" element={<TermsOfService />} />
              <Route path="/cookie-policy" element={<CookiePolicy />} />
              <Route path="/*" element={<PrivateRoutes toggleTheme={toggleTheme} theme={theme} />} />
            </Routes>
          </Suspense>
          </ErrorBoundary>
        </BrowserRouter>
        </OperatorProvider>
      </ConfirmProvider>
    </AuthProvider>
  )
}
