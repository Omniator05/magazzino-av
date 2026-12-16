import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { db } from '../firebase'
import { doc, onSnapshot, updateDoc, getDoc, getDocs, collection, query, where, orderBy, runTransaction } from 'firebase/firestore'
import { parseScannedCode } from '../utils/generateCode'
import { useModalDrag } from '../hooks/useModalDrag'
import { useModalScrollLock } from '../hooks/useModalScrollLock'
import { useKeyboardWedgeScanner } from '../hooks/useKeyboardWedgeScanner'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { Check, Truck, Unload, Warn } from '../components/Icon'
import { logItemActivity } from '../utils/itemActivity'
import { notifyTeamPush } from '../utils/pushNotifications'
import { useLongPress } from '../hooks/useLongPress'
import { useIsMobile } from '../hooks/useIsMobile'
import { useOperator } from '../context/OperatorContext'
import { MAIN_LIST_ID, rowListId, getEventLists, hasMultipleLists, resolveScanRow, isScanCandidate } from '../utils/eventLists'
import { isProPlan, FREE_LIMITS, promptLimitReached } from '../utils/planLimits'
import { useConfirm } from '../context/ConfirmProvider'
import { syncKitAwareInventory, writeOffConsumable, closeInstallationEvent, rentReadyToClose } from '../utils/kitInventory'
import CloseInstallationModal from '../components/CloseInstallationModal'
import { useCategories } from '../hooks/useCategories'
import EventPowerPatch from '../components/EventPowerPatch'
import { todayStr } from '../utils/workHours'
import { matchesSearch } from '../utils/search'
import { mergeKey, mergeEqualRows, membersOf, memberIds, lineProgress, applyGroupChange, splitAcross, mergedLabels } from '../utils/mergeRows'

// Sentinella solo-UI (non un vero id di lista, mai scritta su Firestore):
// in fase Scarico la sera si butta tutto nei furgoni senza attenzione a
// quale lista appartenga, quindi lì le liste si riuniscono in un'unica vista
// di scansione per default, coi bottoni lista che restano solo come filtro
// facoltativo. Pronto/Carico restano invece separati per lista come prima.
const ALL_LISTS_ID = '__all__'

export default function WorkerScanner() {
  const { t } = useTranslation()
  const { id } = useParams()
  const { user, profile, teamId, team, isOwner } = useAuth()
  const { names: catNames, iconOf, groupOf } = useCategories()   // categorie scelte dalla squadra
  // Alla Postazione magazzino chi lavora è l'operatore del badge, non l'account del PC: le azioni
  // registrate nello storico portano il suo nome. Altrove è l'utente normale.
  const { operator, requireOperator } = useOperator()
  const actor = operator ? { userId: operator.userId, profile: { name: operator.name } } : { userId: user?.uid, profile }
  const navigate = useNavigate()
  const confirm = useConfirm()
  const location = useLocation()
  // Popup dedicato "pieno/consumato" per il rientro dei consumabili — non il
  // confirm() generico dell'app (quello usa il rosso d'accento anche per la
  // scelta positiva, qui invece il rosso deve restare riservato a
  // eliminare/azioni negative: verde per "pieno", rosso tenue per "consumato".
  const [consumableConfirm, setConsumableConfirm] = useState(null) // { name } | null
  const consumableResolverRef = useRef(null)
  const askConsumableIntact = (name) => new Promise(resolve => {
    consumableResolverRef.current = resolve
    setConsumableConfirm({ name })
  })
  const resolveConsumableConfirm = (intact) => {
    setConsumableConfirm(null)
    consumableResolverRef.current?.(intact)
    consumableResolverRef.current = null
  }
  // Popup "oggetto già caricato altrove o rotto" — stesso pattern del popup
  // consumabili sopra: chiede PRIMA di scrivere, non si può aprire un popup
  // e aspettare dentro una transazione Firestore.
  const [loadConflict, setLoadConflict] = useState(null) // { name, reason:'loaded'|'broken' } | null
  const loadConflictResolverRef = useRef(null)
  const askLoadConflict = (name, reason) => new Promise(resolve => {
    loadConflictResolverRef.current = resolve
    setLoadConflict({ name, reason })
  })
  const resolveLoadConflict = (choice) => {
    setLoadConflict(null)
    loadConflictResolverRef.current?.(choice)
    loadConflictResolverRef.current = null
  }
  // Se arriviamo da /events/:id/scan (admin) torniamo all'evento, altrimenti alla home worker
  const backPath = location.pathname.endsWith('/scan') ? `/events/${id}` : '/'
  const [event, setEvent] = useState(null)
  const [vehicles, setVehicles] = useState([])
  const [itemDetails, setItemDetails] = useState({}) // id/itemRef → { location, notes, components } dal catalogo
  const resolvedItemDetailIdsRef = useRef(new Set())
  const [scanning, setScanning] = useState(false)
  const [lastScan, setLastScan] = useState(null)
  // Fase di partenza 'pronto' — corretta appena arrivano i dati reali
  // dell'evento (vedi l'effetto "fase iniziale" più sotto): NON è più
  // ricordata per dispositivo (era in localStorage, quindi un magazziniere
  // diverso da chi aveva finito il carico si ritrovava sempre a ripartire da
  // capo e a rivedere i popup "tutto pronto/caricato" anche a lavoro già
  // fatto). Ora si deriva da dati condivisi (Firestore), uguale per tutti.
  const [mode, setMode] = useState('pronto') // 'pronto' | 'load' | 'return'
  // Lista di carico su cui si sta lavorando (liste multiple, vedi utils/eventLists.js).
  // Si apre SEMPRE sulla vista unita di tutte le liste (ALL_LISTS_ID): le liste
  // singole sono solo un filtro facoltativo. Così nessuno scansiona per
  // sbaglio "sulla lista sbagliata" senza accorgersene.
  // Un link può chiedere una lista precisa (?list=…, es. dal task "prepara il
  // furgone" con lista collegata); se non c'è o non esiste, "Tutte".
  const [activeListId, setActiveListId] = useState(() => new URLSearchParams(window.location.search).get('list') || ALL_LISTS_ID)
  const [returnShake, setReturnShake] = useState(false)
  const [phaseBlockedMsg, setPhaseBlockedMsg] = useState('')
  // Avviso "lista X completata, passo a Y" (vedi effetto più sotto) — solo
  // testo, non blocca nulla come phaseBlockedMsg sopra.
  const [listSwitchMsg, setListSwitchMsg] = useState('')
  const [error, setError] = useState(null)
  const [saveError, setSaveError] = useState('')
  const [listChangedMsg, setListChangedMsg] = useState('')
  // Sovrascritture ottimistiche per pronto/carico/rientro/mancante: senza,
  // il bottone resta fermo fino al giro di andata/ritorno della transazione
  // Firestore (fino a un secondo con la connessione del magazzino) — con
  // questa mappa il bottone cambia subito al tocco.
  //
  // La sovrascrittura NON si toglie appena la transazione risponde: il
  // listener onSnapshot che aggiorna "event" arriva quasi subito dopo, ma
  // non è garantito essere già arrivato in quell'istante — toglierla troppo
  // presto faceva "sbattere" il bottone indietro al valore vecchio per un
  // istante e poi di nuovo al nuovo. Si toglie invece quando il dato vero
  // (dal listener) la raggiunge — vedi l'effect subito sotto — così sparisce
  // senza che il valore visualizzato cambi.
  const [pendingOverrides, setPendingOverrides] = useState({})
  // Specchio in un ref (letto nel setTimeout di setOptimistic sotto): serve
  // per sapere, quando scatta la rete di sicurezza, se la sovrascrittura è
  // ANCORA lì (transazione mai risolta) invece di leggere lo stato con un
  // altro setPendingOverrides — evitare effetti collaterali dentro un
  // updater di stato, che in StrictMode può essere invocato due volte.
  const pendingOverridesRef = useRef({})
  useEffect(() => { pendingOverridesRef.current = pendingOverrides }, [pendingOverrides])
  // Online/offline "congelato" in un ref: letto da clearOptimistic, che può
  // scattare dentro un catch asincrono dove un valore di stato chiuso nella
  // closure sarebbe quello di quando il tap è partito, non quello attuale.
  const isOnline = useOnlineStatus()
  const onlineRef = useRef(isOnline)
  useEffect(() => { onlineRef.current = isOnline }, [isOnline])
  // Lampeggio rosso momentaneo sul bottone che ha appena fallito (vedi
  // clearOptimistic sotto) — SOLO se online: offline la barra globale
  // (OfflineIndicator) spiega già il motivo una volta per tutte, ripeterlo
  // bottone per bottone ad ogni tap sarebbe ridondante e fastidioso.
  const [failFlash, setFailFlash] = useState({})
  const setOptimistic = (itemId, fields) => {
    setPendingOverrides(prev => ({ ...prev, [itemId]: { ...prev[itemId], ...fields } }))
    const keys = Object.keys(fields)
    // Rete di sicurezza: la connessione di questo magazzino è spesso lenta —
    // se dopo un tempo ragionevole il dato vero non è mai arrivato (né un
    // successo dal listener né un errore esplicito della transazione, che
    // mostra già il proprio avviso), la sovrascrittura non deve restare
    // bloccata per sempre MA nemmeno sparire in silenzio: l'oggetto
    // "segnato" sembrerebbe scomparire senza spiegazione. Avvisiamo che il
    // salvataggio potrebbe non essere andato a buon fine.
    setTimeout(() => {
      const stillPending = pendingOverridesRef.current[itemId] && keys.some(k => k in pendingOverridesRef.current[itemId])
      if (!stillPending) return
      clearOptimistic(itemId, keys)
      setSaveError(t('workerScanner.saveErrorMessage'))
    }, 12000)
  }
  const clearOptimistic = (itemId, keys) => {
    setPendingOverrides(prev => {
      if (!prev[itemId]) return prev
      const nextItem = { ...prev[itemId] }
      keys.forEach(k => delete nextItem[k])
      const next = { ...prev }
      if (Object.keys(nextItem).length === 0) delete next[itemId]
      else next[itemId] = nextItem
      return next
    })
    // Ogni chiamata a clearOptimistic in questo file segna un rollback (la
    // riuscita non passa mai da qui, si riconcilia da sola nell'effect sopra
    // quando arriva il dato vero) — quindi è il punto giusto, unico, per
    // avvisare visivamente che QUELL'azione non è andata a buon fine.
    if (!onlineRef.current) return
    const token = Date.now()
    setFailFlash(prev => ({ ...prev, [itemId]: { ...prev[itemId], ...Object.fromEntries(keys.map(k => [k, token])) } }))
    setTimeout(() => {
      setFailFlash(prev => {
        if (!prev[itemId]) return prev
        const nextItem = { ...prev[itemId] }
        keys.forEach(k => { if (nextItem[k] === token) delete nextItem[k] })
        const next = { ...prev }
        if (Object.keys(nextItem).length === 0) delete next[itemId]
        else next[itemId] = nextItem
        return next
      })
    }, 650)
  }
  // Riconciliazione: appena il valore vero (dal listener Firestore) coincide
  // con quello mostrato in anteprima, la sovrascrittura sparisce — senza
  // alcun cambiamento visibile, perché il valore era già quello giusto.
  useEffect(() => {
    setPendingOverrides(prev => {
      if (Object.keys(prev).length === 0) return prev
      const rawItems = event?.items || []
      let changed = false
      const next = {}
      for (const [itemId, fields] of Object.entries(prev)) {
        const raw = rawItems.find(i => i.id === itemId)
        const remaining = {}
        for (const [k, v] of Object.entries(fields)) {
          if (raw && raw[k] === v) changed = true
          else remaining[k] = v
        }
        if (Object.keys(remaining).length > 0) next[itemId] = remaining
      }
      return changed ? next : prev
    })
  }, [event])
  const [processing, setProcessing] = useState(false) // blocca scansioni doppie
  const [scanToast, setScanToast] = useState(null)
  const [showExtraWorker, setShowExtraWorker] = useState(false)
  const [extraWorkerForm, setExtraWorkerForm] = useState({ name:'', qty:1 })
  // Ricerca nella checklist — sempre visibile in cima, utile quando la
  // lista si allunga e si vuole trovare un oggetto senza scorrere le categorie.
  const [itemListSearch, setItemListSearch] = useState('')
  const [showAllPreparedPopup, setShowAllPreparedPopup] = useState(false)
  const [showAllLoadedPopup, setShowAllLoadedPopup] = useState(false)
  const [showAllReturnedPopup, setShowAllReturnedPopup] = useState(false)
  const [showCloseInstallModal, setShowCloseInstallModal] = useState(false)
  // Rent/install tutto rientrato: avvisa gli admin (una sola volta, con un flag sull'evento) che
  // c'è da verificarlo e chiuderlo. Si parte dal primo valore letto, così aprire un rent già
  // rientrato non rimanda la notifica.
  const rentReturned = rentReadyToClose(event)
  const prevRentReturned = useRef(null)
  useEffect(() => {
    if (!event || event.type !== 'installation') return
    if (prevRentReturned.current === null) { prevRentReturned.current = rentReturned; return }
    if (prevRentReturned.current === rentReturned) return
    prevRentReturned.current = rentReturned
    const evRef = doc(db, 'events', id)
    if (!rentReturned) { updateDoc(evRef, { closeNotified: false }).catch(() => {}); return }
    runTransaction(db, async tx => {
      const snap = await tx.get(evRef)
      if (!snap.exists() || snap.data().closeNotified) return false
      tx.update(evRef, { closeNotified: true })
      return true
    }).then(first => {
      if (!first || profile?.role === 'admin') return
      notifyTeamPush({
        title: t('workerScanner.pushRentReturnedTitle'),
        body: t('workerScanner.pushRentReturnedBody', { name: event.name }),
        url: `/events/${id}`,
        audience: { type: 'admins' },
      })
    }).catch(() => {})
  }, [rentReturned, event?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const [showConfetti, setShowConfetti] = useState(false)
  const [showEventNotes, setShowEventNotes] = useState(false)
  // Selezione multipla (stessa idea di EventDetail per gli admin): un bottone
  // "Seleziona" o una pressione lunga su una riga permettono di segnalare più
  // oggetti insieme come mancanti, rientrati in parte o rientrati rotti.
  const isMobile = useIsMobile()
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [bulkDialog, setBulkDialog] = useState(null) // null | 'partial' | 'broken'
  const [bulkDraft, setBulkDraft] = useState({ qtys: {}, note: '' })
  const [bulkSaving, setBulkSaving] = useState(false)
  // "Potenza e patch DMX" sulle righe selezionate: le schede del magazzino (e i componenti dei kit) si leggono al momento
  const [powerCatalog, setPowerCatalog] = useState(null) // null = finestra chiusa
  const [powerLoading, setPowerLoading] = useState(false)
  const [selectMenuOpen, setSelectMenuOpen] = useState(false) // elenco azioni (⋯), come in EventDetail
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()); setBulkDialog(null); setSelectMenuOpen(false) }
  const toggleSelected = itemId => setSelectedIds(prev => {
    const next = new Set(prev)
    next.has(itemId) ? next.delete(itemId) : next.add(itemId)
    return next
  })
  const enterSelectModeWith = itemId => { setSelectMode(true); setSelectedIds(new Set([itemId])) }
  useEffect(() => {
    if (!selectMode) return
    const onKeyDown = e => { if (e.key === 'Escape') exitSelectMode() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectMode])
  // Cambiando fase (pronto/carico/rientro) le azioni disponibili cambiano: la
  // selezione si chiude invece di restare appesa a righe non più valide.
  useEffect(() => { setSelectMode(false); setSelectedIds(new Set()); setBulkDialog(null); setSelectMenuOpen(false) }, [mode])
  // "tutto pronto"/"tutto caricato" guardano l'INTERO evento (tutte le
  // liste), non solo quella in vista — vedi allPrepared/allLoaded più sotto:
  // con liste separate, finire solo quella attiva non deve bastare a far
  // scattare il popup e il cambio fase per un evento non ancora pronto/
  // caricato davvero del tutto.
  const prevAllPreparedRef = useRef(0)
  const prevAllLoadedRef = useRef(0)
  const prevReturnedRef = useRef(0)
  // Evita che l'effetto "fase iniziale" sotto (e la prima lettura dei
  // prevXRef sopra) scattino ad ogni aggiornamento degli item — solo una
  // volta per evento, quando i dati veri arrivano la prima volta.
  const phaseInitRef = useRef(null)
  useModalScrollLock(showExtraWorker || showAllPreparedPopup || showAllLoadedPopup || showAllReturnedPopup)

  const fireConfetti = () => {
    const duration = 4000
    const load = () => {
      const colors = ['#7c3aed','#a78bfa','#34d399','#fbbf24','#f472b6','#60a5fa','#fb923c','#ffffff','#f87171']
      const end = Date.now() + duration

      // Prima salva: esplosione dai due lati in basso
      window.confetti({ particleCount: 80, angle: 60, spread: 80, startVelocity: 55, origin: { x: 0, y: 1 }, colors, zIndex: 9999 })
      window.confetti({ particleCount: 80, angle: 120, spread: 80, startVelocity: 55, origin: { x: 1, y: 1 }, colors, zIndex: 9999 })

      // Poi pioggia continua dall'alto
      const frame = () => {
        window.confetti({ particleCount: 4, startVelocity: 0, angle: 90, spread: 360, origin: { x: Math.random(), y: -0.1 }, colors, gravity: 0.8, scalar: 1.2, drift: Math.random() - 0.5, zIndex: 9999 })
        window.confetti({ particleCount: 3, startVelocity: 0, angle: 90, spread: 360, origin: { x: Math.random(), y: -0.1 }, colors, gravity: 1.1, scalar: 0.8, zIndex: 9999 })
        if (Date.now() < end) requestAnimationFrame(frame)
      }
      setTimeout(frame, 400)
    }

    if (window.confetti) { load() }
    else {
      const script = document.createElement('script')
      script.src = 'https://cdn.jsdelivr.net/npm/canvas-confetti@1.9.2/dist/confetti.browser.min.js'
      script.onload = load
      document.head.appendChild(script)
    }
  }
  const lastCodeRef = useRef('') // evita di riprocessare lo stesso codice di fila
  const lastCodeTimeRef = useRef(0)
  const html5QrRef = useRef(null)
  const eventRef = doc(db, 'events', id)

  // Suoni tramite Web Audio API (nessun file esterno necessario)
  const playSound = (type) => {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain)
      gain.connect(ctx.destination)
      if (type === 'success') {
        osc.frequency.setValueAtTime(880, ctx.currentTime)
        osc.frequency.setValueAtTime(1100, ctx.currentTime + 0.1)
        gain.gain.setValueAtTime(0.3, ctx.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25)
        osc.start(ctx.currentTime)
        osc.stop(ctx.currentTime + 0.25)
      } else {
        osc.frequency.setValueAtTime(300, ctx.currentTime)
        osc.frequency.setValueAtTime(200, ctx.currentTime + 0.15)
        gain.gain.setValueAtTime(0.3, ctx.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3)
        osc.start(ctx.currentTime)
        osc.stop(ctx.currentTime + 0.3)
      }
    } catch(e) {}
  }

  const vibrate = (pattern) => {
    if (navigator.vibrate) navigator.vibrate(pattern)
  }

  useEffect(() => {
    return onSnapshot(eventRef, snap => {
      if (snap.exists()) setEvent({ id: snap.id, ...snap.data() })
    })
  }, [id])

  // Avviso "poco impattante" quando l'admin tocca la lista mentre si sta già
  // caricando (vedi notifyListChanged in EventDetail.jsx): un banner che si
  // nota e sparisce da solo, mai un popup che blocca lo scanner. Si ignora
  // apposta lo snapshot iniziale (altrimenti, riaprendo lo scanner, spunterebbe
  // per notifiche ormai vecchie che nessuno ha più bisogno di vedere).
  const listChangedFirstSnapRef = useRef(true)
  useEffect(() => {
    if (!teamId || !id) return
    listChangedFirstSnapRef.current = true
    return onSnapshot(
      query(collection(db, 'notifications'), where('teamId', '==', teamId), where('type', '==', 'list_changed'), where('eventId', '==', id)),
      snap => {
        if (listChangedFirstSnapRef.current) { listChangedFirstSnapRef.current = false; return }
        if (snap.docChanges().some(c => c.type === 'added')) {
          setListChangedMsg(t('workerScanner.listChangedToast'))
          setTimeout(() => setListChangedMsg(''), 5000)
        }
      },
      // Solo un banner "bonus" — se per qualche motivo l'accesso viene
      // negato (es. teamId non ancora risolto davvero, cambio di squadra)
      // non deve comparire in console come errore non gestito: il peggio
      // che succede è che manca il banner, non si rompe la pagina.
      () => {}
    )
  }, [teamId, id, t])

  // Se si cambia evento senza smontare il componente (raro, ma capita dal
  // link diretto /events/:id/scan), riparti da 'pronto' finché l'effetto
  // "fase iniziale" più sotto non corregge con i dati del nuovo evento.
  useEffect(() => { setMode('pronto') }, [id])

  // Solo visualizzazione (badge): quale furgone va caricato/rientrato per ogni oggetto
  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'vehicles'), where('teamId', '==', teamId), orderBy('name'))
    return onSnapshot(q, snap => setVehicles(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [teamId])

  const processCode = async (code) => {
    if (!requireOperator()) return
    const { baseCode: normalized, unitNumber } = parseScannedCode(code)

    // Ignora lo stesso codice scansionato entro 3 secondi (evita doppi)
    const now = Date.now()
    // Etichette di bauli diversi dello stesso oggetto (…-01, …-02) hanno lo stesso codice base: il controllo
    // deve distinguerle, altrimenti due bauli scansionati di seguito risulterebbero "doppi".
    const dupKey = unitNumber ? `${normalized}-${unitNumber}` : normalized
    if (dupKey === lastCodeRef.current && now - lastCodeTimeRef.current < 3000) return
    lastCodeRef.current = dupKey
    lastCodeTimeRef.current = now

    if (processing) return
    setProcessing(true)

    // Trova l'articolo nella lista dell'evento tramite codice — lookup sul
    // catalogo, non tocca event.items, non serve dentro la transazione.
    const q = query(collection(db, 'items'), where('teamId', '==', teamId), where('code', '==', normalized))
    const itemSnap = await getDocs(q)

    if (itemSnap.empty) {
      vibrate([100, 50, 100])
      playSound('error')
      const result = { action: 'not_found', code: normalized }
      setLastScan(result)
      setScanToast({ ...result, ts: Date.now() })
      setTimeout(() => setScanToast(null), 3000)
      setProcessing(false)
      return
    }

    const foundItem = { id: itemSnap.docs[0].id, ...itemSnap.docs[0].data() }

    // Per i consumabili il rientro non è mai scontato al 100%: chiediamo
    // PRIMA della transazione (non si può aprire un popup e aspettare
    // l'utente dentro una transazione Firestore, che deve restare pura e
    // ripetibile) se questo scan porterà la riga a "rientrato" — solo in
    // quel caso vale la pena chiedere. Nel raro caso di un consumabile con
    // bauli tracciati singolarmente (scan parziale) saltiamo la domanda e si
    // comporta come sempre: un'approssimazione accettabile per un caso limite.
    let intact = true
    if (mode === 'return' && foundItem.category === 'Consumabili') {
      const localItem = resolveScanRow(event?.items || [], foundItem.id, { mode, unitNumber, activeListId: activeList })
      const singleScanCompletes = localItem && localItem.loaded && !localItem.returned && (localItem.instanceNumbers || []).length <= 1
      if (singleScanCompletes) {
        intact = await askConsumableIntact(foundItem.name)
        // Cliccare fuori dal popup annulla lo scan: non deve comunque
        // segnare la riga rientrata (vedi stesso motivo in _onToggleReturned).
        if (intact === null) { setProcessing(false); return }
      }
    }

    // Stesso pezzo fisico segnato su due liste diverse (o rotto): syncKitAwareInventory
    // (vedi utils/kitInventory.js) scala availableQty solo quando un carico va davvero a
    // buon fine, quindi se qui è già a zero significa che non c'è nessuna unità libera —
    // o è già caricata altrove, o è rotta (brokenQty riduce il massimo disponibile). Vale
    // anche per "pronto": segnarlo pronto senza controllare porterebbe a un risultato
    // incoerente (pronto ma poi mancante al carico) — chiediamo PRIMA della transazione,
    // stesso motivo del blocco sopra.
    if (mode === 'load' || mode === 'pronto') {
      const localItem = resolveScanRow(event?.items || [], foundItem.id, { mode, unitNumber, activeListId: activeList })
      const alreadyDone = mode === 'load' ? localItem?.loaded : localItem?.pronto
      if (!alreadyDone && (foundItem.availableQty ?? foundItem.totalQty ?? 0) <= 0) {
        const reason = (foundItem.brokenQty || 0) >= (foundItem.totalQty || 0) ? 'broken' : 'loaded'
        const choice = await askLoadConflict(foundItem.name, reason)
        if (choice === 'cancel') { setProcessing(false); return }
        if (choice === 'missing') {
          try {
            await runTransaction(db, async (tx) => {
              const snap = await tx.get(eventRef)
              if (!snap.exists()) return
              const evItems = snap.data().items || []
              // Vista unita: la riga a schermo può raccogliere più righe vere
              const key = mergedView && localItem ? mergeKey(localItem) : null
              tx.update(eventRef, { items: evItems.map(i => (localItem && (i.id === localItem.id || (key && mergeKey(i) === key))) ? { ...i, mancante: true } : i) })
            })
            vibrate([100, 50, 100])
            const result = { action: 'marked_missing', item: localItem || foundItem }
            setLastScan(result)
            setScanToast({ ...result, ts: Date.now() })
            // Più tempo se compare il badge "Nella lista: X" (ora toccabile):
            // 3s basta per leggere, non per leggere E toccare un bottone.
            setTimeout(() => setScanToast(null), isInOtherList(result.item) ? 6000 : 3000)
          } catch (e) {
            setSaveError(t('workerScanner.saveErrorMessage'))
          } finally {
            setProcessing(false)
          }
          return
        }
        // choice === 'anyway' → prosegue normalmente qui sotto
      }
    }

    // Tutto ciò che legge/scrive event.items va dentro una transazione: con
    // più magazzinieri sulla stessa lista, due scansioni quasi simultanee
    // basate su una lettura "vecchia" facevano sì che l'ultima scrittura
    // vincesse cancellando in silenzio quella appena fatta da un collega
    // (oggetti aggiunti spariti, spunte tornate indietro).
    // Tutto il blocco (transazione + eventuale aggiornamento inventario) è
    // avvolto in try/finally: con la connessione debole del magazzino una
    // scansione può fallire a metà — senza questo, "processing" restava
    // bloccato a true per sempre (nessuna scansione successiva funzionava più)
    // e non c'era alcun avviso visibile del perché.
    let outcome = null
    try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(eventRef)
      if (!snap.exists()) { outcome = { action: 'event_missing' }; return }
      const eventItems = snap.data().items || []

      // Rientro di un oggetto generico (etichetta non specifica di un
      // baule): un solo scan rientra TUTTE le righe di questo catalogId
      // ancora da rientrare, in qualunque lista dell'evento si trovino — la
      // sera si butta tutto insieme nei furgoni senza distinguere da quale
      // lista veniva un pezzo, quindi non ha senso dover riscansionare lo
      // stesso codice una volta per lista. Un'etichetta di baule specifica
      // (unitNumber presente) resta invece puntuale: quella conferma UN
      // pezzo preciso, non va sommata alle altre righe.
      // Kit/baule con più pezzi ma SENZA numeri assegnati (es. 5 bauli ledwall
      // generici, nessuno rietichettato singolarmente): non c'è modo di
      // distinguere un pezzo dall'altro, quindi non ha senso chiedere di
      // scansionare un'etichetta specifica, MA un solo scan non deve bastare
      // per rientrare/caricare tutti i pezzi insieme — serve uno scan per
      // ciascuno (stesso principio dei bauli numerati, solo senza numero).
      const isCountableKit = row => row.isBundle && (row.instanceNumbers || []).length === 0 && (row.qty || 1) > 1

      if (mode === 'return' && !unitNumber) {
        const returnable = eventItems.filter(row =>
          isScanCandidate(row, foundItem.id) && row.loaded && !row.returned && (row.instanceNumbers || []).length <= 1 && !isCountableKit(row)
        )
        if (returnable.length > 0) {
          tx.update(eventRef, { items: eventItems.map(i =>
            returnable.some(r => r.id === i.id) ? { ...i, returned: true, returnedConsumed: !intact } : i
          ) })
          outcome = { action: 'returned', item: returnable[0], items: returnable, count: returnable.length, location: foundItem.location || '' }
          return
        }
        // Nessuna riga ancora da rientrare per questo codice: prosegue sotto
        // col percorso normale, che dà l'esito giusto (già rientrato/non
        // caricato/non in lista) sulla riga più pertinente.
      }

      const eventItem = resolveScanRow(eventItems, foundItem.id, { mode, unitNumber, activeListId: activeList })

      if (!eventItem) { outcome = { action: 'not_in_list', item: foundItem }; return }

      const assignedInstances = eventItem.instanceNumbers || []
      // Vale per qualunque oggetto (kit o singolo, es. una VX1000 specifica),
      // non solo per i kit: se sulla riga sono state assegnate più unità
      // specifiche e l'etichetta è PER SINGOLA UNITÀ (…-NN) bisogna
      // scansionarle tutte prima che la riga risulti fatta. Ma molte unità
      // hanno ancora l'etichetta generica (non ancora rietichettate
      // singolarmente): in quel caso non c'è modo di sapere quale delle due è
      // stata scansionata, quindi un solo scan generico continua a completare
      // tutta la riga come prima.
      const requiresEachInstance = assignedInstances.length > 1
      const requiresCount = isCountableKit(eventItem)
      // QR di un baule preciso (…-NN) su una riga con più pezzi ma SENZA numeri assegnati (es. "Spider × 3" senza
      // scegliere i bauli): si sa quale baule è, quindi quella scansione vale UN pezzo, non l'intera riga. La riga
      // si completa quando sono stati scansionati tanti bauli diversi quanti sono i pezzi. Il codice generico
      // (senza numero) resta com'era: non distingue i pezzi e completa la riga.
      const unitScanOnUnassigned = !!unitNumber && assignedInstances.length === 0 && (eventItem.qty || 1) > 1

      // Unità sbagliata: la riga ha unità specifiche assegnate (vedi
      // src/utils/kitInstances.js) e l'etichetta scansionata è quella di
      // un'unità fisica precisa (…-NN, vedi generateUnitCode) — se il numero
      // non è tra quelli assegnati, il magazziniere ha in mano il pezzo
      // sbagliato. Blocca l'azione invece di segnarlo comunque: altrimenti lo
      // storico "dove è stato" di kitInstances risulterebbe falsato.
      if (unitNumber && assignedInstances.length > 0) {
        const scannedInstance = parseInt(unitNumber, 10)
        if (!assignedInstances.includes(scannedInstance)) {
          outcome = { action: 'wrong_instance', item: eventItem, scannedInstance, expectedInstances: assignedInstances }
          return
        }
      }

      // Applica l'esito a una riga "semplice" (un solo scan la completa) o,
      // se requiresEachInstance E il codice scansionato è specifico di un
      // baule, tiene il conto di quali bauli sono già stati scansionati in
      // QUESTA fase (pronto/load/return hanno storici separati) e completa la
      // riga solo quando ci sono tutti. Un codice generico (unitNumber assente)
      // salta questo conteggio e completa subito tutta la riga.
      // Carico implica pronto, rientro implica pronto E carico: altrimenti un
      // oggetto caricato scansionando direttamente (saltando "pronto", cosa
      // che molti fanno) risultava "mancante" nella lista pronto anche se in
      // realtà era già a bordo — e lo stesso per il rientro, che serve anche
      // a costruire la storia dei singoli bauli in magazzino.
      const cascadeFor = doneFieldName =>
        doneFieldName === 'loaded' ? { pronto: true }
        : doneFieldName === 'returned' ? { pronto: true, loaded: true }
        : {}

      const applyOutcome = (doneFieldName, alreadyAction, doneAction, extra = {}) => {
        if (eventItem[doneFieldName]) { outcome = { action: alreadyAction, item: eventItem, ...extra }; return }
        if ((requiresEachInstance || unitScanOnUnassigned) && unitNumber) {
          const scannedInstance = parseInt(unitNumber, 10)
          const already = eventItem.scannedInstances?.[mode] || []
          if (already.includes(scannedInstance)) { outcome = { action: alreadyAction, item: eventItem, ...extra }; return }
          const nowScanned = [...already, scannedInstance]
          const isComplete = requiresEachInstance ? assignedInstances.every(n => nowScanned.includes(n)) : nowScanned.length >= (eventItem.qty || 1)
          const updatedScanned = { ...(eventItem.scannedInstances || {}), [mode]: nowScanned }
          tx.update(eventRef, { items: eventItems.map(i => i.id === eventItem.id ? {
            ...i, scannedInstances: updatedScanned, [doneFieldName]: isComplete,
            ...(isComplete ? cascadeFor(doneFieldName) : {}),
            ...(doneFieldName !== 'returned' ? { mancante: false } : {}),
            ...(doneFieldName === 'returned' && isComplete ? { returnedConsumed: !intact } : {}),
          } : i) })
          outcome = isComplete
            ? { action: doneAction, item: eventItem, ...extra }
            : { action: 'instance_progress', item: eventItem, scannedInstance, doneCount: nowScanned.length, totalCount: requiresEachInstance ? assignedInstances.length : (eventItem.qty || 1), ...extra }
          return
        }
        if (requiresCount && !unitNumber) {
          const qty = eventItem.qty || 1
          const already = eventItem.scannedCount?.[mode] || 0
          if (already >= qty) { outcome = { action: alreadyAction, item: eventItem, ...extra }; return }
          const nowCount = already + 1
          const isComplete = nowCount >= qty
          const updatedCount = { ...(eventItem.scannedCount || {}), [mode]: nowCount }
          tx.update(eventRef, { items: eventItems.map(i => i.id === eventItem.id ? {
            ...i, scannedCount: updatedCount, [doneFieldName]: isComplete,
            ...(isComplete ? cascadeFor(doneFieldName) : {}),
            ...(doneFieldName !== 'returned' ? { mancante: false } : {}),
            ...(doneFieldName === 'returned' && isComplete ? { returnedConsumed: !intact } : {}),
          } : i) })
          outcome = isComplete
            ? { action: doneAction, item: eventItem, ...extra }
            : { action: 'instance_progress', item: eventItem, doneCount: nowCount, totalCount: qty, ...extra }
          return
        }
        // Vista "Tutte le liste": una scansione completa la riga che si vede, cioè le righe uguali di
        // tutte le liste, come un'etichetta generica completa una riga con più pezzi.
        const key = mergedView && !unitNumber && doneFieldName !== 'returned' ? mergeKey(eventItem) : null
        const group = key ? eventItems.filter(r => isScanCandidate(r, foundItem.id) && mergeKey(r) === key) : [eventItem]
        const ids = new Set(group.map(r => r.id))
        tx.update(eventRef, { items: eventItems.map(i => ids.has(i.id) ? {
          ...i, [doneFieldName]: true, ...cascadeFor(doneFieldName),
          ...(doneFieldName !== 'returned' ? { mancante: false } : {}),
          ...(doneFieldName === 'returned' ? { returnedConsumed: !intact } : {}),
        } : i) })
        outcome = { action: doneAction, item: eventItem, ...(group.length > 1 ? { items: group } : {}), ...extra }
      }

      if (mode === 'pronto') {
        applyOutcome('pronto', 'already_pronto', 'pronto')
        return
      }

      if (mode === 'load') {
        applyOutcome('loaded', 'already_loaded', 'loaded', { location: foundItem.location || '' })
        return
      }

      // return
      if (!eventItem.loaded) { outcome = { action: 'not_loaded', item: eventItem, location: foundItem.location || '' }; return }
      applyOutcome('returned', 'already_returned', 'returned', { location: foundItem.location || '' })
    })

    if (outcome.action === 'event_missing') { return }

    // Feedback (vibrazione/suono/toast) fuori dalla transazione, sulla base
    // dell'esito deciso dentro — se Firestore la ritenta per un conflitto
    // concorrente, non vibra/suona più volte per la stessa scansione.
    const isError = outcome.action === 'not_in_list' || outcome.action === 'wrong_instance' || outcome.action === 'not_loaded'
    const isAlready = outcome.action === 'already_pronto' || outcome.action === 'already_loaded' || outcome.action === 'already_returned'
    if (isError) { vibrate([100, 50, 100]); playSound('error') }
    else if (isAlready) { vibrate([50]) }
    else { vibrate([60, 40, 120]); playSound('success') }
    setLastScan(outcome)
    setScanToast({ ...outcome, ts: Date.now() })
    // Più tempo se compare il badge "Nella lista: X" (ora toccabile): serve
    // il tempo di leggerlo E toccarlo, non solo di leggerlo.
    setTimeout(() => setScanToast(null), isInOtherList(outcome.item) ? 6000 : outcome.action === 'wrong_instance' ? 4000 : 3000)

    if (outcome.action === 'loaded' || (outcome.action === 'returned' && intact)) {
      // foundItem.id è già l'oggetto vero di magazzino (trovato per codice
      // scansionato, non per id di riga evento) — nessun itemRef da risolvere qui.
      // Un rientro multiplo (outcome.items, vedi sopra) somma la qty di TUTTE
      // le righe rientrate insieme — altrimenti la giacenza tornerebbe
      // disponibile solo per una riga anche se ne sono rientrate di più.
      const returnedRows = outcome.items || [outcome.item]
      const totalQty = returnedRows.reduce((s, r) => s + (r.qty || 1), 0)
      await syncKitAwareInventory({
        catalogItemId: foundItem.id, isBundle: outcome.item.isBundle, category: outcome.item.category,
        qty: totalQty, sign: outcome.action === 'loaded' ? -1 : 1,
      })
    } else if (outcome.action === 'returned' && !intact && outcome.item.category === 'Consumabili') {
      // "Vuoto" al popup: consumato per sempre, va tolto dal totale di
      // magazzino — non solo lasciato "fuori" in disponibilità (già scalata
      // al carico), altrimenti quei pezzi risulterebbero fuori in eterno.
      const returnedRows = outcome.items || [outcome.item]
      const totalQty = returnedRows.reduce((s, r) => s + (r.qty || 1), 0)
      await writeOffConsumable({ catalogItemId: foundItem.id, qty: totalQty })
    }

    // Cronologia — solo sui completamenti veri (pronto/loaded/returned), non
    // su "già fatto" o su un avanzamento parziale di un kit multi-unità. Un
    // rientro multiplo registra una voce per OGNI riga rientrata (liste
    // diverse comprese), non solo per la prima.
    if (outcome.action === 'pronto' || outcome.action === 'loaded' || outcome.action === 'returned') {
      const loggedRows = outcome.items || [outcome.item]
      loggedRows.forEach(row => logItemActivity({
        teamId, eventId: id, eventName: event?.name, itemId: row.id, itemName: row.name,
        catalogItemId: row.isExtra ? null : (row.itemRef || row.id),
        listId: rowListId(row), action: outcome.action, profile: actor.profile, userId: actor.userId,
      }))
    }
    } catch (e) {
      // La scansione non è stata registrata: niente vibrazione/suono di
      // successo (sarebbe fuorviante), solo l'avviso di errore.
      setSaveError(t('workerScanner.saveErrorMessage'))
      vibrate([100, 50, 100])
      playSound('error')
    } finally {
      setProcessing(false)
    }
  }

  // Il callback passato a html5-qrcode.start() più sotto viene registrato UNA
  // SOLA volta (finché non si preme Stop e si riavvia la fotocamera) — senza
  // questo ref resterebbe legato per sempre a mode/lista/event di quando la
  // fotocamera è partita: cambiando fase (es. da Pronto a Scarico) senza
  // riavviarla, ogni scan continuerebbe a eseguire la logica della fase
  // vecchia (visto in pratica: in Scarico diceva ancora "già pronto"). Il
  // ref garantisce che il callback chiami sempre la versione più recente.
  const processCodeRef = useRef(processCode)
  processCodeRef.current = processCode

  // Lettore wireless (Netum C750 e simili in modalità Bluetooth HID): si
  // comporta come una tastiera, "digita" il codice e Invio da solo — stessa
  // funzione già usata da fotocamera e inserimento manuale.
  useKeyboardWedgeScanner(processCode)

  const startScanner = async () => {
    setError(null); setLastScan(null); setScanning(true)
    // Aspetta che React abbia renderizzato il div nel DOM
    await new Promise(resolve => setTimeout(resolve, 80))
    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')
      if (html5QrRef.current) {
        try { await html5QrRef.current.stop() } catch(e) {}
        try { html5QrRef.current.clear() } catch(e) {}
      }
      html5QrRef.current = new Html5Qrcode('qr-worker', {
        formatsToSupport: [
          Html5QrcodeSupportedFormats.QR_CODE,
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.DATA_MATRIX,
        ],
      })
      await html5QrRef.current.start(
        { facingMode: 'environment' },
        {
          fps: 20,
          qrbox: (viewfinderWidth, viewfinderHeight) => {
            const size = Math.floor(Math.min(viewfinderWidth, viewfinderHeight) * 0.85)
            return { width: size, height: size }
          },
          videoConstraints: {
            facingMode: 'environment',
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            advanced: [{ focusMode: 'continuous' }],
          },
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        },
        async decodedText => {
          await processCodeRef.current(decodedText)
          setTimeout(() => setLastScan(prev => prev), 3000)
        },
        () => {}
      )
    } catch(e) {
      setScanning(false)
      setError(t('workerInventory.cameraError'))
    }
  }

  const stopScanner = async () => {
    if (html5QrRef.current) {
      try { await html5QrRef.current.stop() } catch(e) {}
      try { html5QrRef.current.clear() } catch(e) {}
    }
    setScanning(false)
    setLastScan(null)
  }

  // Derivazioni items — calcolate sempre (prima del return anticipato)
  const allEventItems = event ? (event.items || []).map(i => pendingOverrides[i.id] ? { ...i, ...pendingOverrides[i.id] } : i) : []
  // Liste di carico multiple: `items` è SOLO la lista attiva, così contatori,
  // checklist, fasi e popup di completamento valgono per lista senza
  // toccare il resto del file. Con una sola lista coincide con tutto l'evento.
  // In tutte le fasi è ammessa ALL_LISTS_ID ("Tutte", la vista di partenza):
  // items è l'intero evento come nel caso non-multiList, e i bottoni lista
  // restano visibili sotto come filtro facoltativo verso una singola lista.
  const eventLists = getEventLists(event)
  // La principale "eliminata" (vedi EventDetail.jsx, deleteList) resta
  // comunque in eventLists — è implicita, non un documento vero, quindi deve
  // restare sempre selezionabile per logica (spostamenti, auto-switch) — ma
  // non va mostrata come tab qui se è vuota, altrimenti riappare la lista
  // appena cancellata. Si "auto-ripara" da sola non appena ci torna dentro
  // un oggetto (mainListEmpty torna false).
  const mainListEmpty = !allEventItems.some(i => rowListId(i) === MAIN_LIST_ID)
  let visibleLists = eventLists.filter(l => !(l.id === MAIN_LIST_ID && event?.mainListHidden && mainListEmpty))
  if (visibleLists.length === 0) visibleLists = eventLists.filter(l => l.id === MAIN_LIST_ID)
  // Spostata qui (serve anche all'effetto di cambio-lista automatico più
  // sotto, dichiarato prima del return anticipato — non solo nel JSX finale).
  const listLabel = l => l?.name || (l?.id === MAIN_LIST_ID ? t('eventDetail.mainListName') : t('eventDetail.listUnnamed'))
  const multiList = hasMultipleLists(event)
  const activeList = !multiList
    ? MAIN_LIST_ID
    : activeListId === ALL_LISTS_ID
    ? ALL_LISTS_ID
    : (eventLists.some(l => l.id === activeListId) ? activeListId : ALL_LISTS_ID)
  // Stessa condizione del badge "Nella lista: X" nel popup post-scansione —
  // estratta qui perché serve anche per decidere quanto tenerlo aperto (più
  // tempo per leggerlo e toccarlo) e, ora, dove porta il tap.
  const isInOtherList = item => multiList && item && (
    activeList === ALL_LISTS_ID ? rowListId(item) !== MAIN_LIST_ID : rowListId(item) !== activeList
  )
  const items = multiList
    ? (activeList === ALL_LISTS_ID ? allEventItems : allEventItems.filter(i => rowListId(i) === activeList))
    : allEventItems
  // Con "Tutte le liste" lo stesso oggetto si mostra una volta, con le quantità sommate (vedi utils/mergeRows.js)
  const mergedView = multiList && activeList === ALL_LISTS_ID
  const prepared = items.filter(i => i.pronto).length
  const loaded   = items.filter(i => i.loaded).length
  const returned = items.filter(i => i.returned).length
  // Gli oggetti segnati mancanti/rotti dal magazziniere non entrano mai in
  // "pronto"/"caricato": escluderli dal totale evita che la lista resti
  // bloccata al 90% per sempre quando un pezzo non si trova o è danneggiato.
  const total    = items.filter(i => !i.mancante).length
  // Stessi totali ma sull'INTERO evento (tutte le liste): solo per decidere
  // quando far scattare in automatico "tutto pronto"/"tutto caricato" — vedi
  // prevAllPreparedRef/prevAllLoadedRef sopra. I contatori mostrati in UI
  // restano invece quelli per lista (`total`/`prepared`/`loaded` sopra).
  const allTotal    = allEventItems.filter(i => !i.mancante).length
  const allPrepared = allEventItems.filter(i => i.pronto).length
  const allLoaded   = allEventItems.filter(i => i.loaded).length

  // Fase iniziale, derivata dai dati condivisi dell'evento invece che
  // ricordata per dispositivo: se l'evento è già passato e c'è ancora
  // roba caricata non rientrata ("da scaricare", stessa definizione usata
  // in Events.jsx/WorkerHome.jsx) si riparte direttamente dallo scarico —
  // chi arriva a leggere i codici li segna rientrati senza dover cambiare
  // fase a mano. Altrimenti si riparte dalla fase più avanzata già
  // completata (tutto pronto → carico, tutto caricato → scarico). Gira
  // una sola volta per evento, appena arrivano i dati veri da Firestore —
  // anche i prevXRef dei popup sotto partono da qui, non da 0, altrimenti
  // un lavoro già finito da qualcun altro riaprirebbe i popup "tutto
  // pronto/caricato" a chiunque apra lo scanner dopo.
  useEffect(() => {
    if (!event || allEventItems.length === 0 || phaseInitRef.current === id) return
    phaseInitRef.current = id
    prevAllPreparedRef.current = allPrepared
    prevAllLoadedRef.current = allLoaded
    prevReturnedRef.current = items.filter(i => i.loaded && i.returned).length
    const evEnd = event.dateEnd && event.dateEnd >= event.date ? event.dateEnd : event.date
    const isPast = evEnd < todayStr()
    const anyToReturn = allEventItems.some(i => i.loaded && !i.returned)
    if (isPast && anyToReturn) setMode('return')
    else if (allTotal > 0 && allLoaded === allTotal) setMode('return')
    else if (allTotal > 0 && allPrepared === allTotal) setMode('load')
  }, [event, items, id, allTotal, allLoaded, allPrepared])

  // Filtro su una lista singola completato (pronto o carico) ma l'evento non
  // lo è ancora (altre liste rimangono da fare): torna da solo alla vista
  // unita "Tutte", con un avviso — altrimenti il magazziniere resta fermo su
  // una lista finita senza accorgersi che ce n'è un'altra da fare. Da "Tutte"
  // non scatta mai (lì il completamento è quello dell'intero evento).
  // Scatta SOLO nel momento in cui la lista diventa completa mentre ci si sta
  // lavorando — entrare di proposito in una lista già completa (per
  // controllarla) non deve rimbalzare indietro: quando si cambia lista o fase
  // lo stato "completa" viene solo registrato, senza agire.
  const activeListDoneRef = useRef({ list: null, mode: null, done: false })
  useEffect(() => {
    if (!multiList || activeList === ALL_LISTS_ID || (mode !== 'pronto' && mode !== 'load')) { activeListDoneRef.current = { list: null, mode: null, done: false }; return }
    const field = mode === 'pronto' ? 'pronto' : 'loaded'
    const doneNow = total > 0 && (mode === 'pronto' ? prepared : loaded) === total
    const prev = activeListDoneRef.current
    const justSwitched = prev.list !== activeList || prev.mode !== mode
    if (doneNow && !prev.done && !justSwitched) {
      const fromList = eventLists.find(l => l.id === activeList)
      const next = eventLists.find(l => {
        if (l.id === activeList) return false
        const rows = allEventItems.filter(r => rowListId(r) === l.id && !r.mancante)
        return rows.length > 0 && rows.some(r => !r[field])
      })
      if (next) {
        setActiveListId(ALL_LISTS_ID)
        setItemListSearch('')
        setListSwitchMsg(t('workerScanner.listDoneShowAll', { from: listLabel(fromList) }))
        setTimeout(() => setListSwitchMsg(''), 3200)
      }
    }
    activeListDoneRef.current = { list: activeList, mode, done: doneNow }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepared, loaded, total, mode, multiList, activeList])

  // Cambiando lista attiva il contatore rientrati salta a quello dell'altra
  // lista: si riallinea il riferimento del popup "tutto rientrato" (l'unico
  // ancora per-lista — pronto/caricato guardano l'intero evento, vedi sopra),
  // altrimenti passare a una lista già completa farebbe scattare il popup
  // come se il completamento fosse appena avvenuto. Dichiarato PRIMA degli
  // effetti dei popup, così gira prima di loro nello stesso commit.
  useEffect(() => {
    prevReturnedRef.current = items.filter(i => i.loaded && i.returned).length
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeList])

  // Campo "fatto" della fase corrente — usato per ordinamento liste, scroll
  // al primo da fare, e contatore di completamento: unica fonte invece di
  // ripetere lo stesso ternario in ogni punto che dipende dalla fase.
  const doneField = mode === 'pronto' ? 'pronto' : mode === 'load' ? 'loaded' : 'returned'
  const phaseColor = mode === 'pronto' ? 'var(--blue)' : mode === 'load' ? 'var(--accent2)' : 'var(--green)'
  const PHASE_KEYS = ['pronto', 'load', 'return']

  const firstUnloadedRef = useRef(null)
  const stepperBtnRefs = useRef({})
  // Ordine dei gruppi: Kit, le categorie della squadra, righe Extra, e Altro per ultimo.
  const WS_ORDER = ['Kit', ...catNames.filter(n => n !== 'Altro'), 'Extra', 'Altro']

  const [confirmingExtra, setConfirmingExtra] = useState(false)
  const addExtraWorkerItem = async () => {
    if (!requireOperator()) return
    if (!extraWorkerForm.name.trim() || confirmingExtra) return
    if (!isProPlan(team) && allEventItems.length >= FREE_LIMITS.itemsPerList) {
      await promptLimitReached({ confirm, navigate, isAdmin: isOwner, t, message: t('planLimits.itemsPerListMsg', { limit: FREE_LIMITS.itemsPerList }) })
      return
    }
    const name = extraWorkerForm.name.trim()
    const qty = extraWorkerForm.qty
    setConfirmingExtra(true)
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(eventRef)
        if (!snap.exists()) return
        const currentItems = snap.data().items || []
        // ALL_LISTS_ID non è una lista vera (solo la vista unita di Scarico):
        // un extra aggiunto da lì non ha una lista di provenienza nota, resta
        // sulla principale come nel caso senza liste multiple.
        const extra = { id:`extra-${Date.now()}`, name, qty, category:'Extra', isExtra:true, loaded:false, returned:false, ...(activeList !== MAIN_LIST_ID && activeList !== ALL_LISTS_ID ? { listId: activeList } : {}) }
        tx.update(eventRef, { items: [...currentItems, extra] })
      })
      // Solo dopo conferma di salvataggio si chiude il modale — altrimenti,
      // con la connessione debole del magazzino, l'oggetto extra poteva
      // sembrare aggiunto e in realtà non esserlo mai stato scritto.
      setExtraWorkerForm({ name:'', qty:1 })
      setShowExtraWorker(false)
    } catch (e) {
      setSaveError(t('workerScanner.saveErrorMessage'))
    } finally {
      setConfirmingExtra(false)
    }
  }
  const extraDrag       = useModalDrag(() => setShowExtraWorker(false), undefined, addExtraWorkerItem, showExtraWorker)
  const allPreparedDrag = useModalDrag(() => setShowAllPreparedPopup(false), undefined, undefined, showAllPreparedPopup)
  const allLoadedDrag   = useModalDrag(() => setShowAllLoadedPopup(false), undefined, undefined, showAllLoadedPopup)
  const allReturnedDrag = useModalDrag(() => setShowAllReturnedPopup(false), undefined, undefined, showAllReturnedPopup)
  let firstUnloadedId = null
  for (const cat of WS_ORDER) {
    const catItems = items
      .filter(i => (i.isExtra ? 'Extra' : (i.category === 'Kit' ? 'Kit' : groupOf(i.category))) === cat)
      .sort((a, b) => ((a[doneField] || a.mancante) ? 1 : 0) - ((b[doneField] || b.mancante) ? 1 : 0))
    const first = catItems.find(i => !i[doneField] && !i.mancante)
    if (first) { firstUnloadedId = first.id; break }
  }

  // Popup quando tutto è pronto — passa in automatico al carico, così
  // riscansionando gli stessi codici finiscono dritti su "caricato" invece di
  // dover cambiare fase a mano ogni volta. Guarda l'INTERO evento
  // (allPrepared/allTotal), non solo la lista in vista: con liste separate,
  // finire solo quella attiva non deve bastare a considerare pronto l'evento.
  // Il popup scatta solo se il completamento avviene DURANTE questa sessione
  // (prevAllPreparedRef parte già dal valore reale, seminato dall'effetto
  // "fase iniziale" sopra) — non più "mostrato una volta per dispositivo" via
  // localStorage: chi apre lo scanner con un evento già completato da un
  // collega non lo vede più.
  useEffect(() => {
    if (
      mode === 'pronto' &&
      allTotal > 0 &&
      allPrepared === allTotal &&
      prevAllPreparedRef.current < allTotal
    ) {
      setShowAllPreparedPopup(true)
      setMode('load')
    }
    prevAllPreparedRef.current = allPrepared
  }, [allPrepared, allTotal, mode])

  // Popup quando tutto è caricato — stesso principio del popup sopra.
  useEffect(() => {
    if (
      mode === 'load' &&
      allTotal > 0 &&
      allLoaded === allTotal &&
      prevAllLoadedRef.current < allTotal
    ) {
      setShowAllLoadedPopup(true)
      fireConfetti()
      setMode('return')
    }
    prevAllLoadedRef.current = allLoaded
  }, [allLoaded, allTotal, mode])

  // Popup quando tutto è rientrato — stesso principio.
  useEffect(() => {
    const loadedItems = items.filter(i => i.loaded)
    if (
      mode === 'return' &&
      loadedItems.length > 0 &&
      loadedItems.every(i => i.returned) &&
      prevReturnedRef.current < loadedItems.length
    ) {
      setShowAllReturnedPopup(true)
      fireConfetti()
    }
    prevReturnedRef.current = loadedItems.filter(i => i.returned).length
  }, [returned, mode, items, id])

  useEffect(() => () => { if (html5QrRef.current) { try { html5QrRef.current.stop() } catch(e) {} } }, [])

  // Posizione/note/componenti kit live dal catalogo, recuperate in BLOCCO per
  // tutti gli oggetti della checklist (non riga per riga): risolvendo tutte
  // insieme invece che una alla volta con tempi scaglionati, la checklist non
  // "cresce" pezzo per pezzo sotto il dito mentre si sta per toccare un bottone.
  useEffect(() => {
    const list = event?.items || []
    const idsToFetch = [...new Set(list.filter(i => !i.isExtra).map(i => i.itemRef || i.id))]
      .filter(itemId => !resolvedItemDetailIdsRef.current.has(itemId))
    if (idsToFetch.length === 0) return
    idsToFetch.forEach(itemId => resolvedItemDetailIdsRef.current.add(itemId))
    Promise.all(idsToFetch.map(itemId =>
      getDoc(doc(db, 'items', itemId)).then(snap => [itemId, snap.exists() ? snap.data() : null])
    )).then(results => {
      setItemDetails(prev => {
        const next = { ...prev }
        results.forEach(([itemId, data]) => {
          next[itemId] = {
            location: data?.location || null,
            notes: data?.notes || null,
            components: data?.isBundle && data?.components?.length ? data.components : null,
            instances: data?.isBundle ? (data.instances || []) : null,
            consumableUnit: data?.consumableUnit || null,
          }
        })
        return next
      })
    })
  }, [event])

  if (!event) return <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100dvh' }}><p style={{ color:'var(--text2)' }}>{t('eventDetail.loading')}</p></div>

  // Rientro parziale di UNA riga: dividerla in "già rientrati" e "ancora fuori"
  // (usato dalla selezione multipla: menu "⋯" › Rientro parziale).
  const partialReturnRow = async (item, splitQty) => {
    if (!requireOperator()) return
    const totalQty = item.qty || 1
    if (item.isBundle || !splitQty || splitQty <= 0 || splitQty >= totalQty) return
    const remainingQty = totalQty - splitQty
    const returnedRowId = `${item.id}_ret_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    setOptimistic(item.id, { qty: remainingQty })
    let itm
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(eventRef)
        if (!snap.exists()) return
        const evItems = snap.data().items || []
        const current = evItems.find(i => i.id === item.id)
        if (!current?.loaded || current.returned || (current.qty || 1) <= splitQty) return
        itm = current
        const returnedRow = {
          id: returnedRowId, itemRef: current.itemRef || current.id,
          name: current.name, category: current.category, location: current.location || '',
          isKit: current.isKit || false, kitSize: current.kitSize || null,
          isBundle: false, components: null,
          qty: splitQty, pronto: true, loaded: true, returned: true, returnedConsumed: false,
          mancante: false,
          ...(current.listId ? { listId: current.listId } : {}),
        }
        tx.update(eventRef, {
          items: evItems.flatMap(i => i.id !== item.id ? [i] : [{ ...i, qty: (i.qty || 1) - splitQty }, returnedRow]),
        })
      })
    } catch (e) {
      setSaveError(t('workerScanner.saveErrorMessage'))
      clearOptimistic(item.id, ['qty'])
      return
    }
    if (!itm) { clearOptimistic(item.id, ['qty']); return }
    await syncKitAwareInventory({
      catalogItemId: itm.itemRef || item.id, isBundle: false, category: itm.category,
      qty: splitQty, sign: 1,
    })
    logItemActivity({
      teamId, eventId: id, eventName: event?.name, itemId: returnedRowId, itemName: item.name,
      catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
      listId: rowListId(item), action: 'returned', profile: actor.profile, userId: actor.userId,
    })
  }

  // Pezzi di una riga rientrati ROTTI: salgono i rotti in magazzino e la
  // giacenza resta com'è (prima erano "fuori", ora sono "rotti": nessun +N ai
  // disponibili). Se sono tutti i pezzi la riga si chiude, altrimenti si divide
  // come nel rientro parziale. La descrizione è facoltativa.
  const brokenReturnRow = async (item, brokenN, note) => {
    if (!requireOperator()) return
    const rowQty = item.qty || 1
    const n = Math.min(rowQty, Math.max(1, brokenN))
    const catalogId = item.itemRef || item.id
    const whole = n >= rowQty
    const brokenRowId = `${item.id}_brk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    setOptimistic(item.id, whole ? { returned: true, returnedBroken: true } : { qty: rowQty - n })
    const rollbackKeys = whole ? ['returned', 'returnedBroken'] : ['qty']
    let done = false
    try {
      await runTransaction(db, async (tx) => {
        const itemRef = doc(db, 'items', catalogId)
        const [evSnap, catSnap] = await Promise.all([tx.get(eventRef), tx.get(itemRef)])
        if (!evSnap.exists() || !catSnap.exists()) return
        const evItems = evSnap.data().items || []
        const current = evItems.find(i => i.id === item.id)
        if (!current?.loaded || current.returned || (current.qty || 1) < n) return
        const cat = catSnap.data()
        tx.update(itemRef, {
          brokenQty: Math.min(cat.totalQty || 0, (cat.brokenQty || 0) + n),
          ...(note ? { brokenNote: [cat.brokenNote, note].filter(Boolean).join(' · ') } : {}),
        })
        const brokenRow = {
          id: brokenRowId, itemRef: current.itemRef || current.id,
          name: current.name, category: current.category, location: current.location || '',
          isKit: current.isKit || false, kitSize: current.kitSize || null,
          isBundle: false, components: null,
          qty: n, pronto: true, loaded: true, returned: true, returnedConsumed: false, returnedBroken: true,
          mancante: false,
          ...(current.listId ? { listId: current.listId } : {}),
        }
        tx.update(eventRef, {
          items: whole
            ? evItems.map(i => i.id !== item.id ? i : { ...i, returned: true, returnedConsumed: false, returnedBroken: true })
            : evItems.flatMap(i => i.id !== item.id ? [i] : [{ ...i, qty: (i.qty || 1) - n }, brokenRow]),
        })
        done = true
      })
    } catch (e) {
      setSaveError(t('workerScanner.saveErrorMessage'))
      clearOptimistic(item.id, rollbackKeys)
      return false
    }
    if (!done) { clearOptimistic(item.id, rollbackKeys); return false }
    logItemActivity({
      teamId, eventId: id, eventName: event?.name, itemId: whole ? item.id : brokenRowId, itemName: item.name,
      catalogItemId: item.itemRef || item.id,
      listId: rowListId(item), action: 'returned', profile: actor.profile, userId: actor.userId,
    })
    notifyTeamPush({
      title: t('inventory.pushBrokenTitle'),
      body: [item.name, note].filter(Boolean).join(' — '),
      url: '/inventory?filter=broken',
      audience: { type: 'admins' },
    })
    return true
  }

  // Caricamento parziale di UNA riga (il contrario del rientro parziale): la riga
  // tiene i pezzi caricati davvero e perde disponibilità in magazzino solo per quelli;
  // i rimanenti diventano una riga "mancante" (stesso oggetto, id proprio) così la
  // lista non resta bloccata e si vede cosa non è partito.
  const partialLoadRow = async (item, loadQty) => {
    if (!requireOperator()) return
    const rowQty = item.qty || 1
    if (item.isBundle || !loadQty || loadQty <= 0 || loadQty >= rowQty) return false
    const missingRowId = `${item.id}_mis_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    setOptimistic(item.id, { qty: loadQty, pronto: true, loaded: true })
    const rollbackKeys = ['qty', 'pronto', 'loaded']
    let itm
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(eventRef)
        if (!snap.exists()) return
        const evItems = snap.data().items || []
        const current = evItems.find(i => i.id === item.id)
        if (!current || current.loaded || current.returned || current.mancante || (current.qty || 1) <= loadQty) return
        itm = current
        const missingRow = {
          id: missingRowId, itemRef: current.itemRef || current.id,
          name: current.name, category: current.category, location: current.location || '',
          isKit: current.isKit || false, kitSize: current.kitSize || null,
          isBundle: false, components: null,
          qty: (current.qty || 1) - loadQty, pronto: false, loaded: false, returned: false, mancante: true,
          ...(current.eventNote ? { eventNote: current.eventNote } : {}),
          ...(current.listId ? { listId: current.listId } : {}),
          ...(current.vehicleId ? { vehicleId: current.vehicleId } : {}),
        }
        tx.update(eventRef, {
          items: evItems.flatMap(i => i.id !== item.id ? [i] : [{ ...i, qty: loadQty, pronto: true, loaded: true, mancante: false }, missingRow]),
        })
      })
    } catch (e) {
      setSaveError(t('workerScanner.saveErrorMessage'))
      clearOptimistic(item.id, rollbackKeys)
      return false
    }
    if (!itm) { clearOptimistic(item.id, rollbackKeys); return false }
    await syncKitAwareInventory({
      catalogItemId: itm.itemRef || item.id, isBundle: false, category: itm.category,
      qty: loadQty, sign: -1,
    })
    logItemActivity({
      teamId, eventId: id, eventName: event?.name, itemId: item.id, itemName: item.name,
      catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
      listId: rowListId(item), action: 'loaded', profile: actor.profile, userId: actor.userId,
    })
    return true
  }

  // Tocco su una riga unita: la stessa azione su tutte le righe vere, con una sola domanda e una sola
  // scrittura. Regole identiche al tocco su una riga singola. Torna true, 'missing' (scelto "manca") o false.
  const toggleGroup = async (line, tapped, { forceOut = false } = {}) => {
    if (!requireOperator()) return false
    if (tapped === 'returned' && line.returnedBroken) return false
    const rows = membersOf(line)
    let field = tapped
    let value = !line[field]
    let result = true
    if (value && (field === 'pronto' || field === 'loaded')) {
      let catalogData = null
      try {
        const catalogSnap = await getDoc(doc(db, 'items', line.itemRef || line.id))
        if (catalogSnap.exists()) catalogData = catalogSnap.data()
      } catch (e) {}
      if (catalogData && (catalogData.availableQty ?? catalogData.totalQty ?? 0) <= 0) {
        const reason = (catalogData.brokenQty || 0) >= (catalogData.totalQty || 0) ? 'broken' : 'loaded'
        const choice = await askLoadConflict(line.name, reason)
        if (choice === 'cancel') return false
        if (choice === 'missing') { field = 'mancante'; value = true; result = 'missing' }
      }
    }
    let intact = true
    if (field === 'returned') {
      if (forceOut) intact = false
      else if (value && line.category === 'Consumabili') {
        intact = await askConsumableIntact(line.name)
        if (intact === null) return false
      }
    }
    const optimistic = field === 'loaded' ? { loaded: value, pronto: value ? true : line.pronto }
      : field === 'returned' ? { returned: value, pronto: value ? true : line.pronto, loaded: value ? true : line.loaded }
      : { [field]: value }
    rows.forEach(r => setOptimistic(r.id, optimistic))
    const rollback = () => rows.forEach(r => clearOptimistic(r.id, Object.keys(optimistic)))
    let changed = []
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(eventRef)
        if (!snap.exists()) return
        const next = applyGroupChange(snap.data().items || [], rows.map(r => r.id), field, value, { intact })
        changed = next.changed
        if (changed.length) tx.update(eventRef, { items: next.items })
      })
    } catch (e) {
      setSaveError(t('workerScanner.saveErrorMessage'))
      rollback()
      return false
    }
    if (!changed.length) { rollback(); return false }
    const action = {
      pronto: ['pronto', 'unpronto'], loaded: ['loaded', 'unloaded'],
      returned: ['returned', 'unreturned'], mancante: ['missing', 'unmissing'],
    }[field][value ? 0 : 1]
    for (const row of changed) {
      const catalogItemId = row.itemRef || row.id
      const move = sign => syncKitAwareInventory({ catalogItemId, isBundle: row.isBundle, category: row.category, qty: row.qty, sign })
      if (field === 'loaded') await move(value ? -1 : 1)
      else if (field === 'returned') {
        if (value ? intact : !row.returnedConsumed) await move(value ? 1 : -1)
        else if (row.category === 'Consumabili') {
          if (value) await writeOffConsumable({ catalogItemId, qty: row.qty })
          else if (row.returnedConsumed) await writeOffConsumable({ catalogItemId, qty: row.qty, sign: 1 })
        }
      }
      logItemActivity({
        teamId, eventId: id, eventName: event?.name, itemId: row.id, itemName: row.name,
        catalogItemId: row.isExtra ? null : catalogItemId,
        listId: rowListId(row), action, profile: actor.profile, userId: actor.userId,
      })
    }
    return result
  }

  // Quantità scelta su una riga unita ("ne carico 7 su 10"), distribuita sulle righe vere
  const applySplitDialog = async (kind, line, n, note) => {
    const parts = splitAcross(line._members, n)
    const whole = parts.filter(p => p.take === (p.row.qty || 1)).map(p => p.row)
    const partial = parts.find(p => p.take > 0 && p.take < (p.row.qty || 1))
    const none = parts.filter(p => p.take === 0).map(p => p.row)
    if (kind === 'broken') {
      for (const p of parts) if (p.take > 0) await brokenReturnRow(p.row, p.take, note)
      return
    }
    if (whole.length && await toggleGroup({ ...line, _members: whole }, kind === 'load' ? 'loaded' : 'returned') !== true) return
    if (kind === 'partial') {
      if (partial) await partialReturnRow(partial.row, partial.take)
      return
    }
    // Carico parziale: quello che non sale diventa "mancante", come su una riga singola
    if (partial) await partialLoadRow(partial.row, partial.take)
    if (none.length) await toggleGroup({ ...line, _members: none }, 'mancante')
  }

  // Dati e azioni in più per disegnare una riga unita (si aggiungono sopra quelli della riga singola)
  const groupRowProps = line => {
    const ids = memberIds(line)
    const unionKeys = source => {
      const keys = [...new Set(ids.flatMap(rowId => Object.keys(source[rowId] || {})))]
      return keys.length ? keys : null
    }
    return {
      _selected: ids.every(rowId => selectedIds.has(rowId)),
      _onSelectToggle: () => setSelectedIds(prev => {
        const next = new Set(prev)
        const all = ids.every(rowId => next.has(rowId))
        ids.forEach(rowId => all ? next.delete(rowId) : next.add(rowId))
        return next
      }),
      _onLongPressSelect: () => { setSelectMode(true); setSelectedIds(new Set(ids)) },
      _pendingFields: unionKeys(pendingOverrides),
      _failFields: unionKeys(failFlash),
      _onToggleLoaded: () => toggleGroup(line, 'loaded'),
      _onToggleReturned: (_, forceOut = false) => toggleGroup(line, 'returned', { forceOut }),
      _onTogglePronto: () => toggleGroup(line, 'pronto'),
      _onToggleMancante: () => toggleGroup(line, 'mancante'),
      // "5 Lista principale + 5 Palco", e le note dell'evento col nome della loro lista
      ...mergedLabels(line._members, eventLists, rowListId, listLabel),
    }
  }

  // Quali righe selezionate può toccare ogni azione di gruppo:
  // - mancante: qualsiasi riga non ancora rientrata
  // - caricamento parziale: riga semplice non ancora caricata, con più pezzi
  // - rientro parziale: riga semplice già caricata e non rientrata, con più pezzi
  // - rotto: oggetto di magazzino (non kit/extra/consumabile) già caricato e non rientrato
  // (valgono in ogni fase: conta lo stato della riga, non la scheda Pronto/Carico/Scarico)
  const selectedRows = allEventItems.filter(i => selectedIds.has(i.id))
  // Oggetti attualmente visibili nella lista (stessa regola del disegno qui sotto: in Scarico
  // niente mancanti, e il filtro di ricerca): la casella accanto al titolo seleziona questi.
  const visibleItems = (mode === 'return' ? items.filter(i => !i.mancante) : items).filter(i => matchesSearch(itemListSearch, i.name))
  const visibleSelectedCount = visibleItems.filter(i => selectedIds.has(i.id)).length
  const allVisibleSelected = visibleItems.length > 0 && visibleSelectedCount === visibleItems.length
  const toggleAllVisible = () => setSelectedIds(prev => {
    const next = new Set(prev)
    if (allVisibleSelected) visibleItems.forEach(i => next.delete(i.id)); else visibleItems.forEach(i => next.add(i.id))
    return next
  })
  const missingRows = selectedRows.filter(i => !i.returned)
  // Le finestre delle quantità lavorano sulle righe come si vedono (unite, se si guardano tutte le liste)
  const selectedLines = mergedView ? mergeEqualRows(selectedRows) : selectedRows
  const selectedLineCount = mergedView ? selectedLines.length : selectedIds.size
  const partialRows = selectedLines.filter(i => !i.isBundle && (i.qty || 1) > 1 && i.loaded && !i.returned && !i.mancante)
  // Caricamento parziale: oggetto semplice con più pezzi, non ancora caricato né rientrato né mancante
  const partialLoadRows = selectedLines.filter(i => !i.isBundle && (i.qty || 1) > 1 && !i.loaded && !i.returned && !i.mancante)
  const brokenRows = selectedLines.filter(i => !i.isBundle && !i.isExtra && i.category !== 'Consumabili' && i.loaded && !i.returned && !i.mancante)
  const allSelectedMissing = missingRows.length > 0 && missingRows.every(i => i.mancante)

  const applyBulkMissing = async () => {
    if (!requireOperator()) return
    if (missingRows.length === 0) return
    const target = !allSelectedMissing
    const ids = new Set(missingRows.map(i => i.id))
    setBulkSaving(true)
    missingRows.forEach(i => setOptimistic(i.id, { mancante: target }))
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(eventRef)
        if (!snap.exists()) return
        tx.update(eventRef, { items: (snap.data().items || []).map(i => ids.has(i.id) ? { ...i, mancante: target } : i) })
      })
    } catch (e) {
      setSaveError(t('workerScanner.saveErrorMessage'))
      missingRows.forEach(i => clearOptimistic(i.id, ['mancante']))
      setBulkSaving(false)
      return
    }
    missingRows.forEach(i => logItemActivity({
      teamId, eventId: id, eventName: event?.name, itemId: i.id, itemName: i.name,
      catalogItemId: i.isExtra ? null : (i.itemRef || i.id),
      listId: rowListId(i), action: target ? 'missing' : 'unmissing', profile: actor.profile, userId: actor.userId,
    }))
    setBulkSaving(false)
    exitSelectMode()
  }

  const dialogRows = kind => kind === 'partial' ? partialRows : kind === 'load' ? partialLoadRows : brokenRows

  const openPowerPatch = async () => {
    setPowerLoading(true)
    try {
      setPowerCatalog(await loadPowerCatalog(selectedRows))
    } catch {
      setSaveError(t('workerScanner.saveErrorMessage'))
    } finally { setPowerLoading(false) }
  }

  const openBulkDialog = kind => {
    const rows = dialogRows(kind)
    setBulkDraft({ qtys: Object.fromEntries(rows.map(r => [r.id, 1])), note: '' })
    setBulkDialog(kind)
  }

  const applyBulkDialog = async () => {
    if (!requireOperator()) return
    const rows = dialogRows(bulkDialog)
    if (rows.length === 0) return
    setBulkSaving(true)
    try {
      for (const row of rows) {
        const n = bulkDraft.qtys[row.id] || 1
        if (row._members) await applySplitDialog(bulkDialog, row, n, bulkDraft.note.trim())
        else if (bulkDialog === 'partial') await partialReturnRow(row, n)
        else if (bulkDialog === 'load') await partialLoadRow(row, n)
        else await brokenReturnRow(row, n, bulkDraft.note.trim())
      }
    } finally {
      setBulkSaving(false)
    }
    exitSelectMode()
  }

  const scanResult = {
    pronto:           { bg:'rgba(79,195,247,0.15)',  border:'rgba(79,195,247,0.4)',  color:'var(--blue)',    icon:'📋', title:t('workerScanner.prontoTitle'), msg: i => t('workerScanner.prontoMsg', { name: i?.name }) },
    already_pronto:   { bg:'rgba(79,195,247,0.1)',   border:'rgba(79,195,247,0.3)',  color:'var(--blue)',    icon:'ℹ️', title:t('workerScanner.alreadyPreparedTitle'), msg: i => t('workerScanner.alreadyPreparedMsg', { name: i?.name }) },
    loaded:           { bg:'rgba(245,166,35,0.15)', border:'rgba(245,166,35,0.4)', color:'var(--accent2)', icon:'🚛', title:t('workerScanner.loadedTitle'), msg: i => t('workerScanner.loadedMsg', { name: i?.name }) },
    returned:         { bg:'rgba(105,240,174,0.15)', border:'rgba(105,240,174,0.4)', color:'var(--green)', icon:'✅', title:t('workerScanner.returnedTitle'), msg: i => t('workerScanner.returnedMsg', { name: i?.name }) },
    not_found:        { bg:'rgba(255,82,82,0.1)',   border:'rgba(255,82,82,0.3)',   color:'var(--red)',    icon:'❓', title:t('workerScanner.notFoundTitle'), msg: i => t('workerScanner.notFoundMsg', { code: lastScan?.code }) },
    not_in_list:      { bg:'rgba(255,82,82,0.1)',   border:'rgba(255,82,82,0.3)',   color:'var(--red)',    icon:'⚠️', title:t('workerScanner.notInListTitle'), msg: i => t('workerScanner.notInListMsg', { name: i?.name }) },
    already_loaded:   { bg:'rgba(79,195,247,0.1)',  border:'rgba(79,195,247,0.3)',  color:'var(--blue)',   icon:'ℹ️', title:t('workerScanner.alreadyLoadedTitle'), msg: i => t('workerScanner.alreadyLoadedMsg', { name: i?.name }) },
    already_returned: { bg:'rgba(79,195,247,0.1)',  border:'rgba(79,195,247,0.3)',  color:'var(--blue)',   icon:'ℹ️', title:t('workerScanner.alreadyReturnedTitle'), msg: i => t('workerScanner.alreadyReturnedMsg', { name: i?.name }) },
    not_loaded:       { bg:'rgba(255,82,82,0.1)',   border:'rgba(255,82,82,0.3)',   color:'var(--red)',    icon:'⚠️', title:t('workerScanner.notLoadedTitle'), msg: i => t('workerScanner.notLoadedMsg', { name: i?.name }) },
    wrong_instance:   { bg:'rgba(255,82,82,0.1)',   border:'rgba(255,82,82,0.3)',   color:'var(--red)',    icon:'🧳', title:t('workerScanner.wrongInstanceTitle'), msg: i => t('workerScanner.wrongInstanceMsg', { name: i?.name, scanned: lastScan?.scannedInstance, expected: (lastScan?.expectedInstances || []).join(', ') }) },
    instance_progress: { bg:'rgba(52,211,153,0.15)', border:'rgba(52,211,153,0.4)', color:'var(--green)', icon:'🧳', title:t('workerScanner.instanceProgressTitle', { done: lastScan?.doneCount, total: lastScan?.totalCount }), msg: i => t('workerScanner.instanceProgressMsg', { name: i?.name }) },
    marked_missing:   { bg:'rgba(234,88,12,0.12)',   border:'rgba(234,88,12,0.3)',   color:'#ea580c',       icon:'⚠️', title:t('workerScanner.markedMissingTitle'), msg: i => t('workerScanner.markedMissingMsg', { name: i?.name }) },
  }

  const srOnlyStyle = { position:'absolute', width:1, height:1, padding:0, margin:-1, overflow:'hidden', whiteSpace:'nowrap', border:0, clip:'rect(0,0,0,0)' }

  return (
    <div style={{ minHeight:'100dvh', background:'var(--bg)', display:'flex', flexDirection:'column', paddingBottom:'calc(env(safe-area-inset-bottom, 0px) + 48px)' }}>
      {/* Alla Postazione magazzino senza operatore la lista è bloccata: si sblocca scansionando il badge */}

      {saveError && (
        <div role="alert" style={{ position:'fixed', top:16, left:'50%', transform:'translateX(-50%)', zIndex:999, background:'rgba(40,16,20,0.97)', border:'1.5px solid var(--red)', borderRadius:14, padding:'12px 18px', maxWidth:'90vw', boxShadow:'0 8px 32px rgba(0,0,0,0.35)', display:'flex', alignItems:'center', gap:10 }}>
          <Warn size={16} />
          <p style={{ color:'#fff', fontSize:13, fontWeight:600, lineHeight:1.4 }}>{saveError}</p>
          <button onClick={() => setSaveError('')} aria-label={t('common.close')} style={{ background:'transparent', color:'rgba(255,255,255,0.7)', fontSize:16, fontWeight:700, flexShrink:0, padding:'0 2px' }}>✕</button>
        </div>
      )}
      {/* Avviso "la lista è cambiata" — stesso idioma del banner sopra ma
          intenzionalmente poco invasivo (nessuna icona d'allarme, nessun
          colore rosso, si chiude da solo): deve notarsi senza interrompere
          chi sta scansionando, vedi notifyListChanged in EventDetail.jsx. */}
      {listChangedMsg && (
        <div role="status" style={{ position:'fixed', top: saveError ? 78 : 16, left:'50%', transform:'translateX(-50%)', zIndex:998, background:'var(--card)', border:'1.5px solid var(--blue)', borderRadius:14, padding:'10px 18px', maxWidth:'90vw', boxShadow:'0 8px 32px rgba(0,0,0,0.25)', display:'flex', alignItems:'center', gap:9, color:'var(--blue)' }}>
          <Check size={15} />
          <p style={{ color:'var(--text)', fontSize:13, fontWeight:600, lineHeight:1.4 }}>{listChangedMsg}</p>
        </div>
      )}

      {/* Popup rientro consumabile — verde per "pieno" (torna disponibile),
          rosso tenue per "vuoto" (non lo tocca): un consumabile che torna
          parzialmente usato è normale (es. la tanica del fumo con un quarto
          di liquido) e non è questo il caso da segnalare — solo se è vuoto
          per davvero. Il rosso pieno resta riservato alle azioni
          distruttive/negative del resto dell'app.
          Cliccare fuori NON equivale a "vuoto": annulla l'intera spunta e
          riporta la riga a non rientrata, così chi ha aperto il popup per
          sbaglio può controllare con calma e ripetere la scelta giusta. */}
      {consumableConfirm && createPortal(
        <div
          onClick={() => resolveConsumableConfirm(null)}
          style={{ position:'fixed', inset:0, zIndex:10050, background:'rgba(10,12,18,0.5)', backdropFilter:'blur(6px)', WebkitBackdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}
        >
          <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true"
            style={{ background:'var(--c-surface)', borderRadius:24, padding:'26px 22px 20px', width:'100%', maxWidth:330, textAlign:'center', boxShadow:'0 24px 70px rgba(0,0,0,0.35)' }}>
            <h3 style={{ fontSize:18, fontWeight:800, color:'var(--c-ink)', margin:'0 0 6px', letterSpacing:'-0.3px' }}>
              {t('workerScanner.consumableReturnTitle')}
            </h3>
            <p style={{ fontSize:14, color:'var(--c-ink2)', margin:0, lineHeight:1.45 }}>
              {t('workerScanner.consumableReturnMessage', { name: consumableConfirm.name })}
            </p>
            <div style={{ display:'flex', gap:10, marginTop:20 }}>
              <button onClick={() => resolveConsumableConfirm(false)}
                style={{ flex:1, padding:12, borderRadius:13, fontSize:14, fontWeight:700, background:'rgba(220,38,38,0.1)', color:'var(--c-danger)', border:'none', cursor:'pointer' }}>
                {t('workerScanner.consumableReturnConsumed')}
              </button>
              <button onClick={() => resolveConsumableConfirm(true)}
                style={{ flex:1, padding:12, borderRadius:13, fontSize:14, fontWeight:700, background:'#16a34a', color:'#fff', border:'none', cursor:'pointer' }}>
                {t('workerScanner.consumableReturnIntact')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Popup "già caricato altrove o rotto" — nessuna unità libera per
          questo scan: il magazziniere sceglie se rinunciare a questa riga
          (mancante) o forzare comunque il carico (es. errore di catalogo,
          il pezzo è davvero lì in mano). */}
      {loadConflict && createPortal(
        <div
          onClick={() => resolveLoadConflict('cancel')}
          style={{ position:'fixed', inset:0, zIndex:10050, background:'rgba(10,12,18,0.5)', backdropFilter:'blur(6px)', WebkitBackdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}
        >
          <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true"
            style={{ background:'var(--c-surface)', borderRadius:24, padding:'26px 22px 20px', width:'100%', maxWidth:330, textAlign:'center', boxShadow:'0 24px 70px rgba(0,0,0,0.35)' }}>
            <h3 style={{ fontSize:18, fontWeight:800, color:'var(--c-ink)', margin:'0 0 6px', letterSpacing:'-0.3px' }}>
              {t('workerScanner.loadConflictTitle')}
            </h3>
            <p style={{ fontSize:14, color:'var(--c-ink2)', margin:0, lineHeight:1.45 }}>
              {t(loadConflict.reason === 'broken' ? 'workerScanner.loadConflictBrokenMessage' : 'workerScanner.loadConflictLoadedMessage', { name: loadConflict.name })}
            </p>
            <div style={{ display:'flex', flexDirection:'column', gap:8, marginTop:20 }}>
              <button onClick={() => resolveLoadConflict('missing')}
                style={{ padding:12, borderRadius:13, fontSize:14, fontWeight:700, background:'rgba(234,88,12,0.1)', color:'#ea580c', border:'none', cursor:'pointer' }}>
                {t('workerScanner.loadConflictMarkMissing')}
              </button>
              <button onClick={() => resolveLoadConflict('anyway')}
                style={{ padding:12, borderRadius:13, fontSize:14, fontWeight:700, background:'var(--accent2)', color:'#fff', border:'none', cursor:'pointer' }}>
                {t('workerScanner.loadConflictAnyway')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Annunci per screen reader: il popup/il messaggio bloccato sono
          puramente visivi e temporizzati, altrimenti non arriverebbero a chi
          non guarda lo schermo nel momento esatto in cui compaiono. Regioni
          sempre montate (non condizionate) perché molti screen reader non
          annunciano l'inserimento di un intero live-region nuovo di zecca. */}
      <div aria-live="polite" role="status" style={srOnlyStyle}>
        {scanToast ? `${scanResult[scanToast.action].title}. ${scanToast.item?.name || (scanToast.code ? t('scanner.code', { code: scanToast.code }) : '')}` : ''}
      </div>
      <div aria-live="assertive" role="alert" style={srOnlyStyle}>
        {phaseBlockedMsg}
      </div>
      <div aria-live="polite" role="status" style={srOnlyStyle}>
        {listSwitchMsg}
      </div>

      {/* - Popup centrale post-scansione - */}
      {scanToast && (() => {
        const r = scanResult[scanToast.action]
        const isOk = ['pronto','loaded','returned','instance_progress'].includes(scanToast.action)
        return (
          <div style={{ position:'fixed', inset:0, zIndex:500, display:'flex', alignItems:'center', justifyContent:'center', pointerEvents:'none' }}>
            <div style={{
              background: isOk ? 'rgba(22,40,30,0.97)' : 'rgba(40,16,20,0.97)',
              border: `2px solid ${isOk ? 'var(--green)' : 'var(--red)'}`,
              borderRadius:24, padding:'28px 32px', textAlign:'center', minWidth:260, maxWidth:320,
              boxShadow:'0 12px 48px rgba(0,0,0,0.7)',
              animation:'fadeInUp 0.2s cubic-bezier(0.32,0.72,0,1) both',
            }}>
              <div style={{ fontSize:56, marginBottom:12 }}>{r.icon}</div>
              <p style={{ fontWeight:800, fontSize:22, color:r.color, marginBottom:8 }}>{r.title}</p>
              <p style={{ color:'var(--text)', fontSize:16, lineHeight:1.4 }}>{scanToast.item?.name || t('scanner.code', { code: scanToast.code })}</p>
              {/* Rientro multiplo (vedi processCode: un solo scan rientra
                  tutte le righe non ancora rientrate di questo oggetto, in
                  qualunque lista) — senza questo avviso sembrerebbe rientrata
                  solo una riga anche quando in realtà lo sono di più. */}
              {scanToast.count > 1 && (
                <p style={{ color:'var(--text2)', fontSize:13, fontWeight:700, marginTop:6 }}>{t('workerScanner.returnedMultiCount', { count: scanToast.count })}</p>
              )}
              {/* Nella vista unita di Scarico (activeList === ALL_LISTS_ID) non
                  esiste un "mismatch" — mostra comunque la lista di provenienza,
                  ma solo per gli oggetti fuori dalla principale, altrimenti
                  comparirebbe su quasi ogni scansione senza dire nulla di utile. */}
              {isInOtherList(scanToast.item) && (
                // Toccabile: passa subito a quella lista invece di doverla
                // cercare a mano — il popup ha pointerEvents:none (riga
                // ~1036), va riattivato qui sul singolo bottone.
                <button
                  onClick={() => { setActiveListId(rowListId(scanToast.item)); setScanToast(null) }}
                  aria-label={t('workerScanner.goToListAria', { name: listLabel(eventLists.find(l => l.id === rowListId(scanToast.item))) })}
                  style={{ pointerEvents:'auto', background:'transparent', border:'none', padding:0, marginTop:6, color:'var(--blue)', fontSize:13, fontWeight:700, textDecoration:'underline', cursor:'pointer' }}
                >
                  {t('workerScanner.inOtherList', { name: listLabel(eventLists.find(l => l.id === rowListId(scanToast.item))) })} →
                </button>
              )}
              {scanToast.location && (
                <div style={{ display:'inline-flex', alignItems:'center', gap:5, marginTop:12, background:'rgba(79,195,247,0.12)', border:'1px solid rgba(79,195,247,0.3)', borderRadius:8, padding:'6px 16px' }}>
                  <span>📍</span>
                  <span style={{ color:'var(--blue)', fontWeight:800, fontSize:15 }}>{scanToast.location}</span>
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* - Header compatto - */}
      <style>{`
        .phase-stepper {
          position: relative;
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          background: var(--card2);
          border: 1px solid var(--border);
          border-radius: 14px;
          padding: 4px;
          margin-top: 10px;
        }
        .phase-stepper-thumb {
          position: absolute;
          top: 4px; bottom: 4px; left: 4px;
          width: calc((100% - 8px) / 3);
          border-radius: 10px;
          transition: transform 0.35s cubic-bezier(0.65,0,0.35,1), background 0.25s ease;
          box-shadow: 0 2px 8px rgba(0,0,0,0.25);
        }
        .phase-stepper-btn {
          position: relative; z-index: 1;
          display: flex; align-items: center; justify-content: center;
          gap: 6px;
          padding: 10px 4px;
          min-height: 44px;
          border-radius: 10px;
          background: transparent;
          color: var(--text2);
          font-size: 12.5px; font-weight: 700;
          transition: color 0.25s ease, opacity 0.2s ease;
          -webkit-tap-highlight-color: transparent;
        }
        .phase-stepper-btn.active { color: white; }
        .phase-stepper-btn.blocked { opacity: 0.4; }
        @keyframes phaseShake {
          0%, 100% { transform: translateX(0); }
          25% { transform: translateX(-4px); }
          75% { transform: translateX(4px); }
        }
        .phase-stepper-btn.shake { animation: phaseShake 0.3s ease; }
        @media (prefers-reduced-motion: reduce) {
          .phase-stepper-thumb { transition: none; }
          .phase-stepper-btn.shake { animation: none; }
        }
      `}</style>
      <div style={{ padding:'52px 16px 12px', background:'var(--bg2)', borderBottom:'1px solid var(--border)' }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          {/* replace, non push: altrimenti ogni volta che si entra qui
              (da EventDetail admin o da WorkerHome) e si torna indietro con
              questo bottone si aggiunge una voce IN PIÙ nella cronologia
              invece di tornare a quella già esistente — il tasto indietro
              del browser finiva per fare da avanti/indietro in loop tra
              questa pagina e quella da cui si era arrivati. */}
          <button onClick={() => { stopScanner(); navigate(backPath !== '/' && profile?.role === 'admin' && !isMobile ? `/events?e=${id}` : backPath, { replace: true }) }}
            style={{ background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text2)', borderRadius:10, padding:'8px 14px', fontSize:14, fontWeight:600 }}>
            ← {t('common.back')}
          </button>
        </div>

        {/* Stepper a 3 fasi: Pronto ↔ Carico si scambiano liberamente (in
            tanti saltano la preparazione), ma non si passa a Scarico senza
            aver caricato almeno un oggetto — un tap lì mentre è bloccato fa
            un piccolo scatto e mostra il motivo, invece di non fare nulla. */}
        <div
          className="phase-stepper" role="tablist" aria-label={t('workerScanner.modeLoadTitle')}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.preventDefault()
            const idx = PHASE_KEYS.indexOf(mode)
            const dir = e.key === 'ArrowRight' ? 1 : -1
            const nextKey = PHASE_KEYS[(idx + dir + PHASE_KEYS.length) % PHASE_KEYS.length]
            if (nextKey === 'return' && loaded === 0) {
              setReturnShake(true)
              setTimeout(() => setReturnShake(false), 320)
              setPhaseBlockedMsg(t('workerScanner.cannotStartReturnYet'))
              setTimeout(() => setPhaseBlockedMsg(''), 2200)
            } else {
              setMode(nextKey)
              setLastScan(null)
            }
            stepperBtnRefs.current[nextKey]?.focus()
          }}
        >
          <div className="phase-stepper-thumb" style={{
            transform: `translateX(${{ pronto:0, load:1, return:2 }[mode] * 100}%)`,
            background: phaseColor,
          }} />
          {[
            { key:'pronto', label:t('workerScanner.phasePronto'), Icon:Check },
            { key:'load',   label:t('workerScanner.phaseLoad'),   Icon:Truck },
            { key:'return', label:t('workerScanner.phaseReturn'), Icon:Unload },
          ].map(p => {
            const blocked = p.key === 'return' && mode !== 'return' && loaded === 0
            return (
              <button
                key={p.key}
                ref={el => { stepperBtnRefs.current[p.key] = el }}
                role="tab"
                aria-selected={mode === p.key}
                aria-disabled={blocked}
                tabIndex={mode === p.key ? 0 : -1}
                className={`phase-stepper-btn${mode === p.key ? ' active' : ''}${blocked ? ' blocked' : ''}${returnShake && p.key === 'return' ? ' shake' : ''}`}
                onClick={() => {
                  if (blocked) {
                    setReturnShake(true)
                    setTimeout(() => setReturnShake(false), 320)
                    setPhaseBlockedMsg(t('workerScanner.cannotStartReturnYet'))
                    setTimeout(() => setPhaseBlockedMsg(''), 2200)
                    return
                  }
                  if (mode !== p.key) { setMode(p.key); setLastScan(null) }
                }}
              >
                <p.Icon size={15} />
                {p.label}
              </button>
            )
          })}
        </div>
        {phaseBlockedMsg && (
          <p style={{ color:'var(--red)', fontSize:12, fontWeight:600, marginTop:6, textAlign:'center' }}>{phaseBlockedMsg}</p>
        )}

        <div style={{ display:'flex', alignItems:'center', gap:8, marginTop:10 }}>
          <h1 style={{ fontSize:18, fontWeight:800, letterSpacing:'-0.3px', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{event.name}</h1>
          {event.notes && (
            <button
              onClick={() => setShowEventNotes(v => !v)}
              aria-label={t('workerScanner.eventNotesToggle')}
              aria-pressed={showEventNotes}
              style={{
                flexShrink:0, width:40, height:40, borderRadius:'50%',
                background: showEventNotes ? 'var(--blue)' : 'rgba(79,195,247,0.15)',
                border:'1px solid rgba(79,195,247,0.35)',
                color: showEventNotes ? 'white' : 'var(--blue)',
                fontWeight:900, fontSize:12,
                display:'flex', alignItems:'center', justifyContent:'center',
              }}
            >
              {showEventNotes ? '✕' : 'i'}
            </button>
          )}
        </div>
        {event.location && <p style={{ color:'var(--text2)', fontSize:13, marginTop:2 }}>📍 {event.location}</p>}
        {/* Selettore lista di carico — solo se l'evento ne ha più di una. Si
            parte SEMPRE da "Tutte" (vista unita di tutte le liste,
            ALL_LISTS_ID), in ogni fase: contatori, checklist e scansioni
            valgono per l'intero evento, senza dover sapere da quale lista
            arriva ogni oggetto. I bottoni lista sono un filtro facoltativo
            per guardarne una sola; una scansione di un oggetto di un'altra
            lista lo dice esplicitamente. */}
        {multiList && (
          <div role="tablist" aria-label={t('workerScanner.listSelectorAria')} style={{ display:'flex', gap:6, overflowX:'auto', marginTop:10, paddingBottom:2, scrollbarWidth:'none', WebkitOverflowScrolling:'touch' }}>
            {(() => {
              // Come nella lista unita: un oggetto presente in più liste conta una volta
              const progress = lineProgress(allEventItems, doneField)
              const isActive = activeList === ALL_LISTS_ID
              return (
                <button
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => { setActiveListId(ALL_LISTS_ID); setItemListSearch('') }}
                  style={{
                    flexShrink:0, padding:'7px 12px', borderRadius:20, fontSize:12.5, fontWeight:700, whiteSpace:'nowrap',
                    background: isActive ? phaseColor : 'var(--card2)',
                    color: isActive ? '#fff' : 'var(--text2)',
                    border: `1px solid ${isActive ? phaseColor : 'var(--border)'}`,
                  }}
                >
                  {t('workerScanner.allLists')} · {progress.done}/{progress.total}
                </button>
              )
            })()}
            {visibleLists.map(l => {
              const rows = allEventItems.filter(i => rowListId(i) === l.id && !i.mancante)
              const doneCount = rows.filter(i => i[doneField]).length
              const isActive = l.id === activeList
              return (
                <button
                  key={l.id}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => { setActiveListId(l.id); setItemListSearch('') }}
                  style={{
                    flexShrink:0, padding:'7px 12px', borderRadius:20, fontSize:12.5, fontWeight:700, whiteSpace:'nowrap',
                    background: isActive ? phaseColor : 'var(--card2)',
                    color: isActive ? '#fff' : 'var(--text2)',
                    border: `1px solid ${isActive ? phaseColor : 'var(--border)'}`,
                  }}
                >
                  {listLabel(l)} · {doneCount}/{rows.length}
                </button>
              )
            })}
          </div>
        )}
        {listSwitchMsg && (
          <p style={{ color:phaseColor, fontSize:12, fontWeight:700, marginTop:6, textAlign:'center' }}>{listSwitchMsg}</p>
        )}
        {showEventNotes && event.notes && (
          <div style={{
            marginTop:10, padding:'12px 14px',
            background:'rgba(79,195,247,0.07)',
            border:'1px solid rgba(79,195,247,0.2)',
            borderRadius:10,
            maxHeight:160, overflowY:'auto',
          }}>
            <p style={{ color:'var(--text)', fontSize:14, lineHeight:1.7, whiteSpace:'pre-wrap' }}>{event.notes}</p>
          </div>
        )}
      </div>

      {/* - Camera / Scanner - */}
      <div style={{ padding:'12px 16px 0', flex:1 }}>
        <div style={{
          borderRadius:20, overflow:'hidden',
          border:`2px solid ${scanning ? phaseColor : 'var(--border)'}`,
          transition:'border-color 0.3s',
          background:'var(--card)',
        }}>
          {/* qr-worker SEMPRE nel DOM - Html5Qrcode ne ha bisogno al momento dell'init */}
          <div style={{ position:'relative', display: scanning ? 'block' : 'none' }}>
            <div id="qr-worker" style={{ width:'100%' }} />
            {lastScan && (() => {
              const r = scanResult[lastScan.action]
              return (
                <div style={{ position:'absolute', bottom:0, left:0, right:0, background: r.bg.replace('0.1','0.95').replace('0.15','0.95'), backdropFilter:'blur(10px)', padding:'14px 16px', borderTop:`2px solid ${r.border}`, animation:'slideUp 0.2s ease' }}>
                  <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                    <span style={{ fontSize:28 }}>{r.icon}</span>
                    <div style={{ flex:1, minWidth:0 }}>
                      <p style={{ fontWeight:800, fontSize:16, color:r.color }}>{r.title}</p>
                      <p style={{ color:'var(--text)', fontSize:13, marginTop:1 }}>{r.msg(lastScan.item)}</p>
                      {lastScan.count > 1 && (
                        <p style={{ color:'var(--text2)', fontSize:12, fontWeight:700, marginTop:1 }}>{t('workerScanner.returnedMultiCount', { count: lastScan.count })}</p>
                      )}
                      {lastScan.location && (
                        <div style={{ display:'inline-flex', alignItems:'center', gap:4, marginTop:5, background:'rgba(79,195,247,0.18)', border:'1px solid rgba(79,195,247,0.4)', borderRadius:6, padding:'3px 10px' }}>
                          <span style={{ fontSize:12 }}>📍</span>
                          <span style={{ color:'var(--blue)', fontSize:13, fontWeight:800 }}>{lastScan.location}</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })()}
            <button onClick={stopScanner}
              style={{ position:'absolute', top:10, right:10, background:'rgba(0,0,0,0.65)', color:'white', borderRadius:20, padding:'6px 14px', fontSize:12, fontWeight:700 }}>
              ■ Stop
            </button>
          </div>

          {!scanning && (
            <button onClick={startScanner} style={{
              width:'100%', padding:'36px 20px', textAlign:'center', background:'transparent',
              display:'flex', flexDirection:'column', alignItems:'center', gap:12,
            }}>
              <div style={{
                width:72, height:72, borderRadius:20,
                background: mode === 'pronto' ? 'rgba(79,195,247,0.13)' : mode === 'load' ? 'rgba(245,166,35,0.15)' : 'rgba(52,211,153,0.12)',
                border:`2px dashed ${mode === 'pronto' ? 'rgba(79,195,247,0.45)' : mode === 'load' ? 'rgba(245,166,35,0.5)' : 'rgba(52,211,153,0.4)'}`,
                display:'flex', alignItems:'center', justifyContent:'center', fontSize:32,
              }}>
                📷
              </div>
              <div>
                <p style={{ fontWeight:800, fontSize:17, color:'var(--text)' }}>{t('scanner.startCamera')}</p>
                <p style={{ color:'var(--text2)', fontSize:13, marginTop:4 }}>
                  {mode === 'pronto' ? t('workerScanner.prontoHint') : mode === 'load' ? t('workerScanner.loadHint') : t('workerScanner.returnHint')}
                </p>
              </div>
            </button>
          )}
        </div>

        {error && <div style={{ background:'rgba(255,82,82,0.1)', border:'1px solid rgba(255,82,82,0.3)', borderRadius:12, padding:'12px 16px', color:'var(--red)', marginTop:10, fontSize:14 }}>{error}</div>}

        {/* Lista carico - compatta con categorie */}
        <div style={{ marginTop:14, marginBottom:16 }}>
          {/* Contatore mancanti al completamento della fase corrente (pronto/carico/rientro) */}
          {total > 0 && (() => {
            // Nella vista unita si contano le righe come si vedono (solo per questo riquadro: le fasi usano i conteggi veri)
            const lines = mergedView ? lineProgress(items, doneField) : null
            const done = lines ? lines.done : mode === 'pronto' ? prepared : mode === 'load' ? loaded : returned
            const shownTotal = lines ? lines.total : total
            const allDoneMsg = mode === 'pronto' ? t('workerScanner.allPrepared') : mode === 'load' ? t('workerScanner.allLoaded') : t('workerScanner.allReturned')
            const missingMsg = mode === 'pronto' ? t('workerScanner.itemsMissingPrep', { count: shownTotal - done }) : mode === 'load' ? t('workerScanner.itemsMissing', { count: shownTotal - done }) : t('workerScanner.itemsMissingReturn', { count: shownTotal - done })
            const ofTotalMsg = mode === 'pronto' ? t('workerScanner.preparedOfTotal', { prepared: done, total: shownTotal }) : mode === 'load' ? t('workerScanner.loadedOfTotal', { loaded: done, total: shownTotal }) : t('workerScanner.returnedOfTotal', { returned: done, total: shownTotal })
            return (
              <div
                onClick={() => firstUnloadedRef.current?.scrollIntoView({ behavior:'smooth', block:'center' })}
                style={{
                  display:'flex', alignItems:'center', gap:10,
                  padding:'10px 14px', borderRadius:12, marginBottom:8,
                  background: done === shownTotal ? 'rgba(52,211,153,0.10)' : 'rgba(216,56,63,0.07)',
                  border: `1px solid ${done === shownTotal ? 'rgba(52,211,153,0.30)' : 'rgba(216,56,63,0.20)'}`,
                  cursor: done === shownTotal ? 'default' : 'pointer',
                }}>
                <div style={{
                  width:36, height:36, borderRadius:10, flexShrink:0,
                  background: done === shownTotal ? 'rgba(52,211,153,0.22)' : 'var(--accent)',
                  color: done === shownTotal ? 'var(--green)' : 'white',
                  display:'flex', alignItems:'center', justifyContent:'center',
                  fontWeight:900, fontSize: done === shownTotal ? 20 : 17,
                }}>
                  {done === shownTotal ? '✓' : shownTotal - done}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <p style={{ fontWeight:700, fontSize:13, color:'var(--text)' }}>
                    {done === shownTotal ? allDoneMsg : missingMsg}
                  </p>
                  <div style={{ marginTop:5, height:4, borderRadius:4, background:'var(--border)', overflow:'hidden' }}>
                    <div style={{
                      height:'100%', width:'100%', borderRadius:4,
                      transformOrigin:'left', transition:'transform 0.4s ease',
                      transform:`scaleX(${shownTotal > 0 ? done / shownTotal : 0})`,
                      background: done === shownTotal ? 'var(--green)' : 'var(--accent)',
                    }} />
                  </div>
                  <p style={{ fontSize:11, color:'var(--text2)', marginTop:3 }}>{ofTotalMsg}</p>
                </div>
              </div>
            )
          })()}

          {items.length > 0 && (
            <div style={{ display:'flex', alignItems:'center', gap:8, marginTop:8, marginBottom:16 }}>
            <div style={{ position:'relative', display:'flex', alignItems:'center', flex:1, minWidth:0 }}>
              <svg style={{ position:'absolute', left:10, pointerEvents:'none' }} viewBox="0 0 24 24" fill="var(--text3)" width="14" height="14"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
              <label htmlFor="ws-item-search" style={srOnlyStyle}>{t('workerScanner.searchItemsPlaceholder')}</label>
              <input id="ws-item-search" value={itemListSearch} onChange={e => setItemListSearch(e.target.value)}
                placeholder={t('workerScanner.searchItemsPlaceholder')}
                style={{ width:'100%', padding: itemListSearch ? '9px 34px 9px 32px' : '9px 10px 9px 32px', borderRadius:10, border:'1px solid var(--border)', background:'var(--card2)', color:'var(--text)', fontSize:13 }} />
              {itemListSearch && (
                <button onClick={() => setItemListSearch('')} aria-label={t('common.close')}
                  style={{ position:'absolute', right:6, width:26, height:26, borderRadius:6, background:'var(--card3)', color:'var(--text2)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>✕</button>
              )}
            </div>
            {/* Stesso bottone "Seleziona" di EventDetail (admin): sulla riga della ricerca, diventa "Annulla" in selezione */}
            <button type="button" className="btn-no-anim" aria-pressed={selectMode}
              onClick={() => selectMode ? exitSelectMode() : setSelectMode(true)}
              style={{ background: selectMode ? 'var(--card2)' : 'var(--card)', border:'1px solid var(--border)', color:'var(--text2)', borderRadius:10, padding:'9px 14px', fontSize:13, fontWeight:700, flexShrink:0, whiteSpace:'nowrap' }}>
              {selectMode ? t('common.cancel') : t('workerScanner.selectButton')}
            </button>
            </div>
          )}

          {/* Selezione su computer (come in EventDetail per gli admin): barra con contatore e
              azioni sotto il contatore degli oggetti mancanti; scorrendo la lista resta incollata in alto. Sta nello
              stesso contenitore della lista apposta: uno sticky si muove solo dentro il proprio
              genitore. Su telefono ci sono invece le pillole in basso (portale più sotto). */}
          {selectMode && !isMobile && (() => {
            const actions = [
              { key: 'power', label: t('powerPatch.chip'), enabled: selectedRows.length > 0 && !powerLoading, run: openPowerPatch },
              { key: 'missing', label: allSelectedMissing ? t('workerScanner.bulkNotMissing') : t('workerScanner.bulkMissing'), enabled: missingRows.length > 0, run: applyBulkMissing },
              { key: 'load', label: t('workerScanner.bulkLoadPartial'), enabled: partialLoadRows.length > 0, run: () => openBulkDialog('load') },
              { key: 'partial', label: t('workerScanner.bulkPartial'), enabled: partialRows.length > 0, run: () => openBulkDialog('partial') },
              { key: 'broken', label: t('workerScanner.bulkBroken'), enabled: brokenRows.length > 0, run: () => openBulkDialog('broken') },
            ]
            return (
              <div role="toolbar" className="rc-bulk-bar" aria-label={t('workerScanner.selectToolbarAria')}
                style={{ position:'sticky', top:8, zIndex:30, margin:'0 0 14px', background:'var(--card)', border:'1px solid var(--border)', borderRadius:'var(--radius)', padding:'10px 12px', boxShadow:'0 4px 16px rgba(0,0,0,0.08)', display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                <span style={{ fontSize:12, fontWeight:700, color:'var(--text2)', flexShrink:0, paddingRight:2 }}>{t('workerScanner.selectedCount', { count: selectedLineCount })}</span>
                {actions.map(a => (
                  <button key={a.key} type="button" className="btn-no-anim" disabled={!a.enabled || bulkSaving} onClick={a.run}
                    style={{ flexShrink:0, whiteSpace:'nowrap', padding:'8px 14px', borderRadius:20, fontSize:13, fontWeight:700, background:'var(--card2)', color: a.enabled ? 'var(--text)' : 'var(--text3)', border:'1px solid var(--border)', opacity: a.enabled ? 1 : 0.5 }}>
                    {a.label}
                  </button>
                ))}
              </div>
            )
          })()}

          <div style={{ display:'flex', alignItems:'center', gap:10, margin:'2px 0 8px' }}>
            {/* In selezione: casella accanto al titolo per scegliere (o togliere) tutti gli oggetti
                visibili della lista in un tocco — come per gli admin in EventDetail. "–" se solo alcuni. */}
            {selectMode && visibleItems.length > 0 && (
              <button type="button" className="rc-select-checkbox btn-no-anim" role="checkbox"
                aria-checked={allVisibleSelected ? true : visibleSelectedCount > 0 ? 'mixed' : false}
                aria-label={t('workerScanner.selectAllListAria')} onClick={toggleAllVisible}
                style={{ width:22, height:22, borderRadius:6, flexShrink:0, padding:0,
                  border:`2px solid ${visibleSelectedCount > 0 ? 'var(--accent)' : 'var(--border)'}`,
                  background: visibleSelectedCount > 0 ? 'var(--accent)' : 'transparent',
                  display:'flex', alignItems:'center', justifyContent:'center', color:'white', fontSize:14, fontWeight:900, lineHeight:1 }}>
                {allVisibleSelected ? '✓' : visibleSelectedCount > 0 ? '–' : ''}
              </button>
            )}
            <p style={{ color:'var(--text2)', fontSize:12, fontWeight:700, textTransform:'uppercase', letterSpacing:'0.6px' }}>
              {t('workerScanner.loadListTitle', mergedView
                ? { returned: lineProgress(items, 'returned').done, total: lineProgress(items, 'returned').total }
                : { returned: items.filter(i=>i.returned).length, total })}
            </p>
          </div>

          {/* Chiudi rent/install — solo qui, in fase Rientro, quando tutto è
              tornato: un rent/install non si archivia mai da solo come un
              evento normale (resta caricato apposta anche a lungo), quindi
              serve un'azione esplicita. Solo l'admin può farla: così verifica
              di persona che sia tornato tutto, e il giorno giusto. */}
          {profile?.role !== 'admin' && mode === 'return' && event?.type === 'installation' && allEventItems.some(i => !i.mancante) && allEventItems.filter(i => !i.mancante).every(i => i.returned) && (
            <p style={{ margin:'0 0 8px', padding:'11px 14px', borderRadius:12, background:'rgba(90,82,201,0.10)', border:'1px solid rgba(90,82,201,0.25)', color:'#5b4fcf', fontSize:13.5, fontWeight:700, textAlign:'center' }}>{t('workerScanner.waitingAdminClose')}</p>
          )}
          {profile?.role === 'admin' && mode === 'return' && event?.type === 'installation' && allEventItems.some(i => !i.mancante) && allEventItems.filter(i => !i.mancante).every(i => i.returned) && (
            <button onClick={() => setShowCloseInstallModal(true)}
              style={{ width:'100%', marginBottom:8, padding:'13px', borderRadius:12,
                background:'rgba(90,82,201,0.12)', border:'1px solid rgba(90,82,201,0.3)',
                color:'#7c6fcd', fontWeight:700, fontSize:14,
                display:'flex', alignItems:'center', justifyContent:'center', gap:8,
              }}>
              {t('eventDetail.closeInstallation')}
            </button>
          )}

          <div style={{ background:'var(--card)', border:'1px solid var(--border)', borderRadius:'var(--radius)', overflow:'hidden' }}>
            {items.length === 0
              ? <p style={{ padding:'20px', color:'var(--text2)', textAlign:'center', fontSize:14 }}>{t('workerScanner.listNotPrepared')}</p>
              : (() => {

                  const buildItemProps = (item, vehicleColor) => ({
                    ...item,
                    _vehicleColor: vehicleColor || null,
                    _selectMode: selectMode,
                    _selected: selectedIds.has(item.id),
                    _onSelectToggle: toggleSelected,
                    _onLongPressSelect: enterSelectModeWith,
                    _details: itemDetails[item.itemRef || item.id] || null,
                    // Campi/azione ancora in volo verso Firestore (bottone già
                    // "fatto" per il tocco immediato, ma non ancora confermato
                    // dal listener) e campi appena falliti (vedi clearOptimistic):
                    // servono al bottone per mostrare rispettivamente uno
                    // spinner discreto o un lampeggio rosso.
                    _pendingFields: pendingOverrides[item.id] ? Object.keys(pendingOverrides[item.id]) : null,
                    _failFields: failFlash[item.id] ? Object.keys(failFlash[item.id]) : null,
                    // "Fatto" per la fase attualmente in vista (pronto/carico/
                    // rientro) — usato per l'opacità della riga: prima era
                    // sempre legata a `loaded`, quindi in fase di rientro ogni
                    // riga risultava già sbiadita (tutte caricate) e non si
                    // distingueva più cosa manca ancora da far rientrare.
                    _phaseDone: mode === 'pronto' ? item.pronto : mode === 'load' ? item.loaded : item.returned,
                    // Ogni toggle rilegge e riscrive event.items dentro una
                    // transazione Firestore: con più persone sulla stessa lista,
                    // un semplice "leggi poi scrivi" perde in silenzio le
                    // modifiche altrui fatte nel frattempo — la transazione
                    // riprova automaticamente da una lettura fresca se qualcun
                    // altro ha scritto nel mezzo.
                    _onToggleLoaded: async (itemId) => {
                      if (!requireOperator()) return
                      const newLoadedGuess = !item.loaded
                      // Stesso controllo di processCode (scanner a codice): anche
                      // spuntando la riga a mano invece di scansionare, non deve
                      // essere possibile "caricare" un pezzo già caricato su
                      // un'altra lista o segnato rotto senza almeno un avviso.
                      if (newLoadedGuess) {
                        const catalogItemId = item.itemRef || itemId
                        let catalogData = null
                        try {
                          const catalogSnap = await getDoc(doc(db, 'items', catalogItemId))
                          if (catalogSnap.exists()) catalogData = catalogSnap.data()
                        } catch (e) {}
                        if (catalogData && (catalogData.availableQty ?? catalogData.totalQty ?? 0) <= 0) {
                          const reason = (catalogData.brokenQty || 0) >= (catalogData.totalQty || 0) ? 'broken' : 'loaded'
                          const choice = await askLoadConflict(item.name, reason)
                          if (choice === 'cancel') return
                          if (choice === 'missing') {
                            setOptimistic(itemId, { mancante: true })
                            try {
                              await runTransaction(db, async (tx) => {
                                const snap = await tx.get(eventRef)
                                if (!snap.exists()) return
                                const evItems = snap.data().items || []
                                tx.update(eventRef, { items: evItems.map(i => i.id !== itemId ? i : { ...i, mancante: true }) })
                              })
                            } catch (e) {
                              setSaveError(t('workerScanner.saveErrorMessage'))
                              clearOptimistic(itemId, ['mancante'])
                            }
                            return
                          }
                          // choice === 'anyway' → prosegue sotto come sempre
                        }
                      }
                      setOptimistic(itemId, {
                        loaded: newLoadedGuess,
                        pronto: newLoadedGuess ? true : item.pronto,
                      })
                      let itm, newLoaded
                      try {
                        await runTransaction(db, async (tx) => {
                          const snap = await tx.get(eventRef)
                          if (!snap.exists()) return
                          const evItems = snap.data().items || []
                          const current = evItems.find(i => i.id === itemId)
                          if (!current) return
                          newLoaded = !current.loaded
                          itm = current
                          tx.update(eventRef, { items: evItems.map(i => i.id !== itemId ? i : {
                            ...i, loaded: newLoaded,
                            // Carico implica pronto: se salta la fase pronto e
                            // carica direttamente, non deve risultare "mancante"
                            // nella lista pronto.
                            ...(newLoaded ? { pronto: true } : {}),
                            // Se si "smarca" manualmente, azzera anche i bauli
                            // già scansionati per questa fase — altrimenti al
                            // prossimo giro lo scanner direbbe "già caricato" su
                            // un baule mai davvero ri-scansionato in un nuovo ciclo.
                            ...(!newLoaded ? { scannedInstances: { ...(i.scannedInstances || {}), load: [] }, scannedCount: { ...(i.scannedCount || {}), load: 0 } } : {}),
                          }) })
                        })
                      } catch (e) {
                        setSaveError(t('workerScanner.saveErrorMessage'))
                        clearOptimistic(itemId, ['loaded', 'pronto'])
                        return
                      }
                      if (!itm) { clearOptimistic(itemId, ['loaded', 'pronto']); return }
                      // itm.itemRef risolve al vero oggetto di magazzino per le
                      // righe duplicate (stesso oggetto aggiunto due volte
                      // all'evento) — usare "itemId" (id della riga) da solo
                      // qui puntava a un documento inesistente e la giacenza
                      // non si aggiornava per niente, in silenzio.
                      await syncKitAwareInventory({
                        catalogItemId: itm.itemRef || itemId, isBundle: itm.isBundle, category: itm.category,
                        qty: itm.qty, sign: newLoaded ? -1 : 1,
                      })
                      logItemActivity({
                        teamId, eventId: id, eventName: event?.name, itemId, itemName: item.name,
                        catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
                        listId: rowListId(item), action: newLoaded ? 'loaded' : 'unloaded', profile: actor.profile, userId: actor.userId,
                      })
                    },
                    // forceOut: dalla pressione lunga sul bottone Scarico —
                    // segna comunque rientrato (per poter chiudere la lista)
                    // ma senza ripristinare la giacenza, per un oggetto che in
                    // realtà è rimasto fuori (perso, dimenticato sul posto,
                    // lasciato in un'installazione...). Stessa logica dei
                    // consumabili "consumati", ma disponibile per QUALSIASI
                    // categoria e senza dover rispondere al popup.
                    _onToggleReturned: async (itemId, forceOut = false) => {
                      if (!requireOperator()) return
                      // Rientrato rotto: i pezzi sono già usciti dai disponibili, annullare il rientro sfalserebbe la giacenza
                      if (item.returnedBroken) return
                      const newReturnedGuess = !item.returned
                      // Per i consumabili il rientro non è mai scontato al
                      // 100%: chiediamo se è tornato intero PRIMA di segnare,
                      // così la giacenza in magazzino non si gonfia da sola
                      // per pezzi in realtà consumati durante l'evento.
                      // Cliccare fuori dal popup annulla la spunta (torna
                      // "non rientrato") invece di essere trattato come
                      // "consumato" — altrimenti un tocco per sbaglio
                      // spediva l'oggetto dritto tra i "dimenticati".
                      let intact = true
                      if (forceOut) {
                        intact = false
                      } else if (newReturnedGuess && item.category === 'Consumabili') {
                        intact = await askConsumableIntact(item.name)
                        if (intact === null) return // annullato: nessuna modifica
                      }
                      setOptimistic(itemId, {
                        returned: newReturnedGuess,
                        pronto: newReturnedGuess ? true : item.pronto,
                        loaded: newReturnedGuess ? true : item.loaded,
                      })
                      let itm, newReturned, wasConsumed
                      try {
                        await runTransaction(db, async (tx) => {
                          const snap = await tx.get(eventRef)
                          if (!snap.exists()) return
                          const evItems = snap.data().items || []
                          const current = evItems.find(i => i.id === itemId)
                          if (!current?.loaded) return
                          newReturned = !current.returned
                          itm = current
                          wasConsumed = current.returnedConsumed || false
                          tx.update(eventRef, { items: evItems.map(i => i.id !== itemId ? i : {
                            ...i, returned: newReturned,
                            // Rientrato implica pronto E carico: serve anche a
                            // costruire correttamente la storia dei bauli in Inventory.
                            ...(newReturned ? { pronto: true, loaded: true } : {}),
                            ...(!newReturned ? { scannedInstances: { ...(i.scannedInstances || {}), return: [] }, scannedCount: { ...(i.scannedCount || {}), return: 0 } } : {}),
                            // Ricordato sulla riga stessa: serve a sapere, se
                            // il rientro viene poi annullato, se la giacenza
                            // era stata davvero ripristinata (per togliergliela
                            // di nuovo) o no (per non toglierla a vuoto).
                            returnedConsumed: newReturned ? !intact : false,
                          }) })
                        })
                      } catch (e) {
                        setSaveError(t('workerScanner.saveErrorMessage'))
                        clearOptimistic(itemId, ['returned', 'pronto', 'loaded'])
                        return
                      }
                      if (!itm) { clearOptimistic(itemId, ['returned', 'pronto', 'loaded']); return }
                      const shouldSyncInventory = newReturned ? intact : !wasConsumed
                      if (shouldSyncInventory) {
                        await syncKitAwareInventory({
                          catalogItemId: itm.itemRef || itemId, isBundle: itm.isBundle, category: itm.category,
                          qty: itm.qty, sign: newReturned ? 1 : -1,
                        })
                      } else if (itm.category === 'Consumabili') {
                        // Consumato per sempre (sia dal popup "Vuoto" sia da un
                        // forceOut su un consumabile): va tolto dal totale di
                        // magazzino, altrimenti resta "fuori" in eterno invece
                        // di essere semplicemente finito. Annullare il rientro
                        // di un consumabile segnato così lo ripristina (sign:1).
                        if (newReturned) await writeOffConsumable({ catalogItemId: itm.itemRef || itemId, qty: itm.qty })
                        else if (wasConsumed) await writeOffConsumable({ catalogItemId: itm.itemRef || itemId, qty: itm.qty, sign: 1 })
                      }
                      logItemActivity({
                        teamId, eventId: id, eventName: event?.name, itemId, itemName: item.name,
                        catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
                        listId: rowListId(item), action: newReturned ? 'returned' : 'unreturned', profile: actor.profile, userId: actor.userId,
                      })
                    },
                    // Rientro PARZIALE: solo per oggetti non-kit con qty > 1
                    // (i kit multi-baule hanno già il proprio tracciamento
                    // per singolo esemplare, vedi scannedInstances più sotto —
                    // qui serve per una riga "semplice" tipo "4 piastre" dove
                    // solo una parte torna prima delle altre. Divide la riga
                    // in due: quella originale resta "fuori" con la quantità
                    // residua, una nuova riga nasce già "rientrata" con la
                    // quantità restituita — stesso schema delle righe
                    // duplicate già usato per gli oggetti "mancante" in
                    // EventDetail.jsx (stesso itemRef, id proprio).
                    _onTogglePronto: async (itemId) => {
                      if (!requireOperator()) return
                      const newPronto = !item.pronto
                      // Stesso controllo di _onToggleLoaded: segnare "pronto" senza
                      // verificare la disponibilità porterebbe a un risultato incoerente
                      // (pronto ma poi mancante al carico, perché nel frattempo è stato
                      // caricato su un'altra lista o segnato rotto).
                      if (newPronto) {
                        const catalogItemId = item.itemRef || itemId
                        let catalogData = null
                        try {
                          const catalogSnap = await getDoc(doc(db, 'items', catalogItemId))
                          if (catalogSnap.exists()) catalogData = catalogSnap.data()
                        } catch (e) {}
                        if (catalogData && (catalogData.availableQty ?? catalogData.totalQty ?? 0) <= 0) {
                          const reason = (catalogData.brokenQty || 0) >= (catalogData.totalQty || 0) ? 'broken' : 'loaded'
                          const choice = await askLoadConflict(item.name, reason)
                          if (choice === 'cancel') return
                          if (choice === 'missing') {
                            setOptimistic(itemId, { mancante: true })
                            try {
                              await runTransaction(db, async (tx) => {
                                const snap = await tx.get(eventRef)
                                if (!snap.exists()) return
                                const evItems = snap.data().items || []
                                tx.update(eventRef, { items: evItems.map(i => i.id !== itemId ? i : { ...i, mancante: true }) })
                              })
                            } catch (e) {
                              setSaveError(t('workerScanner.saveErrorMessage'))
                              clearOptimistic(itemId, ['mancante'])
                            }
                            return
                          }
                          // choice === 'anyway' → prosegue sotto come sempre
                        }
                      }
                      setOptimistic(itemId, { pronto: newPronto })
                      try {
                        await runTransaction(db, async (tx) => {
                          const snap = await tx.get(eventRef)
                          if (!snap.exists()) return
                          const evItems = snap.data().items || []
                          tx.update(eventRef, { items: evItems.map(i => i.id !== itemId ? i : {
                            ...i, pronto: !i.pronto,
                            ...(i.pronto ? { scannedInstances: { ...(i.scannedInstances || {}), pronto: [] }, scannedCount: { ...(i.scannedCount || {}), pronto: 0 } } : {}),
                          }) })
                        })
                      } catch (e) {
                        setSaveError(t('workerScanner.saveErrorMessage'))
                        clearOptimistic(itemId, ['pronto'])
                        return
                      }
                      logItemActivity({
                        teamId, eventId: id, eventName: event?.name, itemId, itemName: item.name,
                        catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
                        listId: rowListId(item), action: newPronto ? 'pronto' : 'unpronto', profile: actor.profile, userId: actor.userId,
                      })
                    },
                    _onToggleMancante: async (itemId) => {
                      if (!requireOperator()) return
                      const newMancante = !item.mancante
                      setOptimistic(itemId, { mancante: newMancante })
                      try {
                        await runTransaction(db, async (tx) => {
                          const snap = await tx.get(eventRef)
                          if (!snap.exists()) return
                          const evItems = snap.data().items || []
                          tx.update(eventRef, { items: evItems.map(i => i.id !== itemId ? i : { ...i, mancante: !i.mancante }) })
                        })
                      } catch (e) {
                        setSaveError(t('workerScanner.saveErrorMessage'))
                        clearOptimistic(itemId, ['mancante'])
                        return
                      }
                      logItemActivity({
                        teamId, eventId: id, eventName: event?.name, itemId, itemName: item.name,
                        catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
                        listId: rowListId(item), action: newMancante ? 'missing' : 'unmissing', profile: actor.profile, userId: actor.userId,
                      })
                    },
                    // Riga unita (stesso oggetto in più liste): quanto sopra vale per tutte le righe vere
                    ...(item._members ? groupRowProps(item) : {}),
                  })
                  const lineCount = list => mergedView ? mergeEqualRows(list).length : list.length

                  // Raggruppa una lista di oggetti per categoria (Kit/Audio/Video/...),
                  // da fare prima, caricati/rientrati/mancanti in fondo — riusata sia
                  // per la vista piatta che per ogni sezione furgone.
                  const renderCategoryGroups = (list, vehicleColor) => {
                    const grouped = {}
                    ;(mergedView ? mergeEqualRows(list) : list).forEach(item => {
                      // Categorie "orfane" (rinominate nel magazzino dopo l'aggiunta
                      // all'evento) finiscono in Altro invece di sparire dalla lista.
                      const rawCat = item.isExtra ? 'Extra' : (item.category || 'Altro')
                      const cat = WS_ORDER.includes(rawCat) ? rawCat : 'Altro'
                      if (!grouped[cat]) grouped[cat] = []
                      grouped[cat].push(item)
                    })
                    Object.keys(grouped).forEach(cat => {
                      grouped[cat].sort((a, b) => {
                        const aDone = (a[doneField] || a.mancante) ? 1 : 0
                        const bDone = (b[doneField] || b.mancante) ? 1 : 0
                        return aDone - bDone
                      })
                    })
                    // Come gli oggetti, anche le categorie già finite (tutto fatto o mancante) vanno in fondo, così
                    // quello che resta da preparare è tutto in alto. A parità, l'ordine normale delle categorie.
                    const catDone = cat => grouped[cat].every(i => i[doneField] || i.mancante) ? 1 : 0
                    const catKeys = WS_ORDER.filter(c => grouped[c]).sort((a, b) => catDone(a) - catDone(b))
                    const multiCat = catKeys.length > 1
                    return catKeys.map(cat => (
                      <div key={cat}>
                        {multiCat && (
                          <div style={{ display:'flex', alignItems:'center', gap:6, padding:'8px 14px 3px', background:'var(--bg2)' }}>
                            {/* In selezione: casella per scegliere (o togliere) tutti gli oggetti di questa
                                categoria in un tocco; "–" se solo alcuni. */}
                            {selectMode && (() => {
                              const ids = grouped[cat].flatMap(memberIds)
                              const n = ids.filter(id => selectedIds.has(id)).length
                              const all = n === ids.length
                              return (
                                <button type="button" className="rc-select-checkbox btn-no-anim" role="checkbox"
                                  aria-checked={all ? true : n > 0 ? 'mixed' : false}
                                  aria-label={t('workerScanner.selectAllCategoryAria', { name: cat })}
                                  onClick={() => setSelectedIds(prev => {
                                    const next = new Set(prev)
                                    if (all) ids.forEach(id => next.delete(id)); else ids.forEach(id => next.add(id))
                                    return next
                                  })}
                                  style={{ width:20, height:20, borderRadius:6, flexShrink:0, padding:0, marginRight:2,
                                    border:`2px solid ${n > 0 ? 'var(--accent)' : 'var(--border)'}`,
                                    background: n > 0 ? 'var(--accent)' : 'transparent',
                                    display:'flex', alignItems:'center', justifyContent:'center', color:'white', fontSize:13, fontWeight:900, lineHeight:1 }}>
                                  {all ? '✓' : n > 0 ? '–' : ''}
                                </button>
                              )
                            })()}
                            <span style={{ fontSize:11 }}>{iconOf(cat)}</span>
                            <span style={{ fontSize:10, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.8px' }}>{cat}</span>
                            <div style={{ flex:1, height:1, background:'var(--border)' }} />
                            <span style={{ fontSize:10, color:'var(--text3)' }}>{grouped[cat].length}</span>
                          </div>
                        )}
                        {grouped[cat].map(item => (
                          <div key={item.id} ref={!item[doneField] && memberIds(item).includes(firstUnloadedId) ? firstUnloadedRef : null}>
                            <ChecklistRow item={buildItemProps(item, vehicleColor)} mode={mode} />
                          </div>
                        ))}
                      </div>
                    ))
                  }

                  // Se nessun oggetto ha un furgone assegnato, vista piatta identica
                  // a prima. Altrimenti la lista si raggruppa per furgone — un
                  // magazziniere carica un furgone alla volta, non oggetto per
                  // oggetto — con gli oggetti non assegnati in una sezione a parte.
                  // Filtro di ricerca: non tocca i conteggi in alto (quelli
                  // restano sull'intera lista), solo cosa viene disegnato qui sotto.
                  // Nella scheda Rientro gli oggetti mancanti non si vedono: non sono mai
                  // partiti, quindi non c'è nulla da far rientrare (restano nelle altre schede).
                  const listItems = mode === 'return' ? items.filter(i => !i.mancante) : items
                  if (listItems.length === 0) {
                    return <p style={{ padding:'20px', color:'var(--text2)', textAlign:'center', fontSize:14 }}>{t('workerScanner.noItemsToReturn')}</p>
                  }
                  const rowMatches = item => matchesSearch(itemListSearch, item.name)
                  if (!listItems.some(rowMatches)) {
                    return <p style={{ padding:'20px', color:'var(--text2)', textAlign:'center', fontSize:14 }}>{t('workerScanner.noItemsMatchSearch', { query: itemListSearch })}</p>
                  }

                  const usesVehicles = listItems.some(i => i.vehicleId)
                  if (!usesVehicles) return renderCategoryGroups(listItems.filter(rowMatches), null)

                  const vehicleSections = vehicles
                    .map(v => ({ vehicle: v, items: listItems.filter(i => i.vehicleId === v.id) }))
                    .filter(s => s.items.length > 0)
                  const assignedIds = new Set(vehicleSections.flatMap(s => s.items.map(i => i.id)))
                  const unassignedItems = listItems.filter(i => !assignedIds.has(i.id))

                  return (
                    <>
                      {vehicleSections.map(({ vehicle, items: vItems }) => {
                        const visible = vItems.filter(rowMatches)
                        if (visible.length === 0) return null
                        return (
                        <div key={vehicle.id}>
                          <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 14px', background:`${vehicle.color || 'var(--blue)'}18` }}>
                            <span style={{ fontSize:12.5, fontWeight:800, color: vehicle.color || 'var(--blue)', textTransform:'uppercase', letterSpacing:'0.4px' }}>{vehicle.name}</span>
                            <div style={{ flex:1, height:1, background:`${vehicle.color || 'var(--blue)'}30` }} />
                            <span style={{ fontSize:11, fontWeight:700, color: vehicle.color || 'var(--blue)' }}>{lineCount(visible)}</span>
                          </div>
                          {renderCategoryGroups(visible, vehicle.color)}
                        </div>
                        )
                      })}
                      {unassignedItems.filter(rowMatches).length > 0 && (
                        <div>
                          <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 14px', background:'var(--bg2)' }}>
                            <span style={{ fontSize:12.5, fontWeight:800, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.4px' }}>{t('workerScanner.unassignedVehicle')}</span>
                            <div style={{ flex:1, height:1, background:'var(--border)' }} />
                            <span style={{ fontSize:11, fontWeight:700, color:'var(--text2)' }}>{lineCount(unassignedItems.filter(rowMatches))}</span>
                          </div>
                          {renderCategoryGroups(unassignedItems.filter(rowMatches), null)}
                        </div>
                      )}
                    </>
                  )
                })()
            }
          </div>
          {/* Bottone Extra sempre in fondo alla lista */}
          <button onClick={() => setShowExtraWorker(true)}
            style={{ width:'100%', marginTop:10, background:'rgba(245,166,35,0.10)', border:'1px solid rgba(245,166,35,0.35)', color:'var(--accent2)', borderRadius:10, padding:'12px', fontWeight:700, fontSize:14 }}>
            {t('workerScanner.addExtraItem')}
          </button>
          {selectMode && isMobile && <div aria-hidden="true" style={{ height:130 }} />}
        </div>
      </div>

      {/* Selezione multipla — stessa barra flottante di EventDetail (admin):
          contatore a sinistra, "Annulla" e "⋯" a destra; "⋯" apre verso l'alto
          l'elenco delle azioni, con un velo scuro dietro (tocca per chiudere). */}
      {selectMode && isMobile && createPortal((() => {
        const pillShadow = '0 4px 14px rgba(0,0,0,0.10)'
        const chipStyle = { flexShrink:0, whiteSpace:'nowrap', padding:'8px 14px', borderRadius:20, fontSize:13, fontWeight:700, background:'var(--card2)', color:'var(--text2)', border:'1px solid var(--border)', boxShadow:pillShadow }
        const menuRowStyle = (enabled) => ({ display:'flex', alignItems:'center', whiteSpace:'nowrap', minHeight:48, padding:'13px 20px', borderRadius:24, background:'var(--card2)', border:'1px solid var(--border)', color: enabled ? 'var(--text)' : 'var(--text3)', fontSize:15, fontWeight:700, boxShadow:pillShadow, opacity: enabled ? 1 : 0.5 })
        const pick = (fn) => { setSelectMenuOpen(false); fn() }
        return (
          <>
            {selectMenuOpen && (
              <div onClick={() => setSelectMenuOpen(false)} style={{ position:'fixed', inset:0, zIndex:100, background:'rgba(17,17,32,0.28)' }} />
            )}
            <div role="toolbar" className="rc-bulk-bar" aria-label={t('workerScanner.selectToolbarAria')}
              style={{ position:'fixed', left:16, right:16, bottom:'calc(env(safe-area-inset-bottom) + 20px)', zIndex:101, display:'flex', flexDirection:'column', gap:8 }}>
              {selectMenuOpen && (
                <div className="menu-pop" style={{ display:'flex', justifyContent:'flex-end', transformOrigin:'bottom right' }}>
                  <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:6 }}>
                    <button type="button" disabled={selectedRows.length === 0 || powerLoading} onClick={() => pick(openPowerPatch)} style={menuRowStyle(selectedRows.length > 0)}>
                      {t('powerPatch.chip')}
                    </button>
                    <button type="button" disabled={missingRows.length === 0 || bulkSaving} onClick={() => pick(applyBulkMissing)} style={menuRowStyle(missingRows.length > 0)}>
                      {allSelectedMissing ? t('workerScanner.bulkNotMissing') : t('workerScanner.bulkMissing')}
                    </button>
                    <button type="button" disabled={partialLoadRows.length === 0 || bulkSaving} onClick={() => pick(() => openBulkDialog('load'))} style={menuRowStyle(partialLoadRows.length > 0)}>
                      {t('workerScanner.bulkLoadPartial')}
                    </button>
                    <button type="button" disabled={partialRows.length === 0 || bulkSaving} onClick={() => pick(() => openBulkDialog('partial'))} style={menuRowStyle(partialRows.length > 0)}>
                      {t('workerScanner.bulkPartial')}
                    </button>
                    <button type="button" disabled={brokenRows.length === 0 || bulkSaving} onClick={() => pick(() => openBulkDialog('broken'))} style={menuRowStyle(brokenRows.length > 0)}>
                      {t('workerScanner.bulkBroken')}
                    </button>
                  </div>
                </div>
              )}
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
                <span style={{ fontSize:12, fontWeight:700, color:'var(--text2)', background:'var(--card)', border:'1px solid var(--border)', borderRadius:20, padding:'7px 12px', boxShadow:pillShadow, whiteSpace:'nowrap' }}>{t('workerScanner.selectedCount', { count: selectedLineCount })}</span>
                <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                  <button type="button" onClick={exitSelectMode} style={chipStyle}>{t('common.cancel')}</button>
                  <button type="button" onClick={() => setSelectMenuOpen(o => !o)} aria-expanded={selectMenuOpen} aria-label={t('workerScanner.selectMoreAria')}
                    style={{ ...chipStyle, background: selectMenuOpen ? 'var(--accent)' : 'var(--card2)', color: selectMenuOpen ? '#fff' : 'var(--text2)', border: `1px solid ${selectMenuOpen ? 'var(--accent)' : 'var(--border)'}`, padding:'8px 16px', fontSize:18, lineHeight:1 }}>⋯</button>
                </div>
              </div>
            </div>
          </>
        )
      })(), document.body)}

      <EventPowerPatch open={!!powerCatalog && selectedRows.length > 0} onClose={() => setPowerCatalog(null)}
        scopeLabel={t('powerPatch.scopeSelected', { count: selectedRows.length })}
        eventItems={selectedRows} catalog={powerCatalog || []} eventName={event?.name} />

      {/* Rientro parziale / rientrato rotto per più righe */}
      {bulkDialog && (() => {
        const rows = dialogRows(bulkDialog)
        const titleKey = { partial: 'bulkPartialTitle', load: 'bulkLoadTitle', broken: 'bulkBrokenTitle' }[bulkDialog]
        const hintKey = { partial: 'bulkPartialHint', load: 'bulkLoadHint', broken: 'bulkBrokenHint' }[bulkDialog]
        const maxFor = r => bulkDialog === 'broken' ? (r.qty || 1) : (r.qty || 1) - 1
        const skipped = selectedRows.length - rows.length
        const setQty = (r, v) => setBulkDraft(d => ({ ...d, qtys: { ...d.qtys, [r.id]: Math.min(maxFor(r), Math.max(1, v)) } }))
        const stepBtn = { width:40, height:40, borderRadius:10, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:19, fontWeight:700, flexShrink:0 }
        return (
          <div onClick={() => !bulkSaving && setBulkDialog(null)}
            style={{ position:'fixed', inset:0, zIndex:1000, background:'rgba(0,0,0,0.45)', display:'flex', alignItems:'center', justifyContent:'center', padding:20 }}>
            <div onClick={e => e.stopPropagation()} role="dialog" aria-label={t(`workerScanner.${titleKey}`)}
              style={{ width:'100%', maxWidth:360, maxHeight:'86dvh', overflowY:'auto', background:'var(--card)', borderRadius:18, padding:20 }}>
              <h3 style={{ fontSize:16, fontWeight:800, color:'var(--text)', margin:'0 0 4px' }}>{t(`workerScanner.${titleKey}`)}</h3>
              <p style={{ fontSize:13, color:'var(--text2)', margin:'0 0 14px', lineHeight:1.45 }}>{t(`workerScanner.${hintKey}`)}</p>
              <div style={{ display:'flex', flexDirection:'column', gap:10, marginBottom:14 }}>
                {rows.map(r => (
                  <div key={r.id} style={{ display:'flex', alignItems:'center', gap:10 }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <p style={{ margin:0, fontWeight:700, fontSize:14, color:'var(--text)', overflowWrap:'anywhere' }}>{r.name}</p>
                      <p style={{ margin:0, fontSize:12, color:'var(--text2)' }}>{t('workerScanner.bulkOutOf', { count: r.qty || 1 })}</p>
                    </div>
                    <button type="button" className="btn-no-anim" style={stepBtn} aria-label={t('eventDetail.decreaseQtyAria')} disabled={bulkSaving} onClick={() => setQty(r, (bulkDraft.qtys[r.id] || 1) - 1)}>−</button>
                    <input type="number" inputMode="numeric" min={1} max={maxFor(r)} value={bulkDraft.qtys[r.id] || 1} disabled={bulkSaving}
                      onChange={e => setQty(r, parseInt(e.target.value, 10) || 1)} onFocus={e => e.target.select()} aria-label={r.name}
                      style={{ width:56, flexShrink:0, textAlign:'center', fontWeight:900, fontSize:18, padding:'6px 2px', color:'var(--text)' }} />
                    <button type="button" className="btn-no-anim" style={stepBtn} aria-label={t('eventDetail.increaseQtyAria')} disabled={bulkSaving} onClick={() => setQty(r, (bulkDraft.qtys[r.id] || 1) + 1)}>+</button>
                  </div>
                ))}
              </div>
              {skipped > 0 && <p style={{ fontSize:12, color:'var(--text3)', margin:'0 0 12px' }}>{t('workerScanner.bulkSkipped', { count: skipped })}</p>}
              {bulkDialog === 'broken' && (
                <div style={{ marginBottom:14 }}>
                  <label htmlFor="ws-bulk-note" style={{ display:'block', fontSize:12.5, fontWeight:800, color:'var(--text2)', marginBottom:6 }}>
                    {t('inventory.issueNoteLabel')} <span style={{ color:'var(--text3)', fontWeight:500 }}>{t('common.optional')}</span>
                  </label>
                  <textarea id="ws-bulk-note" rows={2} value={bulkDraft.note} onChange={e => setBulkDraft(d => ({ ...d, note: e.target.value }))} placeholder={t('inventory.issueNotePlaceholder')} />
                </div>
              )}
              <div style={{ display:'flex', gap:10 }}>
                <button type="button" className="btn-no-anim" disabled={bulkSaving} onClick={() => setBulkDialog(null)}
                  style={{ flex:1, padding:12, borderRadius:12, background:'var(--card2)', color:'var(--text2)', fontWeight:700, fontSize:13.5 }}>{t('common.cancel')}</button>
                <button type="button" disabled={bulkSaving || rows.length === 0} onClick={applyBulkDialog} className="btn btn-primary"
                  style={{ flex:1, padding:12, borderRadius:12, fontWeight:700, fontSize:13.5 }}>
                  {bulkSaving ? t('common.saving') : t('workerScanner.bulkConfirm')}
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Popup tutto pronto — passa in automatico al carico */}
      {showAllPreparedPopup && (
        <div className={`modal-overlay${allPreparedDrag.closing ? ' closing' : ''}`} onClick={allPreparedDrag.onOverlayClick}>
          <div className={`modal${allPreparedDrag.jiggling ? ' modal-jiggle' : ''}${allPreparedDrag.closing ? ' closing' : ''}`} style={{ position:'relative', textAlign:'center', padding:'36px 24px 32px' }} {...allPreparedDrag.props}>
            <button className="close-btn" onClick={allPreparedDrag.close}>✕</button>
            <div style={{ fontSize:64, marginBottom:12 }}>✅</div>
            <h2 style={{ fontSize:22, marginBottom:8 }}>{t('workerScanner.allPreparedPopupTitle')}</h2>
            <p style={{ color:'var(--text2)', fontSize:15, lineHeight:1.6, marginBottom:24, whiteSpace:'pre-line' }}>
              {t('workerScanner.allPreparedPopupDesc')}
            </p>
            <button onClick={() => setShowAllPreparedPopup(false)}
              className="btn btn-primary btn-full" style={{ fontSize:16, padding:'14px' }}>
              {t('workerScanner.continueToLoad')}
            </button>
          </div>
        </div>
      )}

      {/* Popup tutto caricato */}
      {showAllLoadedPopup && (
        <div className={`modal-overlay${allLoadedDrag.closing ? ' closing' : ''}`} onClick={allLoadedDrag.onOverlayClick}>
          <div className={`modal${allLoadedDrag.jiggling ? ' modal-jiggle' : ''}${allLoadedDrag.closing ? ' closing' : ''}`} style={{ position:'relative', textAlign:'center', padding:'36px 24px 32px' }} {...allLoadedDrag.props}>
            <button className="close-btn" onClick={allLoadedDrag.close}>✕</button>
            <div style={{ fontSize:64, marginBottom:12 }}>🎉</div>
            <h2 style={{ fontSize:22, marginBottom:8 }}>{t('workerScanner.allLoadedPopupTitle')}</h2>
            <p style={{ color:'var(--text2)', fontSize:15, lineHeight:1.6, marginBottom:24, whiteSpace:'pre-line' }}>
              {t('workerScanner.allLoadedPopupDesc')}
            </p>
            <button onClick={() => { setShowAllLoadedPopup(false); navigate('/') }}
              className="btn btn-primary btn-full" style={{ fontSize:16, padding:'14px' }}>
              {t('workerScanner.goHome')}
            </button>
            <button onClick={() => setShowAllLoadedPopup(false)}
              style={{ marginTop:12, width:'100%', padding:'10px', background:'transparent', color:'var(--text2)', fontSize:14 }}>
              {t('workerScanner.stayHereLoaded')}
            </button>
          </div>
        </div>
      )}

      {/* Popup tutto scaricato */}
      {showAllReturnedPopup && (
        <div className={`modal-overlay${allReturnedDrag.closing ? ' closing' : ''}`} onClick={allReturnedDrag.onOverlayClick}>
          <div className={`modal${allReturnedDrag.jiggling ? ' modal-jiggle' : ''}${allReturnedDrag.closing ? ' closing' : ''}`} style={{ position:'relative', textAlign:'center', padding:'36px 24px 32px' }} {...allReturnedDrag.props}>
            <button className="close-btn" onClick={allReturnedDrag.close}>✕</button>
            <div style={{ fontSize:64, marginBottom:12 }}>📦</div>
            <h2 style={{ fontSize:22, marginBottom:8 }}>{t('workerScanner.allReturnedPopupTitle')}</h2>
            <p style={{ color:'var(--text2)', fontSize:15, lineHeight:1.6, marginBottom:24, whiteSpace:'pre-line' }}>
              {t('workerScanner.allReturnedPopupDesc')}
            </p>
            <button onClick={() => {
                setShowAllReturnedPopup(false)
                navigate('/')
              }}
              className="btn btn-green btn-full" style={{ fontSize:16, padding:'14px' }}>
              {t('workerScanner.doneGoHome')}
            </button>
            <button onClick={() => setShowAllReturnedPopup(false)}
              style={{ marginTop:12, width:'100%', padding:'10px', background:'transparent', color:'var(--text2)', fontSize:14 }}>
              {t('workerScanner.stayHereReturned')}
            </button>
          </div>
        </div>
      )}

      <CloseInstallationModal
        open={showCloseInstallModal}
        onClose={() => { setShowCloseInstallModal(false); navigate('/') }}
        message={t('eventDetail.confirmCloseInstallationMessage')}
        onConfirm={async () => { await closeInstallationEvent(id, event?.items || []); return true }}
      />

      {/* Modal extra worker */}
      {showExtraWorker && (
        <div className={`modal-overlay${extraDrag.closing ? ' closing' : ''}`} onClick={extraDrag.onOverlayClick}>
          <div className={`modal${extraDrag.jiggling ? ' modal-jiggle' : ''}${extraDrag.closing ? ' closing' : ''}`} style={{ position:'relative' }} {...extraDrag.props}>
            <button className="close-btn" onClick={extraDrag.close}>✕</button>
            <h2>{t('eventDetail.extraItemTitle')}</h2>
            <p style={{ color:'var(--text2)', fontSize:13, marginBottom:16, lineHeight:1.5 }}>{t('workerScanner.extraItemDesc')}</p>
            <div className="form-group">
              <label htmlFor="ws-extra-name">{t('eventDetail.nameLabel')}</label>
              <input id="ws-extra-name" value={extraWorkerForm.name} onChange={e => setExtraWorkerForm(f => ({...f, name:e.target.value}))} placeholder={t('workerScanner.extraNamePlaceholder')} autoFocus />
            </div>
            <div className="form-group">
              <label htmlFor="ws-extra-qty">{t('eventDetail.quantityLabel')}</label>
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <button aria-label={t('workerScanner.decreaseQty')} onClick={() => setExtraWorkerForm(f => ({...f, qty:Math.max(1,f.qty-1)}))}
                  style={{ width:36, height:36, borderRadius:8, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:18, display:'flex', alignItems:'center', justifyContent:'center' }}>-</button>
                <input id="ws-extra-qty" type="number" min="1" value={extraWorkerForm.qty}
                  onChange={e => setExtraWorkerForm(f => ({...f, qty:Math.max(1,parseInt(e.target.value)||1)}))}
                  style={{ textAlign:'center', fontWeight:800, fontSize:16, width:60, padding:'6px 4px' }} />
                <button aria-label={t('workerScanner.increaseQty')} onClick={() => setExtraWorkerForm(f => ({...f, qty:f.qty+1}))}
                  style={{ width:36, height:36, borderRadius:8, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:18, display:'flex', alignItems:'center', justifyContent:'center' }}>+</button>
              </div>
            </div>
            <button
              onClick={addExtraWorkerItem}
              className="btn btn-primary btn-full" style={{ marginTop:8, opacity: confirmingExtra ? 0.6 : 1 }}
              disabled={!extraWorkerForm.name.trim() || confirmingExtra}>
              {confirmingExtra ? t('common.saving') : t('eventDetail.confirmAddToList')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// Schede di magazzino che servono al calcolo di potenza e patch: gli oggetti delle righe e, per i kit, i loro componenti
async function loadPowerCatalog(rows) {
  const read = async ids => (await Promise.all(ids.map(itemId => getDoc(doc(db, 'items', itemId)))))
    .filter(snap => snap.exists()).map(snap => ({ id: snap.id, ...snap.data() }))
  const own = await read([...new Set(rows.filter(r => !r.isExtra).map(r => r.itemRef || r.id))])
  const parts = [...own.flatMap(i => i.components || []), ...rows.flatMap(r => r.components || [])].map(c => c.itemId)
  const missing = [...new Set(parts)].filter(itemId => itemId && !own.some(i => i.id === itemId))
  return [...own, ...(await read(missing))]
}

// Riga checklist con bottoni touch-friendly e note accessibili
// Spinner discreto nell'angolo di un bottone pronto/carico/rientro: in volo
// verso Firestore ma non ancora confermato dal listener (vedi _pendingFields).
function BtnSpinner() {
  return <span aria-hidden="true" className="rc-btn-spinner" style={{ position:'absolute', top:4, right:4 }} />
}

function ChecklistRow({ item, mode }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { iconOf } = useCategories()
  const [showInfo, setShowInfo]   = useState(false)
  // Pressione prolungata sulla riga: entra in selezione multipla con questa riga
  // già scelta (stessa idea di EventDetail); in selezione il tap alterna la spunta.
  const longPress = useLongPress(
    () => { if (!item._selectMode) item._onLongPressSelect?.(item.id) },
    () => { if (item._selectMode) item._onSelectToggle?.(item.id) },
  )
  // Tenere premuto il bottone "Carico" segna l'oggetto mancante/rotto invece
  // di caricarlo — evita un quarto bottone dedicato solo a un caso raro. La
  // striscia arancione parte con un piccolo ritardo (non su un tap normale,
  // solo se la pressione dura davvero) e si riempie nel tempo restante, così
  // finisce di riempirsi esattamente quando scatta l'azione.
  const MISSING_HOLD_MS = 550
  const MISSING_FILL_DELAY_MS = 200
  const [pressingMissing, setPressingMissing] = useState(false)
  const missingFillTimer = useRef(null)
  const missingTriggerTimer = useRef(null)
  const missingPressFired = useRef(false)
  useEffect(() => () => {
    if (missingFillTimer.current) clearTimeout(missingFillTimer.current)
    if (missingTriggerTimer.current) clearTimeout(missingTriggerTimer.current)
  }, [])
  const startMissingPress = () => {
    missingPressFired.current = false
    missingFillTimer.current = setTimeout(() => setPressingMissing(true), MISSING_FILL_DELAY_MS)
    missingTriggerTimer.current = setTimeout(async () => {
      missingPressFired.current = true
      setPressingMissing(false)
      if (navigator.vibrate) navigator.vibrate([15, 40, 15, 40, 40])
      // Capita di tenere premuto per sbaglio: prima di segnare l'oggetto si chiede conferma
      const ok = await confirm({
        title: t('workerScanner.confirmMissingTitle'),
        message: t('workerScanner.confirmMissingMessage', { name: item.name }),
        confirmLabel: t('workerScanner.confirmMissingLabel'),
      })
      if (ok) item._onToggleMancante && item._onToggleMancante(item.id)
    }, MISSING_HOLD_MS)
  }
  // Tenere premuto il bottone "Scarico" segna l'oggetto come rientrato (per
  // poter chiudere la lista) ma SENZA ripristinare la giacenza — per un
  // oggetto rimasto davvero fuori (perso, dimenticato, lasciato su
  // un'installazione). Stesso schema del bottone Carico sopra.
  const FORCE_OUT_HOLD_MS = 550
  const FORCE_OUT_FILL_DELAY_MS = 200
  const [pressingForceOut, setPressingForceOut] = useState(false)
  const forceOutFillTimer = useRef(null)
  const forceOutTriggerTimer = useRef(null)
  const forceOutPressFired = useRef(false)
  useEffect(() => () => {
    if (forceOutFillTimer.current) clearTimeout(forceOutFillTimer.current)
    if (forceOutTriggerTimer.current) clearTimeout(forceOutTriggerTimer.current)
  }, [])
  const startForceOutPress = () => {
    if (!item.loaded || item.returned) return
    forceOutPressFired.current = false
    forceOutFillTimer.current = setTimeout(() => setPressingForceOut(true), FORCE_OUT_FILL_DELAY_MS)
    forceOutTriggerTimer.current = setTimeout(() => {
      forceOutPressFired.current = true
      setPressingForceOut(false)
      if (navigator.vibrate) navigator.vibrate([15, 40, 15, 40, 40])
      item._onToggleReturned && item._onToggleReturned(item.id, true)
    }, FORCE_OUT_HOLD_MS)
  }
  const cancelForceOutPress = () => {
    setPressingForceOut(false)
    if (forceOutFillTimer.current) { clearTimeout(forceOutFillTimer.current); forceOutFillTimer.current = null }
    if (forceOutTriggerTimer.current) { clearTimeout(forceOutTriggerTimer.current); forceOutTriggerTimer.current = null }
  }
  const cancelMissingPress = () => {
    setPressingMissing(false)
    if (missingFillTimer.current) { clearTimeout(missingFillTimer.current); missingFillTimer.current = null }
    if (missingTriggerTimer.current) { clearTimeout(missingTriggerTimer.current); missingTriggerTimer.current = null }
  }
  // Spinner discreto (connessione lenta: l'azione è partita ma non ancora
  // confermata) e lampeggio rosso (l'azione è tornata indietro: non è andata
  // a buon fine, e si è online quindi non è semplicemente il caso offline
  // già coperto dalla barra globale) — vedi _pendingFields/_failFields in
  // buildItemProps più sopra.
  const pendingPronto = !!item._pendingFields?.includes('pronto')
  const pendingLoaded = !!item._pendingFields?.includes('loaded')
  const pendingReturned = !!item._pendingFields?.includes('returned')
  const failPronto = !!item._failFields?.includes('pronto')
  const failLoaded = !!item._failFields?.includes('loaded')
  const failReturned = !!item._failFields?.includes('returned')
  const location = item._details?.location || null
  const warehouseNotes = item._details?.notes || null
  // Un consumabile può essere tracciato in metri/rotoli invece che a pezzi
  // (vedi Inventory.jsx → consumableUnit): il magazziniere deve vedere
  // l'unità reale, non "pz" fisso, altrimenti "20" letto come pezzi invece
  // che metri porta a caricare/segnare la quantità sbagliata.
  const qtyUnitLabel = item.category === 'Consumabili'
    ? t(`inventory.unitShort_${item._details?.consumableUnit || 'pezzi'}`)
    : t('workerScanner.piecesUnit')
  // Auto-repair: se l'evento è stato salvato prima che i componenti fossero
  // registrati sul kit, quelli live dal catalogo (risolti in blocco dal
  // genitore) hanno priorità così la lista è sempre aggiornata.
  const liveComponents = item._details?.components || item.components || null
  const isKit = item.isBundle || (liveComponents && liveComponents.length > 0)
  // Bauli assegnati a questa riga — letti in tempo reale dal kit, così se un
  // baule viene segnato incompleto in magazzino l'avviso arriva anche qui,
  // dove serve davvero (il magazziniere deve sapere QUALE baule caricare).
  const assignedInstances = (item._details?.instances || []).filter(inst => (item.instanceNumbers || []).includes(inst.number))
  const damagedInstances = assignedInstances.filter(inst => (inst.brokenComponents || []).length > 0)
  // Quante unità (bauli) sono già state scansionate in questa fase, per far
  // vedere il progresso direttamente sul bottone Pronto/Carico — senza
  // dipendere solo dal popup che scompare dopo pochi secondi.
  // Kit senza bauli numerati (es. 5 ledwall generici, nessuno rietichettato):
  // stesso progresso "X/Y" dei bauli numerati, ma contato da scannedCount
  // (semplice contatore) invece che da scannedInstances (numeri specifici) —
  // vedi isCountableKit in handleScan più sopra.
  const hasNumberedInstances = (item.instanceNumbers || []).length > 1
  const isGenericKitCount = !hasNumberedInstances && item.isBundle && (item.qty || 1) > 1
  // Bauli scansionati uno a uno con la loro etichetta su una riga senza numeri assegnati (vedi unitScanOnUnassigned).
  const unitScansOf = m => (item.scannedInstances?.[m] || []).length
  const isUnitScanned = !hasNumberedInstances && (item.qty || 1) > 1 && (unitScansOf('pronto') > 0 || unitScansOf('load') > 0)
  const instanceTotal = hasNumberedInstances ? item.instanceNumbers.length : (isGenericKitCount || isUnitScanned ? (item.qty || 1) : 0)
  const hasMultiInstance = hasNumberedInstances || isGenericKitCount || isUnitScanned
  const prontoScanned = hasNumberedInstances ? unitScansOf('pronto') : (unitScansOf('pronto') || (item.scannedCount?.pronto || 0))
  const loadScanned = hasNumberedInstances ? unitScansOf('load') : (unitScansOf('load') || (item.scannedCount?.load || 0))
  // La nota specifica dell'evento (aggiunta dall'admin sulla lista di carico) ha priorità su quella generale di magazzino
  const eventNote = item.eventNote || null
  const displayNote = eventNote || warehouseNotes
  // La nota è sempre visibile (non più dietro al tasto "i") finché la riga non
  // è fatta per la fase corrente — chi la deve leggere è pigro e tende a dare
  // per scontato cosa c'è scritto invece di controllare: nascosta dietro un
  // tap veniva saltata. Una volta segnata pronto/carico/rientro non serve più
  // e scompare da sola, lasciando il tasto "i" solo per il contenuto del kit.
  const noteVisible = displayNote && !item._phaseDone
  const hasInfo = isKit
  // Rientrato tramite pressione lunga (fuori dal magazzino) — non per i
  // consumabili: lì "consumato" è un esito normale, non un oggetto perso.
  const isForgottenReturn = item.returned && item.returnedConsumed && item.category !== 'Consumabili'

  return (
    <>
      <div style={{ display:'flex', alignItems:'center', gap:10, padding:'14px 16px', borderBottom: (showInfo || noteVisible) ? 'none' : '1px solid var(--border)', background: item._selected ? 'rgba(216,56,63,0.06)' : item.mancante ? 'rgba(234,88,12,0.04)' : item._vehicleColor ? `${item._vehicleColor}10` : 'transparent', borderLeft: item._selected ? '3px solid var(--accent)' : item.mancante ? '3px solid #ea580c' : item._vehicleColor ? `3px solid ${item._vehicleColor}` : '3px solid transparent' }}>
        <div {...longPress} role={item._selectMode ? 'checkbox' : undefined} aria-checked={item._selectMode ? !!item._selected : undefined}
          style={{ display:'flex', alignItems:'center', gap:10, flex:1, minWidth:0, opacity: item._phaseDone && !item._selectMode ? 0.45 : 1, transition:'opacity 0.3s', cursor: item._selectMode ? 'pointer' : 'default',
            // Senza questo la pressione lunga apre il menu Copia/Incolla nativo invece della selezione
            WebkitTouchCallout:'none', WebkitUserSelect:'none', userSelect:'none' }}>
        {item._selectMode && (
          <span aria-hidden="true" className="rc-select-checkbox" style={{ width:22, height:22, borderRadius:6, flexShrink:0, border:`2px solid ${item._selected ? 'var(--accent)' : 'var(--border)'}`, background: item._selected ? 'var(--accent)' : 'transparent', display:'flex', alignItems:'center', justifyContent:'center', color:'#fff', fontSize:14, fontWeight:900 }}>
            {item._selected ? '✓' : ''}
          </span>
        )}
        <span style={{ fontSize:20, flexShrink:0 }}>{iconOf(item.category)}</span>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
            <p style={{ fontWeight:700, fontSize:14, color: item.returned ? 'var(--text2)' : 'var(--text)', textDecoration: item.returned ? 'line-through' : 'none' }}>{item.name}</p>
            {item.isExtra && <span style={{ background:'rgba(245,166,35,0.15)', color:'var(--accent2)', border:'1px solid rgba(245,166,35,0.35)', borderRadius:6, padding:'1px 6px', fontSize:10, fontWeight:800, flexShrink:0 }}>EXTRA</span>}
            {item.mancante && <span style={{ background:'rgba(234,88,12,0.12)', color:'#ea580c', border:'1px solid rgba(234,88,12,0.3)', borderRadius:6, padding:'1px 6px', fontSize:10, fontWeight:800, flexShrink:0 }}>⚠️ MANCA</span>}
            {item.returnedBroken && <span style={{ background:'rgba(255,82,82,0.15)', color:'var(--red)', border:'1px solid rgba(255,82,82,0.3)', borderRadius:6, padding:'1px 6px', fontSize:10, fontWeight:800, flexShrink:0 }}>{t('workerScanner.returnedBrokenBadge')}</span>}
            {isForgottenReturn && (
              <span style={{ background:'rgba(255,82,82,0.15)', color:'var(--red)', border:'1px solid rgba(255,82,82,0.3)', borderRadius:6, padding:'1px 6px', fontSize:10, fontWeight:800, flexShrink:0 }}>{t('workerScanner.leftOutBadge')}</span>
            )}
            {item.pronto && !item.loaded && <span style={{ background:'rgba(5,150,105,0.12)', color:'#059669', border:'1px solid rgba(5,150,105,0.3)', borderRadius:6, padding:'1px 6px', fontSize:10, fontWeight:800, flexShrink:0 }}>✓ PRONTO</span>}
            {(item.instanceNumbers || []).length > 0 && (
              <span style={{
                background: damagedInstances.length ? 'rgba(248,113,113,0.15)' : 'rgba(148,163,184,0.15)',
                color: damagedInstances.length ? 'var(--red)' : 'var(--text2)',
                border: `1px solid ${damagedInstances.length ? 'rgba(248,113,113,0.35)' : 'var(--border)'}`,
                borderRadius:6, padding:'1px 6px', fontSize:10, fontWeight:800, flexShrink:0,
              }}>
                {damagedInstances.length > 0 ? '⚠️ ' : ''}{t('workerScanner.kitInstancesBadge', { numbers: item.instanceNumbers.join(', ') })}
              </span>
            )}
            {hasInfo && !item._selectMode && (
              <button onClick={() => setShowInfo(s => !s)}
                aria-label={t('workerScanner.itemInfoToggle')}
                aria-pressed={showInfo}
                style={{
                  background: showInfo ? 'var(--blue)' : 'rgba(79,195,247,0.15)',
                  border: '1px solid rgba(79,195,247,0.3)',
                  color: showInfo ? 'white' : 'var(--blue)',
                  borderRadius:'50%', width:30, height:30, fontSize:11, fontWeight:800, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0
                }}>
                {showInfo ? '✕' : 'i'}
              </button>
            )}
            {location && (
              <div style={{ display:'inline-flex', alignItems:'center', gap:4, background:'rgba(79,195,247,0.12)', border:'1px solid rgba(79,195,247,0.25)', borderRadius:8, padding:'3px 10px' }}>
                <span style={{ fontSize:13 }}>📍</span>
                <span style={{ color:'var(--blue)', fontSize:13, fontWeight:800 }}>{location}</span>
              </div>
            )}
          </div>
          <div style={{ display:'inline-flex', alignItems:'baseline', gap:4, marginTop:4 }}>
            <span style={{ fontWeight:900, fontSize:20, color:'var(--text)', lineHeight:1 }}>{item.qty || 1}</span>
            <span style={{ fontSize:12, color:'var(--text2)', fontWeight:500 }}>{qtyUnitLabel}</span>
          </div>
          {/* Riga unita: da quali liste vengono i pezzi */}
          {item._breakdown && <p style={{ color:'var(--text2)', fontSize:11.5, fontWeight:600, marginTop:2, lineHeight:1.4 }}>{item._breakdown}</p>}
          {damagedInstances.length > 0 && (
            <p style={{ color:'var(--red)', fontSize:11, marginTop:3, lineHeight:1.4 }}>
              {damagedInstances.map(inst => t('eventDetail.kitInstanceIssue', {
                number: inst.number,
                names: inst.brokenComponents.map(b => (liveComponents || []).find(c => c.itemId === b.itemId)?.name || '?').join(', '),
              })).join(' · ')}
            </p>
          )}
        </div>
        </div>
        {/* Bottoni touch-friendly - grandi abbastanza per il dito (nascosti in selezione multipla) */}
        {!item._selectMode && (
        <div style={{ display:'flex', flexDirection:'column', gap:6, alignItems:'flex-end', flexShrink:0 }}>
          {item.mancante ? (
            <button
              style={{ minWidth:110, minHeight:44, padding:'7px 10px', borderRadius:8, fontSize:12, fontWeight:700,
                display:'flex', alignItems:'center', justifyContent:'center',
                background:'rgba(234,88,12,0.12)', color:'#ea580c', border:'1.5px solid rgba(234,88,12,0.35)',
                WebkitTapHighlightColor:'transparent',
              }}
              onClick={() => item._onToggleMancante && item._onToggleMancante(item.id)}
            >
              {t('workerScanner.restoreItem')}
            </button>
          ) : !item.loaded ? (
            <div style={{ display:'flex', gap:5 }}>
              <button
                className={`rc-action-btn${failPronto ? ' rc-btn-fail' : ''}`}
                style={{ position:'relative', overflow:'hidden', minHeight:44, padding:'7px 10px', borderRadius:8, fontSize:12, fontWeight:700,
                  display:'flex', alignItems:'center', justifyContent:'center',
                  background: failPronto ? 'rgba(239,68,68,0.15)' : item.pronto ? 'rgba(5,150,105,0.15)' : 'var(--card2)',
                  color: failPronto ? 'var(--red)' : item.pronto ? '#059669' : 'var(--text3)',
                  border: failPronto ? '1.5px solid rgba(239,68,68,0.4)' : item.pronto ? '1.5px solid rgba(5,150,105,0.35)' : '1.5px solid transparent',
                  WebkitTapHighlightColor:'transparent',
                }}
                onClick={() => item._onTogglePronto && item._onTogglePronto(item.id)}
              >
                {!item.pronto && hasMultiInstance && prontoScanned > 0 && (
                  <span aria-hidden="true" style={{ position:'absolute', inset:0, background:'rgba(5,150,105,0.22)', transform:`scaleX(${prontoScanned / instanceTotal})`, transformOrigin:'left', transition:'transform 0.3s ease' }} />
                )}
                {pendingPronto && <BtnSpinner />}
                <span style={{ position:'relative' }}>
                  {item.pronto
                    ? t('eventDetail.readyDone')
                    : hasMultiInstance && prontoScanned > 0
                      ? t('workerScanner.prontoProgress', { done: prontoScanned, total: instanceTotal })
                      : t('eventDetail.ready')}
                </span>
              </button>
              <button
                className={`rc-action-btn${failLoaded ? ' rc-btn-fail' : ''}`}
                style={{ position:'relative', overflow:'hidden', minWidth:70, minHeight:44, padding:'7px 10px', borderRadius:8, fontSize:12, fontWeight:700,
                  display:'flex', alignItems:'center', justifyContent:'center',
                  background: failLoaded ? 'rgba(239,68,68,0.15)' : 'var(--card2)',
                  color: failLoaded ? 'var(--red)' : 'var(--text)',
                  border: failLoaded ? '1.5px solid rgba(239,68,68,0.4)' : '1.5px solid var(--border)',
                  WebkitTapHighlightColor:'transparent', WebkitTouchCallout:'none', WebkitUserSelect:'none', userSelect:'none', touchAction:'manipulation',
                }}
                aria-label={t('workerScanner.toLoadShort') + ' — ' + t('workerScanner.markMissingHint')}
                onPointerDown={startMissingPress}
                onPointerUp={cancelMissingPress}
                onPointerLeave={cancelMissingPress}
                onPointerCancel={cancelMissingPress}
                onClick={() => {
                  if (missingPressFired.current) { missingPressFired.current = false; return }
                  item._onToggleLoaded && item._onToggleLoaded(item.id)
                }}
              >
                {hasMultiInstance && loadScanned > 0 && (
                  <span aria-hidden="true" style={{ position:'absolute', inset:0, background:'rgba(245,166,35,0.35)', transform:`scaleX(${loadScanned / instanceTotal})`, transformOrigin:'left', transition:'transform 0.3s ease' }} />
                )}
                <span aria-hidden="true" style={{ position:'absolute', inset:0, background:'rgba(234,88,12,0.32)', transform: pressingMissing ? 'scaleX(1)' : 'scaleX(0)', transformOrigin:'left', transition: pressingMissing ? `transform ${MISSING_HOLD_MS - MISSING_FILL_DELAY_MS}ms linear` : 'transform 120ms ease-out' }} />
                {pendingLoaded && <BtnSpinner />}
                <span style={{ position:'relative' }}>
                  {hasMultiInstance && loadScanned > 0 ? t('workerScanner.loadProgress', { done: loadScanned, total: instanceTotal }) : t('workerScanner.toLoadShort')}
                </span>
              </button>
            </div>
          ) : (
            <button
              className={`rc-action-btn${failLoaded ? ' rc-btn-fail' : ''}`}
              style={{ position:'relative', overflow:'hidden', minWidth:80, minHeight:44, padding:'7px 10px', borderRadius:8, fontSize:12, fontWeight:700, border:'none',
                display:'flex', alignItems:'center', justifyContent:'center',
                background: failLoaded ? 'rgba(239,68,68,0.15)' : 'rgba(245,166,35,0.18)',
                color: failLoaded ? 'var(--red)' : 'var(--accent2)',
                WebkitTapHighlightColor:'transparent',
              }}
              onClick={() => item._onToggleLoaded && item._onToggleLoaded(item.id)}
            >
              {pendingLoaded && <BtnSpinner />}
              {t('workerScanner.loadedShort')}
            </button>
          )}
          <button
            disabled={!item.loaded}
            className={`rc-action-btn${failReturned ? ' rc-btn-fail' : ''}`}
            style={{ position:'relative', overflow:'hidden', minWidth:80, minHeight:44, padding:'7px 10px', borderRadius:8, fontSize:12, fontWeight:700, border:'none',
              display:'flex', alignItems:'center', justifyContent:'center',
              background: failReturned ? 'rgba(239,68,68,0.15)' : item.returned ? (isForgottenReturn ? 'rgba(255,82,82,0.15)' : 'rgba(52,211,153,0.15)') : item.loaded ? 'var(--card2)' : 'var(--bg3)',
              color: failReturned ? 'var(--red)' : item.returned ? (isForgottenReturn ? 'var(--red)' : 'var(--green)') : item.loaded ? 'var(--text2)' : 'var(--text3)',
              opacity: item.loaded ? 1 : 0.4,
              WebkitTapHighlightColor:'transparent', WebkitTouchCallout:'none', WebkitUserSelect:'none', userSelect:'none', touchAction:'manipulation',
            }}
            aria-label={!item.returned && item.loaded ? t('workerScanner.returnShort') + ' — ' + t('workerScanner.forceOutHint') : undefined}
            onPointerDown={startForceOutPress}
            onPointerUp={cancelForceOutPress}
            onPointerLeave={cancelForceOutPress}
            onPointerCancel={cancelForceOutPress}
            onClick={() => {
              if (forceOutPressFired.current) { forceOutPressFired.current = false; return }
              item._onToggleReturned && item._onToggleReturned(item.id)
            }}
          >
            {!item.returned && item.loaded && (
              <span aria-hidden="true" style={{ position:'absolute', inset:0, background:'rgba(107,114,128,0.35)', transform: pressingForceOut ? 'scaleX(1)' : 'scaleX(0)', transformOrigin:'left', transition: pressingForceOut ? `transform ${FORCE_OUT_HOLD_MS - FORCE_OUT_FILL_DELAY_MS}ms linear` : 'transform 120ms ease-out' }} />
            )}
            {pendingReturned && <BtnSpinner />}
            <span style={{ position:'relative' }}>
              {item.returned ? (isForgottenReturn ? t('workerScanner.forgottenShort') : t('workerScanner.returnedShort')) : t('workerScanner.returnShort')}
            </span>
          </button>
        </div>
        )}
      </div>
      {/* Nota sempre visibile (non più dietro al tasto "i") finché la riga non
          è fatta per la fase corrente — scompare da sola appena segnata
          pronto/carico/rientro, non serve più a quel punto. */}
      {noteVisible && (
        // Senza emoji la nota si riconosce da una barra colorata a sinistra
        // (ambra = nota dell'evento, grigio-azzurro = nota del magazzino),
        // uno sfondo più marcato e una piccola etichetta sopra al testo.
        <div style={{ padding:'9px 16px 11px', background: eventNote ? 'rgba(245,166,35,0.13)' : 'rgba(79,195,247,0.10)', borderLeft: `3px solid ${eventNote ? '#f5a623' : '#7fb7d9'}`, borderBottom: showInfo ? 'none' : '1px solid var(--border)' }}>
          <p style={{ fontSize:10, fontWeight:800, textTransform:'uppercase', letterSpacing:'0.5px', color: eventNote ? '#b7791f' : '#4f86a8', marginBottom:2 }}>
            {t(eventNote ? 'workerScanner.noteLabelEvent' : 'workerScanner.noteLabelWarehouse')}
          </p>
          <p style={{ color:'var(--text)', fontSize:13.5, fontWeight:600, lineHeight:1.5 }}>{displayNote}</p>
        </div>
      )}
      {/* Pannello contenuto kit, dietro al tasto "i" */}
      {showInfo && hasInfo && (
        <div style={{ borderBottom:'1px solid var(--border)' }}>
          {isKit && (
            <div style={{ background:'rgba(245,166,35,0.04)', padding:'10px 16px 12px' }}>
              <p style={{ fontSize:11, fontWeight:700, color:'var(--accent2)', textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:8 }}>{t('workerScanner.kitContents')}</p>
              {!(liveComponents?.length)
                ? <p style={{ fontSize:13, color:'var(--text2)', fontStyle:'italic' }}>{t('workerScanner.noComponentsRegistered')}</p>
                : liveComponents.map((comp, i) => (
                  <div key={i} style={{ display:'flex', alignItems:'center', gap:10, padding:'6px 0', borderBottom: i < liveComponents.length-1 ? '1px solid var(--border)' : 'none' }}>
                    <span style={{ fontSize:12, fontWeight:800, color:'var(--accent2)', minWidth:30, background:'rgba(245,166,35,0.12)', borderRadius:6, padding:'1px 6px', textAlign:'center' }}>×{comp.qty}</span>
                    <span style={{ fontSize:14, fontWeight:600, color:'var(--text)' }}>{comp.name}</span>
                  </div>
                ))
              }
            </div>
          )}
        </div>
      )}

    </>
  )
}
