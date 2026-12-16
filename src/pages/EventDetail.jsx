import { useModalDrag } from '../hooks/useModalDrag'
import { useIsMobile } from '../hooks/useIsMobile'
import { useLongPress } from '../hooks/useLongPress'
import SaveButton from '../components/SaveButton'
import PendingButton from '../components/PendingButton'
import { useState, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { db } from '../firebase'
import { doc, onSnapshot, updateDoc, collection, query, where, orderBy, getDocs, getDoc, runTransaction, increment, addDoc, serverTimestamp } from 'firebase/firestore'
import { deleteEventContentFile } from '../utils/eventOrganizerStorage'
import { toggleWorkerAssignment, isWorkerUnavailable, vehicleConflictEvent, externalVehicleConflictEvent } from '../utils/workerAssignment'
import { deleteAssignmentBlock, personColor } from '../utils/assignmentBlocks'
import { watchExternalVehicles, getOrCreateExternalVehicle } from '../utils/externalVehicles'
import QuickExternalPopup from '../components/QuickExternalPopup'
import { ensureInstanceList, reconcileInstanceNumbers } from '../utils/kitInstances'
import { useModalScrollLock } from '../hooks/useModalScrollLock'
import { useKeyboardInset } from '../hooks/useKeyboardInset'
import { useConfirm } from '../context/ConfirmProvider'
import { Warn, Plus, Check, Kit } from '../components/Icon'
import { useSwipeDismiss } from '../hooks/useSwipeDismiss'
import { formatDate } from '../utils/formatDate'
import { isModuleEnabled } from '../utils/modules'
import { logItemActivity } from '../utils/itemActivity'
import { syncKitAwareInventory, itemCommittedElsewhere, closeInstallationEvent } from '../utils/kitInventory'
import { writeListClipboard, readListClipboard, clearListClipboard } from '../utils/listClipboard'
import Toast from '../components/Toast'
import { notifyTeamPush } from '../utils/pushNotifications'
import CloseInstallationModal from '../components/CloseInstallationModal'
import ListNameModal from '../components/ListNameModal'
import EventAssignSheet from '../components/EventAssignSheet'
import EventPowerPatch from '../components/EventPowerPatch'
import { linkedAdditionsFor } from '../utils/linkedItems'
import { MAIN_LIST_ID, rowListId, getEventLists, hasMultipleLists, newListId, listRowId, moveRowToList } from '../utils/eventLists'
import { isProPlan, FREE_LIMITS, promptLimitReached } from '../utils/planLimits'
import { useCategories } from '../hooks/useCategories'
import { matchesSearch } from '../utils/search'
import JSZip from 'jszip'

// Ultima notifica "lista aggiornata" inviata, per evento (vedi
// notifyListChanged in EventDetail) — in memoria: dopo un ricaricamento della
// pagina si riparte da zero, nel peggiore dei casi una notifica in più.
const lastListNotifyAt = new Map()
const LIST_NOTIFY_COOLDOWN_MS = 5 * 60 * 1000

// Passata questa finestra di grazia dalla data dell'evento, i contenuti caricati
// dall'organizzatore vengono eliminati da Storage per non far crescere lo spazio occupato.
// A differenza della grafica "Next" di Brasserie (pulita lato organizzatore), qui il controllo
// è lato admin: un organizzatore di un evento one-off probabilmente non riapre più l'app dopo
// l'evento, quindi il trigger va agganciato a una pagina che l'admin visita regolarmente.
const ORGANIZER_CONTENT_RETENTION_DAYS = 7
const ORGANIZER_CATEGORY_LABELS = { video: 'Video', pptx: 'Presentazione (PPTX)', tappo: 'Sfondo di riserva' }

function slugifyName(s) {
  const normalized = (s || 'file').toLowerCase().trim().normalize('NFD')
  const diacriticsPattern = '[' + String.fromCharCode(0x0300) + '-' + String.fromCharCode(0x036f) + ']'
  const noDiacritics = normalized.replace(new RegExp(diacriticsPattern, 'g'), '')
  return noDiacritics.replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'file'
}

// Con `embeddedId` (desktop, colonna di Eventi) la pagina vive dentro una colonna a destra della lista: stesso
// contenuto, ma con "✕ / Pagina intera" al posto di "Indietro" e il "+" ancorato alla colonna invece che allo schermo.
// Ultimo documento letto di ogni evento: chi apre lo stesso evento in un'altra schermata (colonna di Eventi → pagina intera)
// parte già con i dati, senza il "Caricamento…" in mezzo. Serve solo come punto di partenza: lo snapshot lo aggiorna subito.
const eventCache = new Map()

export default function EventDetail({ embeddedId = null, onClose = null, onOpenFull = null, expanding = false } = {}) {
  const { t, i18n } = useTranslation()
  const params = useParams()
  const embedded = !!embeddedId
  const id = embeddedId || params.id
  // Alias esplicito per la cronologia: dentro saveItemEdit "id" viene
  // destrutturato dall'oggetto (l'id della RIGA), che nasconde questo "id"
  // dell'evento per tutto il corpo della funzione — usare sempre "eventId"
  // nelle chiamate a logItemActivity evita di scrivere per sbaglio l'id
  // della riga anche come eventId.
  const eventId = id
  const { user, profile, teamId, team, isOwner } = useAuth()
  const { names: catNames, iconOf, groupOf } = useCategories()   // categorie scelte dalla squadra
  const loadListsOn = isModuleEnabled(team, 'loadLists')
  const confirm = useConfirm()
  const navigate = useNavigate()
  // Nella colonna di Eventi (embedded) la pagina si comporta come su telefono: barra di selezione con "⋯", Assegna in foglio.
  const isMobile = useIsMobile() || embedded
  const [event, setEvent] = useState(() => eventCache.get(id) || null)
  const today = new Date().toISOString().split('T')[0]
  const [allItems, setAllItems] = useState([])
  const [brasserieWeek, setBrasserieWeek] = useState(null)
  const [organizerContent, setOrganizerContent] = useState(null)
  const [zipping, setZipping] = useState(false)
  const [zipError, setZipError] = useState('')
  // Toast di errore salvataggio — prima un fallimento di scrittura (es. per
  // connessione instabile) passava del tutto inosservato: l'interfaccia si
  // comportava come se fosse andato tutto bene (carrello svuotato, modale
  // chiuso) mentre in realtà l'oggetto non era mai stato salvato su Firestore.
  const [saveError, setSaveError] = useState('')
  const [showAddItem, setShowAddItem] = useState(false)
  // Copia/incolla di oggetti tra liste (vedi utils/listClipboard.js).
  const [clip, setClip] = useState(() => readListClipboard())
  const [copyToast, setCopyToast] = useState('')
  // true mentre il carrello arriva da un "Incolla": alla conferma gli appunti si svuotano da soli.
  const pastedRef = useRef(false)
  // Righe appena incollate: restano evidenziate per qualche secondo.
  const [flashIds, setFlashIds] = useState(() => new Set())
  // Tiene gli appunti allineati anche quando cambiano altrove (altra scheda, ritorno sulla pagina).
  useEffect(() => {
    const sync = () => setClip(readListClipboard())
    window.addEventListener('storage', sync)
    window.addEventListener('focus', sync)
    window.addEventListener('pageshow', sync)
    return () => { window.removeEventListener('storage', sync); window.removeEventListener('focus', sync); window.removeEventListener('pageshow', sync) }
  }, [])
  // Scorciatoie da tastiera ⌘/Ctrl+C e ⌘/Ctrl+V: leggono sempre l'ultimo stato (vedi kbRef sotto).
  const kbRef = useRef({})
  useEffect(() => {
    const onKey = e => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      const el = document.activeElement
      if (el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)) return
      if (window.getSelection?.().toString()) return   // testo selezionato: resta il copia normale
      const k = kbRef.current
      const key = e.key.toLowerCase()
      if (key === 'c' && k.selectMode && k.selectedCount > 0) { e.preventDefault(); k.copySelected() }
      else if (key === 'v' && !k.showAddItem && readListClipboard()) { e.preventDefault(); k.pasteClip(k.targetListId) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const [showExtraModal, setShowExtraModal] = useState(false)
  const [cart, setCart] = useState([])
  const [showDiscardCart, setShowDiscardCart] = useState(false)
  const [showCloseInstallModal, setShowCloseInstallModal] = useState(false)
  const addItemDrag   = useModalDrag(
    () => setShowAddItem(false),
    () => { if (cart.length > 0) { setShowDiscardCart(true); return false } return true }
  )
  const kbInset = useKeyboardInset(showAddItem)
  const [extraForm, setExtraForm] = useState({ name:'', qty:1, notes:'' })
  const addExtraItem = () => {
    if (!extraForm.name.trim()) return
    const extra = {
      id: `extra-${Date.now()}`,
      name: extraForm.name.trim(),
      qty: extraForm.qty || 1,
      notes: extraForm.notes.trim(),
      category: 'Extra',
      isExtra: true,
    }
    setCart(prev => [...prev, extra])
    setExtraForm({ name:'', qty:1, notes:'' })
    setShowExtraModal(false)
  }
  const extraDrag     = useModalDrag(() => setShowExtraModal(false), undefined, addExtraItem)
  const [templates, setTemplates] = useState([])
  const [showTemplatePicker, setShowTemplatePicker] = useState(false)
  const templatePickerDrag = useModalDrag(() => setShowTemplatePicker(false))
  const [search, setSearch] = useState('')
  // Modal di aggiunta: un oggetto appena scelto sparisce dall'elenco; cercandolo di nuovo ricompare segnato
  // "già selezionato". Qui si ricorda cosa era nel carrello quando la ricerca è cambiata l'ultima volta.
  const [pickedBeforeSearch, setPickedBeforeSearch] = useState(() => new Set())
  const [showEventNotes, setShowEventNotes] = useState(false)
  // Ricerca nella lista di carico già presente (diversa da "search" sopra,
  // che è quella nel catalogo del modale "aggiungi oggetto") — sempre
  // visibile in cima alla lista, utile quando la lista si allunga parecchio.
  const [itemListSearch, setItemListSearch] = useState('')
  // Selezione multipla unificata — un solo bottone "Seleziona" invece di uno
  // per azione: in questa modalità toccare un oggetto lo seleziona soltanto
  // (niente modal dettaglio, vedi bulkMode su EventItemRow), poi una delle
  // azioni della barra (furgone/lista/elimina/stato) si applica a tutti i
  // selezionati insieme. bulkAction decide quale pannello extra mostrare
  // sotto i chip (null = solo i chip, nessun pannello aperto).
  const [selectMode, setSelectMode] = useState(false)
  const [bulkSelectedIds, setBulkSelectedIds] = useState(new Set())
  const [bulkAction, setBulkAction] = useState(null) // null | 'vehicle' | 'move' | 'status' ('vehicle' solo su computer, vedi showBulkVehiclePicker sotto)
  const [bulkVehicleId, setBulkVehicleId] = useState('')
  const [powerOpen, setPowerOpen] = useState(false) // finestra "Potenza e patch DMX" (dalla modalità Seleziona)
  // "Assegna furgone" in blocco: su telefono apre un popup a elenco invece
  // del select inline (troppo piccolo da toccare) — un tap sceglie e applica
  // subito, niente "Applica" separato. Il select rimane così com'era su
  // computer (vedi actionPanel più sotto).
  const [showBulkVehiclePicker, setShowBulkVehiclePicker] = useState(false)
  // Azione di gruppo in corso ('delete' | 'veh:<valore>'): lo spinner dei bottoni parte
  // solo DOPO l'eventuale conferma, e si ferma se si annulla. (Dichiarato QUI, prima
  // del return anticipato `if (!event)`: gli hook non possono stare dopo.)
  const [bulkBusy, setBulkBusy] = useState(null)
  const bulkVehiclePickerDrag = useModalDrag(() => setShowBulkVehiclePicker(false))
  // Ultimo oggetto toccato con un tap semplice: àncora per lo shift+click
  // "seleziona l'intervallo" su computer (stesso pattern tap-tap del
  // selettore di date personalizzato, qui con shift invece di un secondo tap).
  const [lastBulkClickId, setLastBulkClickId] = useState(null)
  // Su telefono la barra azioni è troppo stretta per 5 chip affiancate: resta
  // solo "Elimina" + "⋯", che apre questo menu verticale con le altre azioni
  // (vedi composizione della barra più sotto).
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  // Liste di carico multiple (vedi utils/eventLists.js): lista in cui finiscono
  // gli oggetti aggiunti dal modal, e popup nome lista (nuova/rinomina/sposta).
  const [addTargetList, setAddTargetList] = useState(MAIN_LIST_ID)
  const [showAssignSheet, setShowAssignSheet] = useState(false) // foglio "Assegna personale" (telefono)
  const [listModal, setListModal] = useState(null) // { mode:'new'|'rename'|'moveUnloaded', listId?, name? }
  const [listMenuId, setListMenuId] = useState(null) // menu ⋯ aperto su una lista
  // Liste chiuse (solo intestazione, niente righe sotto) — comodo con tanti
  // blocchi: si evita di dover scorrere oltre quelli su cui non si sta
  // lavorando ora. Persistito per evento (localStorage, stesso pattern di
  // sessionStorage usato dal "mode" di Calendar.jsx, ma per-entità invece che
  // globale): si ritrova la stessa vista anche chiudendo e riaprendo l'evento.
  const loadCollapsedLists = (id) => {
    try {
      const saved = localStorage.getItem(`collapsed_lists_${id}`)
      return saved ? new Set(JSON.parse(saved)) : new Set()
    } catch { return new Set() }
  }
  const [collapsedLists, setCollapsedLists] = useState(() => loadCollapsedLists(eventId))
  // Il componente non rimonta cambiando solo il parametro di rotta (stesso
  // Route): se mai capita di passare da un evento all'altro senza remount,
  // questo effetto ricarica le liste chiuse giuste per il NUOVO evento.
  useEffect(() => { setCollapsedLists(loadCollapsedLists(eventId)) }, [eventId])
  useEffect(() => {
    try { localStorage.setItem(`collapsed_lists_${eventId}`, JSON.stringify([...collapsedLists])) } catch {}
  }, [collapsedLists, eventId])
  const toggleListCollapsed = (listId) => {
    // Chiude anche il menu ⋯ se per caso era aperto (su un'altra lista, o
    // su questa stessa) — un tap sulla freccia con un menu aperto deve fare
    // entrambe le cose insieme, non solo chiudere il menu.
    setListMenuId(null)
    setCollapsedLists(prev => {
      const next = new Set(prev)
      next.has(listId) ? next.delete(listId) : next.add(listId)
      return next
    })
  }
  // Banner "poco impattante" nello scanner: solo se il carico è già in corso
  // (almeno una riga caricata) — qui sì vogliamo restare discreti, è pensato
  // per chi ha lo schermo aperto in quel momento, non deve notarsi per ogni
  // modifica a una lista che nessuno sta ancora toccando.
  // La push invece è per chi NON ha l'app aperta: copre il caso più ampio
  // chiesto esplicitamente (qualunque modifica a una riga, non solo a carico
  // iniziato), quindi non ha lo stesso filtro — manda sempre, mirata a admin
  // + magazzinieri assegnati a questo evento (mai tutta la squadra).
  // Una sola notifica per evento ogni LIST_NOTIFY_COOLDOWN_MS: modificare
  // dieci oggetti di fila (o aggiungerne tanti uno alla volta) non deve
  // riempire il telefono di dieci push identiche — la prima basta a dire
  // "la lista è cambiata, dai un'occhiata", le successive nella stessa
  // finestra vengono assorbite (stessa regola per il banner nello scanner).
  const notifyListChanged = () => {
    const now = Date.now()
    if (now - (lastListNotifyAt.get(eventId) || 0) < LIST_NOTIFY_COOLDOWN_MS) return
    lastListNotifyAt.set(eventId, now)
    if (eventItems.some(i => i.loaded && !i.returned)) {
      addDoc(collection(db, 'notifications'), {
        teamId, type: 'list_changed', eventId,
        editedByName: profile?.name || profile?.username || t('common.noName'),
        seenBy: [], createdAt: serverTimestamp(),
      }).catch(() => {})
    }
    notifyTeamPush({
      title: t('eventDetail.pushListChangedTitle'),
      body: event?.name || '',
      url: `/events/${eventId}/scan`,
      audience: { type: 'event', eventId },
    })
  }
  const [editItem, setEditItem] = useState(null)
  // keepOpen: il modal lo chiude il chiamante (SaveButton mostra prima la spunta);
  // ritorna true solo se ha scritto, false se l'utente ha rifiutato la conferma.
  const saveItemEdit = async ({ id, qty, eventNote, mancante, isBundle, isExtra, itemRef, instanceNumbers, hadInstances, listId }, { keepOpen = false } = {}) => {
    // L'assegnazione a unità specifiche (kit o oggetto singolo) resta solo se
    // l'admin ne ha scelta almeno una — altrimenti basta modificare la
    // quantità di un oggetto qualsiasi (es. un'americana, dove non importa
    // quale pezzo esce) per "agganciarlo" per sbaglio a un'unità precisa e
    // attivare la verifica per singolo pezzo allo scanner. Vale anche per i
    // kit: se l'admin svuota apposta la selezione, va bene qualsiasi kit
    // completo — niente riassegnazione automatica che la faccia riapparire.
    const currentSelection = instanceNumbers || []
    let finalInstanceNumbers = currentSelection
    let includeInstanceNumbers = false
    if (currentSelection.length > 0) {
      const catalogItem = allItems.find(i => i.id === (itemRef || id))
      const catalogInstances = ensureInstanceList(catalogItem?.instances, catalogItem?.totalQty ?? qty)
      finalInstanceNumbers = reconcileInstanceNumbers(catalogInstances, currentSelection, qty)
      includeInstanceNumbers = true
    } else if (hadInstances) {
      // Aveva unità assegnate ed è stato svuotato apposta nel picker: si
      // salva l'array vuoto, altrimenti il vecchio valore resterebbe scritto
      // su Firestore (updateDoc non tocca le chiavi che non gli passi) e il
      // badge con i numeri continuerebbe a comparire come se nulla fosse.
      finalInstanceNumbers = []
      includeInstanceNumbers = true
    }
    // Cambiare la quantità di una riga GIÀ caricata (e non ancora rientrata)
    // annulla il carico: la giacenza scalata con la vecchia quantità sarebbe
    // altrimenti sbagliata per sempre (il rientro restituirebbe la nuova). Il
    // carico va rifatto, e scalerà la quantità giusta.
    const localRow = eventItems.find(i => i.id === id)
    const qtyActuallyChanged = !!localRow && !localRow.isExtra && !localRow.returned && (localRow.qty || 1) !== qty
    const qtyChangeUnloads = !!localRow && !localRow.isExtra && localRow.loaded && !localRow.returned && (localRow.qty || 1) !== qty
    if (qtyChangeUnloads) {
      const ok = await confirm({
        title: t('eventDetail.qtyChangeUnloadTitle'),
        message: t('eventDetail.qtyChangeUnloadMessage', { name: localRow.name, from: localRow.qty || 1, to: qty }),
        confirmLabel: t('eventDetail.qtyChangeUnloadLabel'),
      })
      if (!ok) return false
    }
    let unloadedRow = null
    await updateEventItems(current => {
      unloadedRow = null // la transazione può rieseguire il transform
      const taken = new Set(current.map(i => i.id))
      return current.map(i => {
        if (i.id !== id) return i
        let updated = { ...i, qty, eventNote: eventNote || '', mancante: mancante || false, ...(includeInstanceNumbers ? { instanceNumbers: finalInstanceNumbers } : {}) }
        const qtyChanged = !i.isExtra && !i.returned && (i.qty || 1) !== qty
        if (qtyChanged && i.loaded) {
          unloadedRow = i
          updated = { ...updated, loaded: false, scannedInstances: { ...(updated.scannedInstances || {}), load: [] }, scannedCount: { ...(updated.scannedCount || {}), load: 0 } }
        }
        // La quantità è cambiata mentre l'oggetto era già "pronto" (o in
        // carico): torna "da preparare" così i magazzinieri lo rivedono con
        // la quantità giusta invece di continuare a considerarlo pronto —
        // a differenza del carico, qui non serve conferma: non tocca la
        // giacenza, è solo un flag di avanzamento.
        if (qtyChanged && i.pronto) {
          updated = { ...updated, pronto: false, scannedInstances: { ...(updated.scannedInstances || {}), pronto: [] }, scannedCount: { ...(updated.scannedCount || {}), pronto: 0 } }
        }
        // Cambio lista dal modal di modifica riga
        return (listId && listId !== rowListId(i)) ? moveRowToList(updated, listId, taken) : updated
      })
    })
    if (unloadedRow) {
      // La giacenza torna com'era prima del carico (vecchia quantità, anche
      // dei componenti se è un kit); il prossimo carico scalerà quella nuova.
      await syncKitAwareInventory({
        catalogItemId: unloadedRow.itemRef || unloadedRow.id,
        isBundle: unloadedRow.isBundle, category: unloadedRow.category, qty: unloadedRow.qty, sign: 1,
      })
      logItemActivity({
        teamId, eventId, eventName: event?.name, itemId: id, itemName: unloadedRow.name,
        catalogItemId: unloadedRow.itemRef || unloadedRow.id,
        listId: rowListId(unloadedRow), action: 'unloaded', profile, userId: user?.uid,
      })
    }
    if (qtyActuallyChanged) notifyListChanged()
    // Solo se lo stato "mancante" è davvero cambiato — non ogni salvataggio
    // della modifica riga tocca per forza questo campo. "wasMancante" è
    // congelato al valore di apertura del modale (vedi onEdit in
    // EventItemRow): "mancante" invece viene aggiornato dal bottone dentro
    // il modale stesso, quindi da solo non basta per capire se è cambiato.
    const wasMancante = editItem?.wasMancante || false
    if ((mancante || false) !== wasMancante) {
      logItemActivity({
        teamId, eventId, eventName: event?.name, itemId: id, itemName: editItem?.name,
        catalogItemId: isExtra ? null : (itemRef || id),
        listId: editItem?.listId, action: mancante ? 'missing' : 'unmissing', profile, userId: user?.uid,
      })
    }
    if (!keepOpen) setEditItem(null)
    return true
  }
  const itemEditDrag = useModalDrag(() => setEditItem(null), undefined, () => editItem && saveItemEdit(editItem))
  const [workers, setWorkers] = useState([])
  const [vehicles, setVehicles] = useState([])
  const [externalVehicles, setExternalVehicles] = useState([])
  // Target del popup "nuovo furgone esterno": null | 'bulk' | id della riga
  const [pendingExternalVehicleFor, setPendingExternalVehicleFor] = useState(null)
  // Blocchi della timeline "Assegna personale" (collection assignmentBlocks)
  // legati a QUESTO evento — qui servono solo per mostrare chi è assegnato
  // con quali orari e per poter disassegnare correttamente anche chi è stato
  // assegnato da lì (non solo dal vecchio sistema assignedWorkers).
  const [assignmentBlocks, setAssignmentBlocks] = useState([])
  const [itemDetails, setItemDetails] = useState({}) // id/itemRef → { location, notes } dal catalogo
  const resolvedItemDetailIdsRef = useRef(new Set())
  const [unavailability, setUnavailability] = useState([])
  const [otherEvents, setOtherEvents] = useState([]) // per il controllo furgone già occupato su un altro carico in quei giorni
  const [activityLog, setActivityLog] = useState([])
  const [suggestionMaps, setSuggestionMaps] = useState(null)
  const [loadingSuggestions, setLoadingSuggestions] = useState(false)
  // Suggerimenti scartati con lo swipe in QUESTA apertura del modal — escluderli
  // subito dal ranking (non solo dal render) è ciò che libera davvero lo slot
  // per il prossimo suggerimento migliore, non solo nasconde la riga.
  const [dismissedSuggestionIds, setDismissedSuggestionIds] = useState(() => new Set())
  useModalScrollLock(showAddItem || showExtraModal || showTemplatePicker || !!editItem || showBulkVehiclePicker)
  // Tab bar e FAB "+" si dissolvono durante la selezione multipla — la tab
  // bar vive fuori da questa pagina (App.jsx), quindi passa da una classe
  // sul body invece che da uno stato React condiviso (vedi index.css).
  useEffect(() => {
    // Nella colonna la tab bar sta accanto (non sotto), quindi non serve farla sfumare.
    document.body.classList.toggle('select-mode', selectMode && !embedded)
    return () => document.body.classList.remove('select-mode')
  }, [selectMode, embedded])
  // Se si deseleziona tutto, i pannelli delle azioni (furgone, sposta, stato) si richiudono: le azioni sono spente.
  useEffect(() => {
    if (bulkSelectedIds.size === 0) { setBulkAction(null); setMobileMoreOpen(false) }
  }, [bulkSelectedIds])
  // Esc esce dalla selezione multipla (solo utile su computer, su telefono
  // non c'è una tastiera che la invii).
  useEffect(() => {
    if (!selectMode) return
    const onKeyDown = e => { if (e.key === 'Escape') exitSelectMode() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectMode])

  const eventRef = doc(db, 'events', id)

  useEffect(() => {
    return onSnapshot(eventRef, snap => {
      if (!snap.exists()) return
      const next = { id: snap.id, ...snap.data() }
      eventCache.delete(snap.id); eventCache.set(snap.id, next)
      if (eventCache.size > 30) eventCache.delete(eventCache.keys().next().value)
      setEvent(next)
    })
  }, [id])

  // Se questa data corrisponde a una settimana Brasserie configurata da un organizzatore,
  // mostra la card di verifica contenuti in cima alla lista di carico
  useEffect(() => {
    if (!event?.date || !event?.name || !teamId) { setBrasserieWeek(null); return }
    const q = query(collection(db, 'brasserieWeeks'), where('teamId', '==', teamId), where('date', '==', event.date))
    return onSnapshot(q, snap => {
      if (snap.empty) { setBrasserieWeek(null); return }
      // Prima si guardava solo la data: qualsiasi altro evento sulla stessa
      // data (es. un doppio evento) mostrava per sbaglio i contenuti Brasserie.
      // Ora serve anche che il nome dell'evento CONTENGA il nome configurato
      // dall'organizzatore (case-insensitive, non uguaglianza esatta) — così
      // "Brasserie + fari" o "Brasserie + CDJ" restano riconosciuti.
      const eventNameLower = event.name.toLowerCase()
      const matching = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(d => eventNameLower.includes((d.eventName || 'Brasserie').toLowerCase()))
      if (matching.length === 0) { setBrasserieWeek(null); return }
      // Se per la stessa data/nome esistono più documenti (es. residui di test con schema id vecchio),
      // prendi sempre quello aggiornato più di recente
      matching.sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0))
      setBrasserieWeek(matching[0])
    })
  }, [event?.date, event?.name, teamId])

  // Contenuti caricati da un organizzatore evento (generico) collegato a questo evento per id reale
  useEffect(() => {
    if (!id) { setOrganizerContent(null); return }
    return onSnapshot(doc(db, 'eventOrganizerContent', id), snap => {
      setOrganizerContent(snap.exists() ? snap.data() : null)
    })
  }, [id])

  // Pulizia contenuti organizzatore scaduti (evento passato da più di ORGANIZER_CONTENT_RETENTION_DAYS giorni)
  useEffect(() => {
    if (!event?.date || !organizerContent?.items?.length) return
    const eventEnd = event.dateEnd && event.dateEnd >= event.date ? event.dateEnd : event.date
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - ORGANIZER_CONTENT_RETENTION_DAYS)
    const cutoffYMD = cutoff.toISOString().slice(0, 10)
    if (eventEnd >= cutoffYMD) return
    Promise.all(organizerContent.items.map(i => deleteEventContentFile(i.storagePath)))
      .then(() => updateDoc(doc(db, 'eventOrganizerContent', id), { items: [] }))
      .catch(() => {})
  }, [event?.date, event?.dateEnd, organizerContent, id])

  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'profiles'), where('teamId', '==', teamId), orderBy('name'))
    return onSnapshot(q, snap => {
      setWorkers(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => (p.role === 'worker' || p.role === 'admin' || p.role === 'freelance') && !p.isStation))
    })
  }, [teamId])

  // Niente filtro active lato Firestore: un furgone disattivato deve poter
  // essere ancora risolto per nome sulle righe evento che lo referenziano già
  // (il filtro "solo attivi" per le nuove assegnazioni è lato client, vedi select).
  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'vehicles'), where('teamId', '==', teamId), orderBy('name'))
    return onSnapshot(q, snap => setVehicles(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [teamId])

  useEffect(() => watchExternalVehicles(teamId, setExternalVehicles), [teamId])

  useEffect(() => {
    if (!teamId || !id) return
    const q = query(collection(db, 'assignmentBlocks'), where('teamId', '==', teamId), where('eventId', '==', id))
    return onSnapshot(q, snap => setAssignmentBlocks(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [teamId, id])

  // Tutti gli eventi della squadra (con i rispettivi item/furgoni), per
  // sapere se un furgone è già sul carico di un altro evento in quei giorni.
  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'events'), where('teamId', '==', teamId), orderBy('date'))
    return onSnapshot(q, snap => setOtherEvents(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [teamId])

  useEffect(() => {
    if (!teamId) return
    return onSnapshot(query(collection(db, 'unavailability'), where('teamId', '==', teamId)), snap => {
      setUnavailability(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    })
  }, [teamId])

  // Cronologia "chi ha fatto cosa" — tutta l'attività dell'evento in un solo
  // ascolto, filtrata per singolo oggetto al momento di mostrarla (vedi
  // sezione "Cronologia" nel modale modifica riga): il volume per evento
  // resta basso, non serve una query per ogni oggetto aperto.
  useEffect(() => {
    if (!id) return
    const q = query(collection(db, 'itemActivity'), where('eventId', '==', id), orderBy('createdAt', 'desc'))
    return onSnapshot(q, snap => setActivityLog(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [id])

  useEffect(() => {
    if (!teamId) return
    // Listen for real time updates
    const q = query(collection(db, 'items'), where('teamId', '==', teamId), orderBy('name'))
    return onSnapshot(q, snap => setAllItems(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [teamId])

  // Template disponibili (per applicarli a un evento già esistente)
  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'templates'), where('teamId', '==', teamId), orderBy('name'))
    return onSnapshot(q, snap => setTemplates(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [teamId])

  const applyTemplate = async (template) => {
    const items = (template.components || []).map(c => ({
      id: c.id, name: c.name, category: c.category, qty: c.qty,
      loaded: false, returned: false,
    }))
    await updateEventItems(() => items)
    setShowTemplatePicker(false)
  }

  // Calcola frequenza e co-occorrenza dagli eventi passati ogni volta che si apre il modal
  useEffect(() => {
    if (!showAddItem) { setSuggestionMaps(null); return }
    setDismissedSuggestionIds(new Set())
    setLoadingSuggestions(true)
    getDocs(query(collection(db, 'events'), where('teamId', '==', teamId), orderBy('date', 'desc')))
      .then(snap => {
        const freq = {}, cooc = {}
        snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(e => e.id !== id && (e.items?.length || 0) > 0)
          .forEach(ev => {
            // ID canonico: usa itemRef se presente (righe mancante extra)
            const ids = [...new Set((ev.items || []).map(i => i.itemRef || i.id))]
            ids.forEach(a => {
              freq[a] = (freq[a] || 0) + 1
              if (!cooc[a]) cooc[a] = {}
              ids.forEach(b => { if (b !== a) cooc[a][b] = (cooc[a][b] || 0) + 1 })
            })
          })
        setSuggestionMaps({ freq, cooc })
        setLoadingSuggestions(false)
      })
  }, [showAddItem])

  // Posizione/note live dal catalogo, recuperate in BLOCCO per tutti gli
  // oggetti della lista (non riga per riga): risolvendo tutte insieme invece
  // che una alla volta con tempi scaglionati, la lista non "cresce" pezzo per
  // pezzo sotto il dito mentre l'utente sta per toccare un bottone.
  useEffect(() => {
    const items = event?.items || []
    const idsToFetch = [...new Set(items.filter(i => !i.isExtra).map(i => i.itemRef || i.id))]
      .filter(itemId => !resolvedItemDetailIdsRef.current.has(itemId))
    if (idsToFetch.length === 0) return
    idsToFetch.forEach(itemId => resolvedItemDetailIdsRef.current.add(itemId))
    Promise.all(idsToFetch.map(itemId =>
      getDoc(doc(db, 'items', itemId)).then(snap => [itemId, snap.exists() ? snap.data() : null])
    )).then(results => {
      setItemDetails(prev => {
        const next = { ...prev }
        results.forEach(([itemId, data]) => {
          next[itemId] = { location: data?.location || null, notes: data?.notes || null }
        })
        return next
      })
    })
  }, [event])

  if (!event) return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100dvh' }}>
      <p style={{ color:'var(--text2)' }}>{t('eventDetail.loading')}</p>
    </div>
  )

  const eventItems = event.items || []
  const prepared = eventItems.filter(i => i.pronto).length
  const loaded = eventItems.filter(i => i.loaded).length
  const returned = eventItems.filter(i => i.returned).length
  const total = eventItems.length
  const mancanti = eventItems.filter(i => i.mancante).length

  // Liste di carico multiple (utils/eventLists.js). I conteggi qui sopra
  // restano totali dell'evento; il dettaglio per lista sta nell'intestazione
  // di ciascun blocco.
  const eventLists = getEventLists(event)
  const multiList = hasMultipleLists(event)
  const targetListId = eventLists.some(l => l.id === addTargetList) ? addTargetList : MAIN_LIST_ID
  const targetListItems = eventItems.filter(e => rowListId(e) === targetListId)
  const listLabel = l => l.name || (l.id === MAIN_LIST_ID ? t('eventDetail.mainListName') : t('eventDetail.listUnnamed'))
  // Blocchi da disegnare: la principale resta sempre scegliebile per
  // aggiungere/spostare oggetti (eventLists sopra, usato da "+" e dal
  // picker lista), ma sparisce dai blocchi quando è stata "eliminata" (vedi
  // deleteList) ED è ancora vuota — mai a lista vuota di blocchi, altrimenti
  // non ci sarebbe più nessun posto dove aggiungere il primo oggetto.
  const mainListEmpty = !eventItems.some(i => rowListId(i) === MAIN_LIST_ID)
  let visibleLists = eventLists.filter(l => !(l.id === MAIN_LIST_ID && event.mainListHidden && mainListEmpty))
  if (visibleLists.length === 0) visibleLists = eventLists.filter(l => l.id === MAIN_LIST_ID)

  // Contenuti Brasserie per questa data (se un organizzatore ne ha configurata una)
  const brasserieArtistiSlots = brasserieWeek?.layers?.artisti || []
  const brasserieArtistiFilled = brasserieArtistiSlots.filter(s => s.logoUrl).length
  const brasserieSponsorSlots = brasserieWeek?.layers?.sponsor || []
  const brasserieFood = brasserieSponsorSlots.find(s => s.slotId === 'sponsor-food')
  const brasserieDj = brasserieSponsorSlots.find(s => s.slotId === 'sponsor-dj')
  // Sponsor oltre ai 2 fissi (cibo/DJ) — colonna extra in Resolume da collegare a mano
  const brasserieExtraSponsors = brasserieSponsorSlots.filter(s => s.slotId !== 'sponsor-food' && s.slotId !== 'sponsor-dj')
  // Compatibilità con le settimane salvate prima del multi-grafica (campo singolare)
  const brasserieNextList = brasserieWeek?.nextGraphics || (brasserieWeek?.nextGraphic ? [brasserieWeek.nextGraphic] : [])

  const downloadBrasserieZip = async () => {
    if (!brasserieWeek) return
    setZipping(true)
    setZipError('')
    try {
      const files = []
      brasserieArtistiSlots.forEach((s, i) => { if (s.logoUrl) files.push({ name: `artisti-${i + 1}-${slugifyName(s.artistName)}`, url: s.logoUrl }) })
      if (brasserieFood?.logoUrl) files.push({ name: `sponsor-cibo-${slugifyName(brasserieFood.artistName)}`, url: brasserieFood.logoUrl })
      if (brasserieDj?.logoUrl) files.push({ name: `sponsor-dj-${slugifyName(brasserieDj.artistName)}`, url: brasserieDj.logoUrl })
      brasserieExtraSponsors.forEach((s, i) => { if (s.logoUrl) files.push({ name: `sponsor-extra-${i + 1}-${slugifyName(s.artistName)}`, url: s.logoUrl }) })
      brasserieNextList.forEach((g, i) => { if (g?.url) files.push({ name: brasserieNextList.length > 1 ? `next-${i + 1}` : 'next', url: g.url }) })

      if (files.length === 0) { setZipError('Nessun file da scaricare per questa settimana.'); return }

      const zip = new JSZip()
      await Promise.all(files.map(async f => {
        const res = await fetch(f.url)
        if (!res.ok) throw new Error(`Download fallito per ${f.name} (HTTP ${res.status})`)
        const blob = await res.blob()
        const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg')
        zip.file(`${f.name}.${ext}`, blob)
      }))

      const content = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(content)
      const a = document.createElement('a')
      a.href = url
      a.download = `brasserie-${event.date}.zip`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      // Errore con messaggio esplicito (es. "Download fallito per X (HTTP 404)") → mostralo così com'è,
      // è più utile del generico avviso CORS che altrimenti lo maschererebbe
      setZipError(e?.message?.startsWith('Download fallito per')
        ? e.message
        : 'Download fallito. Se il problema persiste, controlla la configurazione CORS di Firebase Storage.')
    } finally {
      setZipping(false)
    }
  }

  // transformOrItems: o un array già pronto, o una funzione (currentItems) =>
  // newItems calcolata dentro la transazione — quest'ultima è la forma sicura
  // quando con più persone sullo stesso evento (admin + magazzinieri) una
  // scrittura basata su dati non più freschi cancellerebbe in silenzio le
  // modifiche fatte da un altro nel frattempo.
  // patchOrFn (opzionale): campi dell'evento da scrivere nella STESSA
  // transazione (es. { lists } per le liste multiple), o una funzione
  // (datiEventoCorrenti) => patch — così righe e definizione delle liste non
  // possono mai finire fuori sincronia.
  const updateEventItems = async (transformOrItems, patchOrFn) => {
    const transform = typeof transformOrItems === 'function' ? transformOrItems : () => transformOrItems
    let finalItems
    let finalPatch = {}
    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(eventRef)
        const data = snap.data() || {}
        const current = data.items || []
        finalItems = transform(current)
        finalPatch = typeof patchOrFn === 'function' ? patchOrFn(data) : (patchOrFn || {})
        tx.update(eventRef, { items: finalItems, ...finalPatch })
      })
    } catch (e) {
      // Con una connessione instabile la scrittura può fallire in silenzio:
      // prima l'interfaccia continuava come se fosse andato tutto bene
      // (carrello svuotato, modale chiuso) mentre l'oggetto non era mai stato
      // salvato — ora l'errore va sempre mostrato, e il chiamante può capire
      // che non è andata a buon fine (il throw interrompe l'await a monte).
      setSaveError(t('eventDetail.saveErrorMessage'))
      throw e
    }
    // Propaga solo la struttura (nome, qty, categoria) agli altri eventi della serie,
    // senza copiare lo stato di carico/rientro che è specifico di ogni occorrenza.
    // IMPORTANTE: per ogni sibling si fa un MERGE dentro una sua transazione
    // (aggiorna/aggiunge gli oggetti del template, mantenendo in coda quelli
    // presenti SOLO su quel sibling), non una sovrascrittura totale. Con due
    // admin che lavorano insieme su eventi diversi della stessa serie, una
    // sovrascrittura totale qui cancellava in silenzio gli oggetti appena
    // aggiunti dall'uno mentre l'altro salvava quasi nello stesso istante —
    // il motivo più probabile della "sparizione di oggetti" segnalata.
    // Contropartita accettata: rimuovere un oggetto da UN evento della serie
    // non lo rimuove più automaticamente dagli altri (va tolto occorrenza per
    // occorrenza) — molto meglio di perdere dati a caso.
    if (event.seriesId) {
      const seriesSnap = await getDocs(query(collection(db, 'events'), where('teamId', '==', event.teamId), where('seriesId', '==', event.seriesId)))
      const itemsTemplate = finalItems.map(({ loaded, returned, mancante, pronto, ...rest }) => ({
        ...rest, loaded: false, returned: false, mancante: false, pronto: false
      }))
      const templateIds = new Set(itemsTemplate.map(i => i.id))
      const siblings = seriesSnap.docs.filter(d => d.id !== event.id)
      try {
        await Promise.all(siblings.map(d => {
          const siblingRef = doc(db, 'events', d.id)
          return runTransaction(db, async (tx) => {
            const siblingSnap = await tx.get(siblingRef)
            if (!siblingSnap.exists()) return
            const siblingItems = siblingSnap.data().items || []
            const extras = siblingItems.filter(i => !templateIds.has(i.id))
            // Le righe portano il loro listId: senza la definizione delle
            // liste anche sugli altri eventi della serie resterebbero orfane.
            tx.update(siblingRef, {
              items: [...itemsTemplate, ...extras],
              lists: finalPatch.lists ?? event.lists ?? [],
              mainListName: finalPatch.mainListName ?? event.mainListName ?? '',
            })
          })
        }))
      } catch (e) {
        // Questo evento è già salvato correttamente sopra — se la sola
        // sincronizzazione verso gli altri eventi della serie fallisce, si
        // avvisa ma non si tratta come un fallimento del salvataggio principale.
        setSaveError(t('eventDetail.seriesSyncErrorMessage'))
      }
    }
  }

  // Crea una lista; con moveFromListId sposta lì tutte le righe di quella
  // lista NON ancora caricate (il caso "lista dei mancanti": quello che è già
  // uscito resta dov'è, il resto si separa senza doverlo segnare a mano).
  const createList = async (name, moveFromListId) => {
    const listId = newListId()
    await updateEventItems(
      current => {
        if (!moveFromListId) return current
        const taken = new Set(current.map(i => i.id))
        return current.map(i => (rowListId(i) === moveFromListId && !i.loaded) ? moveRowToList(i, listId, taken) : i)
      },
      // In cima (non in fondo): è la lista appena creata, quella su cui si
      // sta per lavorare — vederla subito evita di dover scorrere tutte le
      // altre per trovarla.
      data => ({ lists: [{ id: listId, name }, ...(data.lists || [])] })
    )
    setListModal(null)
    if (!moveFromListId) setAddTargetList(listId)
  }

  const renameList = async (listId, name) => {
    await updateEventItems(
      current => current,
      data => listId === MAIN_LIST_ID
        ? { mainListName: name }
        : { lists: (data.lists || []).map(l => l.id === listId ? { ...l, name } : l) }
    )
    setListModal(null)
  }

  // La principale non si può più eliminare (solo rinominare, vedi
  // canDelete in renderListBlock) — il bottone non compare per lei, questo
  // guard resta solo come rete di sicurezza.
  const deleteList = async (listId) => {
    if (listId === MAIN_LIST_ID) return
    const ok = await confirm({ title: t('eventDetail.deleteListTitle'), message: t('eventDetail.deleteListMessage'), confirmLabel: t('eventDetail.deleteListLabel'), danger: true })
    if (!ok) return
    await updateEventItems(
      current => current,
      data => ({ lists: (data.lists || []).filter(l => l.id !== listId) })
    )
  }

  // Furgone assegnato a una riga — è struttura del carico (come categoria/qty),
  // non stato di avanzamento: passa da updateEventItems per propagarsi alla serie.
  // `raw` è il value del <select>: 'v:<id>' (flotta), 'e:<id>' (esterno già
  // salvato), '' o '__none__' (nessuno) — vedi anche applyBulkVehicle, stessa
  // convenzione.
  const setItemVehicle = async (itemId, raw) => {
    const vehicleId = raw.startsWith('v:') ? raw.slice(2) : null
    const externalVehicleId = raw.startsWith('e:') ? raw.slice(2) : null
    const externalVehicleName = externalVehicleId ? (externalVehicles.find(v => v.id === externalVehicleId)?.name || '') : null
    const conflict = vehicleId
      ? vehicleConflictEvent(vehicleId, event, otherEvents)
      : externalVehicleId
      ? externalVehicleConflictEvent(externalVehicleId, event, otherEvents)
      : null
    if (conflict) {
      const name = vehicleId ? vehicles.find(x => x.id === vehicleId)?.name : externalVehicleName
      const ok = await confirm({
        title: t('eventDetail.confirmVehicleBusyTitle'),
        message: t('eventDetail.confirmVehicleBusyMessage', { name: name || t('eventDetail.thisVehicle'), eventName: conflict.name }),
        confirmLabel: t('eventDetail.confirmVehicleBusyLabel'),
        danger: true,
      })
      if (!ok) return
    }
    await updateEventItems(current => current.map(i => i.id !== itemId ? i : { ...i, vehicleId, externalVehicleId, externalVehicleName }))
  }

  // Risolve il popup "nuovo furgone esterno" (vedi pendingExternalVehicleFor):
  // crea/riusa il record in externalVehicles, poi applica l'assegnazione
  // esattamente come una scelta normale dal menu — alla riga che l'ha aperto,
  // o se aperto dal bottone in blocco applica subito (sia dal popup telefono
  // sia dal select computer, un tap/applica in meno per entrambi).
  const confirmPendingExternalVehicle = async (name) => {
    const id = await getOrCreateExternalVehicle(teamId, name, user.uid, externalVehicles)
    const target = pendingExternalVehicleFor
    setPendingExternalVehicleFor(null)
    if (target === 'bulk') { setBulkVehicleId(`e:${id}`); await applyBulkVehicle(`e:${id}`) }
    else await setItemVehicle(target, `e:${id}`)
  }

  // Tap semplice: aggiunge/toglie solo quell'oggetto (comportamento di
  // sempre) e sposta l'àncora. Shift+tap (solo computer, serve una
  // tastiera): seleziona l'intero intervallo visivo tra l'àncora e
  // l'oggetto appena toccato, in aggiunta a quanto già selezionato — stesso
  // idioma di file manager/email, àncora ferma finché non si fa un tap
  // semplice altrove. orderedVisibleItemIds riflette l'ordine liste→
  // categoria→riga con cui le righe sono davvero disegnate (vedi sotto).
  const toggleBulkSelect = (itemId, shiftKey) => {
    if (shiftKey && lastBulkClickId) {
      const ids = orderedVisibleItemIds
      const fromIdx = ids.indexOf(lastBulkClickId)
      const toIdx = ids.indexOf(itemId)
      if (fromIdx !== -1 && toIdx !== -1) {
        const [start, end] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
        setBulkSelectedIds(prev => {
          const next = new Set(prev)
          ids.slice(start, end + 1).forEach(id => next.add(id))
          return next
        })
        return
      }
    }
    setLastBulkClickId(itemId)
    setBulkSelectedIds(prev => {
      const next = new Set(prev)
      next.has(itemId) ? next.delete(itemId) : next.add(itemId)
      return next
    })
  }

  const exitSelectMode = () => {
    setSelectMode(false)
    setBulkSelectedIds(new Set())
    setBulkAction(null)
    setBulkVehicleId('')
    setLastBulkClickId(null)
    setMobileMoreOpen(false)
    setShowBulkVehiclePicker(false)
  }

  // Pressione prolungata su una riga (soprattutto da cellulare, vedi
  // useLongPress): entra in selezione con QUELLA riga già scelta, invece di
  // dover risalire al bottone "Seleziona" in alto e poi scendere di nuovo
  // fino all'oggetto per selezionarlo.
  const enterSelectModeWith = (itemId) => {
    setSelectMode(true)
    setLastBulkClickId(itemId)
    setBulkSelectedIds(new Set([itemId]))
  }

  // Applica un furgone a tutti gli oggetti selezionati in un'unica scrittura,
  // invece di un giro di select per ciascuna riga. Stessa convenzione di
  // valori di setItemVehicle ('v:'/'e:'/''/'__none__'). `value` esplicito per
  // il popup telefono (un tap = scelta + applica, niente stato intermedio da
  // aspettare) — senza, usa bulkVehicleId come il select su computer.
  const applyBulkVehicle = async (value) => {
    const chosen = value !== undefined ? value : bulkVehicleId
    if (bulkSelectedIds.size === 0 || !chosen) return
    const vehicleId = chosen.startsWith('v:') ? chosen.slice(2) : null
    const externalVehicleId = chosen.startsWith('e:') ? chosen.slice(2) : null
    const externalVehicleName = externalVehicleId ? (externalVehicles.find(v => v.id === externalVehicleId)?.name || '') : null
    const conflict = vehicleId
      ? vehicleConflictEvent(vehicleId, event, otherEvents)
      : externalVehicleId
      ? externalVehicleConflictEvent(externalVehicleId, event, otherEvents)
      : null
    if (conflict) {
      const name = vehicleId ? vehicles.find(x => x.id === vehicleId)?.name : externalVehicleName
      const ok = await confirm({
        title: t('eventDetail.confirmVehicleBusyTitle'),
        message: t('eventDetail.confirmVehicleBusyMessage', { name: name || t('eventDetail.thisVehicle'), eventName: conflict.name }),
        confirmLabel: t('eventDetail.confirmVehicleBusyLabel'),
        danger: true,
      })
      if (!ok) return
    }
    setBulkBusy(`veh:${chosen}`)
    try {
      await updateEventItems(current => current.map(i => bulkSelectedIds.has(i.id) ? { ...i, vehicleId, externalVehicleId, externalVehicleName } : i))
      setShowBulkVehiclePicker(false)
      exitSelectMode()
    } finally { setBulkBusy(null) }
  }

  // Sposta tutti gli oggetti selezionati in un'altra lista GIÀ ESISTENTE, in
  // un'unica scrittura — stesso schema di applyBulkVehicle sopra, ma su
  // moveRowToList (già gestisce id univoci/itemRef, vedi utils/eventLists.js).
  const applyBulkMove = async (targetListId) => {
    if (bulkSelectedIds.size === 0 || !targetListId) return
    await updateEventItems(current => {
      const taken = new Set(current.map(i => i.id))
      return current.map(i => bulkSelectedIds.has(i.id) ? moveRowToList(i, targetListId, taken) : i)
    })
    exitSelectMode()
  }

  // Variante "lista NUOVA" di applyBulkMove sopra — crea la lista e ci
  // sposta dentro i selezionati in un colpo solo, invece di crearla vuota e
  // doverci spostare gli oggetti con un secondo giro. Richiamata dal popup
  // nome lista (listModal.mode === 'moveSelected').
  const createListAndMoveSelected = async (name) => {
    if (bulkSelectedIds.size === 0) { setListModal(null); return }
    const listId = newListId()
    await updateEventItems(
      current => {
        const taken = new Set(current.map(i => i.id))
        return current.map(i => bulkSelectedIds.has(i.id) ? moveRowToList(i, listId, taken) : i)
      },
      data => ({ lists: [{ id: listId, name }, ...(data.lists || [])] })
    )
    setListModal(null)
    exitSelectMode()
  }

  // Elimina in blocco — stessa logica di removeFromEvent (riga singola) per
  // ogni selezionato: chi è ancora "fuori" (caricato, non rientrato) libera
  // la giacenza prima di sparire dalla lista, altrimenti il magazzino
  // risulterebbe per sempre più scarico di quanto sia davvero.
  const applyBulkDelete = async () => {
    if (bulkSelectedIds.size === 0) return
    const toDelete = eventItems.filter(i => bulkSelectedIds.has(i.id))
    const stillOut = toDelete.filter(i => i.loaded && !i.returned)
    const ok = await confirm({
      title: t('eventDetail.bulkDeleteTitle', { count: toDelete.length }),
      message: stillOut.length > 0 ? t('eventDetail.bulkDeleteMessageWithOut', { count: stillOut.length }) : t('eventDetail.bulkDeleteMessage'),
      confirmLabel: t('eventDetail.bulkDeleteLabel'),
      danger: true,
    })
    if (!ok) return
    setBulkBusy('delete')
    try {
      await updateEventItems(current => current.filter(i => !bulkSelectedIds.has(i.id)))
      for (const item of stillOut) {
        await syncKitAwareInventory({
          catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
          isBundle: item.isBundle, category: item.category, qty: item.qty, sign: 1,
        })
      }
      toDelete.forEach(item => logItemActivity({
        teamId, eventId, eventName: event?.name, itemId: item.id, itemName: item.name,
        catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
        listId: rowListId(item), action: 'removed', profile, userId: user?.uid,
      }))
      exitSelectMode()
    } finally { setBulkBusy(null) }
  }

  // Imposta uno stato ASSOLUTO (non un toggle come lo scanner) su tutti i
  // selezionati insieme — semplificazione voluta per l'uso in blocco: niente
  // verifica "consumabile intatto?" né rientro parziale qui, quelle restano
  // sfumature da gestire singolarmente dallo scanner quando servono. La
  // giacenza si muove solo per le righe il cui "impegno" (caricato e non
  // rientrato) cambia DAVVERO rispetto a prima, non per tutte quelle toccate
  // — stessa idea di sign/delta di syncKitAwareInventory, vedi WorkerScanner.jsx.
  const BULK_STATUS_FLAGS = {
    pending:  { pronto: false, loaded: false, returned: false },
    pronto:   { pronto: true,  loaded: false, returned: false },
    loaded:   { pronto: true,  loaded: true,  returned: false },
    returned: { pronto: true,  loaded: true,  returned: true },
  }
  const applyBulkStatus = async (status) => {
    if (bulkSelectedIds.size === 0) return
    const flags = BULK_STATUS_FLAGS[status]
    // Gli Extra cambiano stato come tutte le righe: non esistono in magazzino, quindi per loro si salta solo la giacenza
    const touched = eventItems.filter(i => bulkSelectedIds.has(i.id) && !i.isExtra)
    await updateEventItems(current => current.map(i => {
      if (!bulkSelectedIds.has(i.id)) return i
      return {
        ...i, ...flags,
        ...(!flags.loaded ? { scannedInstances: { ...(i.scannedInstances || {}), load: [] }, scannedCount: { ...(i.scannedCount || {}), load: 0 } } : {}),
        ...(!flags.returned ? { scannedInstances: { ...(i.scannedInstances || {}), return: [] }, scannedCount: { ...(i.scannedCount || {}), return: 0 } } : {}),
        ...(flags.returned ? { returnedConsumed: false } : {}),
      }
    }))
    for (const row of touched) {
      const wasOut = row.loaded && !row.returned
      const isOut = flags.loaded && !flags.returned
      if (wasOut === isOut) continue
      await syncKitAwareInventory({
        catalogItemId: row.itemRef || row.id, isBundle: row.isBundle, category: row.category,
        qty: row.qty, sign: isOut ? -1 : 1,
      })
    }
    exitSelectMode()
  }

  // Aggiunge al carrello temporaneo (non chiude il modal)
  const toCartRow = (i, qty) => ({ id: i.id, name: i.name, category: i.category, brand: i.brand, model: i.model, location: i.location || '', isKit: i.isKit || false, kitSize: i.kitSize || null, isBundle: i.isBundle||false, components: i.components||null, instances: i.instances||null, totalQty: i.totalQty||null, qty })

  const addToCart = (item, qty) => {
    setCart(prev => {
      const alreadyIn = prev.some(c => c.id === item.id)
      if (alreadyIn) {
        // Aggiorna qty se già nel carrello — non è un nuovo inserimento,
        // quindi non deve far ripartire l'aggiunta automatica dei collegati
        // sotto (altrimenti riaggiungerebbe un collegato appena rimosso a
        // mano ogni volta che si ritocca lo stepper del genitore). I collegati
        // "a ogni oggetto" già aggiunti in automatico seguono invece la nuova
        // quantità del genitore, finché non sono stati modificati a mano.
        return prev.map(c => {
          if (c.id === item.id) return { ...c, qty, ...(c.linkedFrom ? { manualQty: true } : {}) }
          if (c.linkedFrom === item.id && c.linkedPerUnit && !c.manualQty) return { ...c, qty: c.linkedPerUnit * qty }
          return c
        })
      }
      const next = [...prev, toCartRow(item, qty)]
      // Oggetti collegati (vedi utils/linkedItems.js): si aggiungono da soli
      // solo al primo inserimento del genitore — "a ogni oggetto" con qty ×
      // quantità del genitore, "una sola volta" con qty fissa — e solo se non
      // ci sono già (nel carrello, nella lista di destinazione o, per "una
      // sola volta", in qualunque lista dell'evento).
      const additions = linkedAdditionsFor({
        item, parentQty: qty, cartIds: next.map(c => c.id),
        targetListId, eventRows: eventItems, allItems,
      })
      return additions.length
        ? [...next, ...additions.map(a => ({ ...toCartRow(a.catalogItem, a.qty), linkedFrom: item.id, ...(a.perUnit ? { linkedPerUnit: a.perUnit } : {}) }))]
        : next
    })
  }

  const removeFromCart = (itemId) => {
    setCart(prev => prev.filter(c => c.id !== itemId))
  }

  // Conferma e salva tutto il carrello sulla lista evento
  // Ritorna true solo se ha davvero scritto — SaveButton mostra la spunta e
  // chiude solo in quel caso; un errore lanciato (non catturato qui, vedi
  // sotto) fa scuotere il modal invece di lasciarlo lì muto.
  const confirmCart = async () => {
    if (cart.length === 0) return false

    // Disponibilità: controllo "in fase di pianificazione", non sullo stato
    // fisico del magazzino — guarda quanto di ogni oggetto è già impegnato
    // su ALTRI eventi con date sovrapposte (caricato o no), indipendentemente
    // da availableQty. Chi conferma può scegliere se aggiungere comunque la
    // quantità richiesta, ridurla automaticamente a quella davvero libera,
    // o annullare per sistemare a mano.
    const conflicts = []
    for (const c of cart) {
      if (c.isExtra) continue
      const catalogItem = allItems.find(x => x.id === c.id)
      if (!catalogItem) continue
      const maxAvail = (catalogItem.totalQty || 0) - (catalogItem.brokenQty || 0)
      // Oltre ad altri eventi, conta anche lo stesso oggetto già in questo evento — in ALTRE liste e nella lista di
      // destinazione stessa, dove la quantità aggiunta si somma a quella che c'è (itemCommittedElsewhere salta
      // l'evento corrente): non si deve poter superare la giacenza senza avviso.
      const inOtherLists = eventItems
        .filter(e => !e.isExtra && !e.mancante && (e.itemRef || e.id) === c.id)
        .reduce((s, e) => s + (e.qty || 1), 0)
      const committedEvents = [
        ...(inOtherLists > 0 ? [{ id: event.id, name: event.name, qty: inOtherLists }] : []),
        ...itemCommittedElsewhere(c.id, event, otherEvents).events,
      ]
      const committedQty = committedEvents.reduce((s, e) => s + e.qty, 0)
      if (committedQty + c.qty > maxAvail) {
        conflicts.push({
          id: c.id, name: c.name, free: Math.max(0, maxAvail - committedQty),
          firstEventQty: committedEvents[0]?.qty || 0, eventName: committedEvents[0]?.name || '',
          extraCount: committedEvents.length - 1,
        })
      }
    }

    let cartSnapshot = cart
    if (conflicts.length > 0) {
      const single = conflicts.length === 1
      const title = single
        ? t('eventDetail.confirmAvailabilityTitleFor', { name: conflicts[0].name })
        : t('eventDetail.confirmAvailabilityTitle')
      const message = conflicts.slice(0, 4).map(cf => {
        const body = t('eventDetail.availabilityConflictBody', {
          count: cf.firstEventQty, eventName: cf.eventName,
          extra: cf.extraCount > 0 ? t('eventDetail.availabilityConflictMore', { count: cf.extraCount }) : '',
        })
        return single ? body : `${cf.name}\n${body}`
      }).join('\n\n') + (conflicts.length > 4 ? '\n\n' + t('eventDetail.availabilityConflictMoreItems', { count: conflicts.length - 4 }) : '')

      // Due bottoni, non tre. Il sinistro non è mai un vero "non fare
      // niente": toglie SEMPRE dal carrello gli oggetti/quantità non
      // disponibili (così non tocca ritrovarli a mano in mezzo a una lista
      // lunga per poi eliminarli) e prosegue con quello che resta. L'etichetta
      // cambia solo a seconda che ci sia qualcosa di davvero aggiungibile:
      // "Aggiungi solo il disponibile" se almeno un oggetto in conflitto ha
      // margine libero, altrimenti resta "Annulla" (togliere l'unico oggetto
      // possibile equivale comunque ad annullare quella riga). Chi vuole
      // lasciare il carrello intatto e non toccare nulla tocca fuori dal
      // popup o preme Esc — quello resta il vero annulla (resolve false).
      const anyFree = conflicts.some(cf => cf.free > 0)
      const result = await confirm({
        title, message,
        cancelLabel: anyFree ? t('eventDetail.confirmAvailabilityReduceLabel') : t('common.cancel'),
        cancelValue: 'reduce',
        confirmLabel: t('eventDetail.confirmAvailabilityLabel'),
        danger: true,
      })
      if (result === false) return false
      if (result === 'reduce') {
        const reduced = cart
          .map(c => {
            const cf = conflicts.find(x => x.id === c.id)
            return cf ? { ...c, qty: cf.free } : c
          })
          .filter(c => c.qty > 0)
        // Aggiorna subito il carrello vero, non solo lo snapshot locale: se
        // sotto non scriviamo nulla (reduced vuoto) il modal resta aperto e
        // l'oggetto non disponibile deve comunque essere già sparito dalla
        // lista, pronto per cercarne uno alternativo.
        setCart(reduced)
        if (reduced.length === 0) return false
        cartSnapshot = reduced
      }
    }

    // Righe da scrivere calcolate UNA volta qui fuori (non dentro il transform,
    // che una transazione può rieseguire più volte in caso di conflitto) — così
    // l'id usato per la cronologia è garantito lo stesso scritto su Firestore.
    const listStamp = targetListId === MAIN_LIST_ID ? {} : { listId: targetListId }
    // Oggetto già nella lista di destinazione: la quantità scelta si SOMMA a quella della riga esistente (3 + 2 = 5),
    // con le stesse regole della modifica quantità — vedi saveItemEdit: una riga già caricata va scaricata (con
    // conferma), una "pronta" torna da preparare. Lo stesso oggetto in un'altra lista è invece una riga a sé.
    const merges = cartSnapshot
      .filter(c => !c.isExtra)
      .map(c => ({ c, row: targetListItems.find(e => !e.isExtra && (e.id === c.id || e.itemRef === c.id)) }))
      .filter(m => m.row)
    const mergeIds = new Set(merges.map(m => m.c.id))
    const toUnload = merges.filter(({ row }) => row.loaded && !row.returned)
    if (toUnload.length > 0) {
      const ok = await confirm({
        title: t('eventDetail.qtyChangeUnloadTitle'),
        message: toUnload.map(({ c, row }) => t('eventDetail.qtyChangeUnloadMessage', { name: row.name, from: row.qty || 1, to: (row.qty || 1) + c.qty })).join('\n\n'),
        confirmLabel: t('eventDetail.qtyChangeUnloadLabel'),
      })
      if (!ok) return false
    }
    const newRowFor = c => {
      if (c.isExtra) {
        return { id: c.id, name: c.name, qty: c.qty || 1, notes: c.notes || '', category: 'Extra', isExtra: true, loaded: false, returned: false, ...listStamp }
      }
      // Kit: niente baule fisico assegnato in automatico — solo la quantità,
      // come per un oggetto normale. L'admin assegna un baule specifico a
      // mano dalla modifica riga solo se/quando serve davvero tracciarlo.
      const instanceNumbers = null
      return {
        id: listRowId(c.id, targetListId), name: c.name, category: c.category, location: c.location||'',
        ...(targetListId === MAIN_LIST_ID ? {} : { itemRef: c.id }),
        isKit: c.isKit||false, kitSize: c.kitSize||null,
        isBundle: c.isBundle||false, components: c.components||null,
        ...(c.isBundle ? { instanceNumbers } : {}),
        qty: c.qty, loaded: false, returned: false,
        mancante: false,
        ...listStamp,
      }
    }
    const rowsToAdd = cartSnapshot.filter(c => !mergeIds.has(c.id)).map(newRowFor)
    // Piano gratuito: si aggiunge solo fino a riempire lo spazio rimasto
    // nella lista (20 righe), il resto del carrello viene scartato con un
    // avviso invece di sforare il limite in silenzio.
    const headroom = isProPlan(team) ? Infinity : Math.max(0, FREE_LIMITS.itemsPerList - eventItems.length)
    const rowsCapped = rowsToAdd.slice(0, headroom)
    const rowsSkipped = rowsToAdd.length - rowsCapped.length
    if (rowsCapped.length === 0 && rowsSkipped > 0 && merges.length === 0) {
      await promptLimitReached({ confirm, navigate, isAdmin: isOwner, t, message: t('planLimits.itemsPerListMsg', { limit: FREE_LIMITS.itemsPerList }) })
      return false
    }
    // Non catturato qui apposta: updateEventItems mostra già il proprio
    // toast d'errore (saveError), ma l'eccezione deve comunque risalire fino
    // a SaveButton perché faccia scuotere il modal — un doppio segnale
    // (toast + jiggle) invece di un fallimento silenzioso sul bottone.
    let unloadedRows = []
    await updateEventItems(current => {
      unloadedRows = [] // la transazione può rieseguire il transform
      const present = new Set(current.map(i => i.id))
      const merged = current.map(i => {
        const m = merges.find(x => x.row.id === i.id)
        if (!m) return i
        const qty = (i.qty || 1) + m.c.qty
        let updated = { ...i, qty }
        if ((i.instanceNumbers || []).length > 0) {
          const catalogItem = allItems.find(x => x.id === (i.itemRef || i.id))
          updated.instanceNumbers = reconcileInstanceNumbers(ensureInstanceList(catalogItem?.instances, catalogItem?.totalQty ?? qty), i.instanceNumbers, qty)
        }
        if (!i.isExtra && !i.returned) {
          if (i.loaded) {
            unloadedRows.push(i)
            updated = { ...updated, loaded: false, scannedInstances: { ...(updated.scannedInstances || {}), load: [] }, scannedCount: { ...(updated.scannedCount || {}), load: 0 } }
          }
          if (i.pronto) {
            updated = { ...updated, pronto: false, scannedInstances: { ...(updated.scannedInstances || {}), pronto: [] }, scannedCount: { ...(updated.scannedCount || {}), pronto: 0 } }
          }
        }
        return updated
      })
      // la riga da cui si somma è sparita nel frattempo (altro utente): meglio una riga nuova che perdere l'aggiunta
      const orphans = merges.filter(m => !present.has(m.row.id)).map(m => newRowFor(m.c))
      return [...merged, ...orphans, ...rowsCapped]
    })
    // La giacenza torna com'era prima del carico (vecchia quantità); il prossimo carico scalerà quella nuova.
    for (const r of unloadedRows) {
      await syncKitAwareInventory({ catalogItemId: r.itemRef || r.id, isBundle: r.isBundle, category: r.category, qty: r.qty, sign: 1 })
      logItemActivity({ teamId, eventId, eventName: event?.name, itemId: r.id, itemName: r.name, catalogItemId: r.itemRef || r.id, listId: rowListId(r), action: 'unloaded', profile, userId: user?.uid })
    }
    // Incollato: gli oggetti sono nella lista, gli appunti non servono più (subito, prima di registrare
    // la cronologia: se quella fallisse, i pulsanti "Incolla" non devono restare lì).
    if (pastedRef.current) {
      pastedRef.current = false
      const ids = [...merges.map(m => m.row.id), ...rowsCapped.map(r => r.id)]
      setFlashIds(new Set(ids))
      setTimeout(() => setFlashIds(new Set()), 4500)
      // porta in vista la prima riga arrivata (le righe si montano subito dopo la scrittura)
      setTimeout(() => document.querySelector(`[data-row-id="${ids[0]}"]`)?.scrollIntoView({ block:'center', behavior:'smooth' }), 400)
    }
    await Promise.all([...merges.map(m => m.row), ...rowsCapped].map(row => logItemActivity({
      teamId, eventId, eventName: event?.name, itemId: row.id, itemName: row.name,
      catalogItemId: row.isExtra ? null : (row.itemRef || row.id),
      listId: rowListId(row), action: 'added', profile, userId: user?.uid,
    })))
    if (rowsCapped.length > 0 || merges.length > 0) notifyListChanged()
    setCart([])
    setSearch('')
    if (rowsSkipped > 0) {
      await promptLimitReached({ confirm, navigate, isAdmin: isOwner, t, message: t('planLimits.itemsPerListMsg', { limit: FREE_LIMITS.itemsPerList }) })
    }
    return true
  }

  // Copia le righe selezionate negli appunti delle liste.
  const copySelected = () => {
    const rows = eventItems.filter(i => bulkSelectedIds.has(i.id))
    if (rows.length === 0) return
    setClip(writeListClipboard(event, rows))
    setCopyToast(t('eventDetail.copiedToast', { count: rows.length }))
    setTimeout(() => setCopyToast(''), 3500)
    exitSelectMode()
  }

  // Incolla: porta gli oggetti copiati nel carrello della lista scelta e apre l'aggiunta, così
  // si vedono prima di confermare e valgono gli stessi controlli di disponibilità di sempre.
  const pasteClip = (listId) => {
    const data = readListClipboard()
    if (!data) { setClip(null); return }
    const merged = new Map()
    let skipped = 0
    const extras = []
    data.rows.forEach((r, n) => {
      if (r.extra) { extras.push({ id: `extra-${Date.now()}-${n}`, name: r.name, qty: r.qty || 1, notes: r.notes || '', category: 'Extra', isExtra: true }); return }
      const cat = allItems.find(i => i.id === r.id)
      if (!cat) { skipped++; return }
      const prev = merged.get(cat.id)
      merged.set(cat.id, prev ? { ...prev, qty: prev.qty + (r.qty || 1) } : toCartRow(cat, r.qty || 1))
    })
    const rows = [...merged.values(), ...extras]
    if (rows.length === 0) { setCopyToast(t('eventDetail.pasteNothing')); setTimeout(() => setCopyToast(''), 3500); return }
    // Gli appunti si svuotano subito: una volta incollati non servono più (annullando, si ricopia).
    clearListClipboard(); setClip(null)
    if (typeof listId === 'string') setAddTargetList(listId)
    pastedRef.current = true
    setCart(rows)
    setSearch('')
    setShowAddItem(true)
    if (skipped > 0) { setCopyToast(t('eventDetail.pasteSkipped', { count: skipped })); setTimeout(() => setCopyToast(''), 4500) }
  }

  // Aggiorna ad ogni render quello che le scorciatoie da tastiera devono vedere.
  kbRef.current = { selectMode, selectedCount: bulkSelectedIds.size, copySelected, pasteClip, targetListId, showAddItem }

  const openAddModal = (listId) => {
    // Chiamato anche direttamente come onClick (riceve l'evento): solo una
    // stringa vale come id di lista.
    if (typeof listId === 'string') setAddTargetList(listId)
    pastedRef.current = false
    setCart([])
    setSearch('')
    setShowAddItem(true)
  }

  const addToEvent = async (item, qty) => {
    await updateEventItems(current => {
      if (current.some(i => i.id === item.id)) return current
      return [...current, { id: item.id, name: item.name, category: item.category, location: item.location || '', isKit: item.isKit || false, kitSize: item.kitSize || null, qty, loaded: false, returned: false }]
    })
    setShowAddItem(false)
    setSearch('')
  }

  const removeFromEvent = async itemId => {
    const item = eventItems.find(i => i.id === itemId)
    if (item.loaded && !item.returned) {
      if (!(await confirm({ title: t('eventDetail.confirmStillOutTitle'), message: t('eventDetail.confirmStillOutMessage'), confirmLabel: t('eventDetail.confirmStillOutLabel'), danger: true }))) return false
      // Ripristina disponibilità — anche dei componenti se è un kit, che
      // hanno una giacenza propria indipendente dal kit nel suo insieme.
      await syncKitAwareInventory({
        catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
        isBundle: item.isBundle, category: item.category, qty: item.qty, sign: 1,
      })
    }
    await updateEventItems(current => current.filter(i => i.id !== itemId))
    logItemActivity({
      teamId, eventId, eventName: event?.name, itemId, itemName: item.name,
      catalogItemId: item.isExtra ? null : (item.itemRef || item.id),
      listId: rowListId(item), action: 'removed', profile, userId: user?.uid,
    })
    notifyListChanged()
    return true
  }

  // Un articolo già nella lista di destinazione non si può riaggiungere (in
  // un'altra lista sì: è una riga a sé).
  const notInCart = allItems.filter(i =>
    !cart.some(c => c.id === i.id) &&
    !targetListItems.some(e => (e.itemRef || e.id) === i.id)
  )
  // Quanti ce ne sono già nella lista di destinazione, per oggetto
  const inListQty = targetListItems.reduce((map, e) => map.set(e.itemRef || e.id, (map.get(e.itemRef || e.id) || 0) + (e.qty || 1)), new Map())
  // Senza ricerca si vedono solo quelli da aggiungere. Cercando compaiono anche quelli già in lista o già
  // selezionati (di un altro colore), così non sembra che in magazzino non esistano.
  const filtered = (search
    ? allItems.filter(i => !cart.some(c => c.id === i.id) || pickedBeforeSearch.has(i.id))
    : notInCart
  ).filter(i => matchesSearch(search, i.name, i.category, i.brand))
  const changeSearch = value => {
    setSearch(value)
    setPickedBeforeSearch(new Set(cart.map(c => c.id)))
  }

  // Suggerimenti intelligenti: frequenza + co-occorrenza con articoli già in
  // lista/carrello, ma senza "impilare" doppioni della stessa categoria (es.
  // riproporre un secondo sub solo perché il primo è già in lista) — un
  // articolo la cui categoria è già coperta pesa molto meno, e la selezione
  // finale privilegia la copertura di categorie ancora assenti (max 2 per
  // categoria) invece del puro punteggio.
  const currentEventIds = new Set([
    ...eventItems.map(i => i.itemRef || i.id),
    ...cart.map(c => c.id),
  ])
  const currentCategories = new Set(
    [...eventItems, ...cart].map(i => i.category).filter(Boolean)
  )
  const MAX_SUGGESTIONS = 6
  const MAX_PER_CATEGORY = 2
  const suggestions = suggestionMaps
    ? (() => {
        const scored = notInCart
          .filter(item => !dismissedSuggestionIds.has(item.id))
          .map(item => {
            // Uno scarto ripetuto (swipe) smorza il peso della sola frequenza
            // storica — non azzera mai il punteggio: se l'oggetto resta
            // comunque il più coerente con quello che c'è già in lista (alta
            // co-occorrenza), può ripresentarsi lo stesso.
            const dismissDamp = 1 / (1 + (item.suggestionDismissCount || 0) * 0.5)
            const base = (suggestionMaps.freq[item.id] || 0) * dismissDamp
            let coocBonus = 0
            currentEventIds.forEach(cid => { coocBonus += (suggestionMaps.cooc[cid]?.[item.id] || 0) })
            const categoryAlreadyCovered = item.category && currentCategories.has(item.category)
            const score = base * 0.4 + coocBonus * 2 * (categoryAlreadyCovered ? 0.2 : 1)
            return { item, score, category: item.category || 'Altro' }
          })
          .filter(s => s.score > 0)
          .sort((a, b) => b.score - a.score)

        const picked = []
        const perCategoryCount = {}
        for (const s of scored) {
          if (picked.length >= MAX_SUGGESTIONS) break
          const count = perCategoryCount[s.category] || 0
          if (count >= MAX_PER_CATEGORY) continue
          picked.push(s)
          perCategoryCount[s.category] = count + 1
        }
        // Se il tetto per categoria lascia slot vuoti (poche categorie diverse
        // disponibili), completa con i migliori rimasti ignorando il tetto
        if (picked.length < MAX_SUGGESTIONS) {
          for (const s of scored) {
            if (picked.length >= MAX_SUGGESTIONS) break
            if (!picked.includes(s)) picked.push(s)
          }
        }
        return picked.map(s => s.item)
      })()
    : []
  const suggestedIds = new Set(suggestions.map(s => s.id))

  // Swipe su un suggerimento: sparisce subito (libera lo slot per il
  // prossimo migliore) e il contatore sul catalogo persiste per smorzarlo
  // nei prossimi eventi — vedi il dampening sopra in `scored`. Non blocca
  // mai la ricerca manuale, solo il ranking automatico dei suggerimenti.
  const dismissSuggestion = item => {
    setDismissedSuggestionIds(prev => new Set(prev).add(item.id))
    updateDoc(doc(db, 'items', item.id), { suggestionDismissCount: increment(1) }).catch(() => {})
  }

  // Nella lista principale (senza ricerca) nascondi gli articoli già mostrati nei suggerimenti
  const filteredForList = search ? filtered : filtered.filter(i => !suggestedIds.has(i.id))

  const exportPDF = () => {
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]))
    const items = event.items || []
    // Tutta la lista, non solo il già caricato: così si può stampare PRIMA di
    // caricare e usarlo come lista fisica da spuntare in magazzino. Chi è già
    // segnato caricato appare con la spunta piena, per un doppio controllo
    // rispetto a quanto risulta sull'app.
    const list = [...items.filter(i => !i.isExtra), ...items.filter(i => i.isExtra)]
    const totPezzi = list.reduce((s, i) => s + (i.qty || 1), 0)

    const fmt = (d, opt) => d ? new Date(d + 'T12:00:00').toLocaleDateString('it-IT', opt) : ''
    const dateFull = fmt(event.date, { weekday:'long', day:'numeric', month:'long', year:'numeric' })
    const dateEnd  = event.dateEnd && event.dateEnd !== event.date ? ' → ' + fmt(event.dateEnd, { day:'numeric', month:'long', year:'numeric' }) : ''
    const phases = []
    if (event.phases?.montaggio)  phases.push('Montaggio: ' + fmt(event.phases.montaggio, { day:'numeric', month:'long' }))
    if (event.phases?.smontaggio) phases.push('Smontaggio: ' + fmt(event.phases.smontaggio, { day:'numeric', month:'long' }))
    const origin = window.location.origin
    const genDate = new Date().toLocaleDateString('it-IT', { day:'numeric', month:'long', year:'numeric' })
    // Riferimento leggibile del documento — NON una numerazione fiscale
    // progressiva (qui non c'è un registro DDT né dati P.IVA mittente/
    // destinatario): serve solo a poter citare "quel documento" a colpo
    // d'occhio (email, telefonata), non ha valore legale di per sé.
    const docRef = `${(event.date || '').replace(/-/g, '')}-${event.id.slice(0, 5).toUpperCase()}`

    // Righe di una lista, numerate da 1 dentro la lista stessa.
    const renderRows = (listRows) => listRows.map((i, n) => {
      // Contenuto del kit (se presente) risolto dal vivo dal catalogo — con
      // fallback ai componenti congelati sulla riga se il catalogo non è
      // ancora stato caricato — così su carta si vede subito cosa c'è dentro
      // senza dover aprire l'app. Stessa fonte (allItems) già usata dalla
      // riga in lista e dal modal di modifica, non itemDetails (che qui
      // contiene solo posizione/note, non i componenti).
      const catalogItem = allItems.find(ci => ci.id === (i.itemRef || i.id))
      const liveComponents = catalogItem?.components || i.components || null
      const isKit = i.isBundle || (liveComponents && liveComponents.length > 0)
      const num = n + 1

      const mainRow = `<tr>
        <td class="num">${num}</td>
        <td class="art">${esc(i.name)}${i.isExtra ? ' <span class="tag">EXTRA</span>' : ''}${i.eventNote ? `<div class="note">${esc(i.eventNote)}</div>` : ''}</td>
        <td class="qty">${i.qty || 1}</td>
        <td class="chk${i.loaded ? ' checked' : ''}"></td>
      </tr>`

      // Il kit fa da titolo (riga sopra): ogni componente è una riga a sé,
      // numerata come sottovoce (2.1, 2.2...) e con la quantità totale reale
      // (componente × quante unità del kit), esattamente come un oggetto
      // singolo — nessun colore, solo un rientro per leggerla come sottovoce.
      const componentRows = isKit && liveComponents?.length
        ? liveComponents.map((c, ci) =>
            `<tr>
              <td class="num sub">${num}.${ci + 1}</td>
              <td class="art sub">${esc(c.name)}</td>
              <td class="qty">${c.qty * (i.qty || 1)}</td>
              <td class="chk${i.loaded ? ' checked' : ''}"></td>
            </tr>`
          ).join('')
        : ''

      return mainRow + componentRows
    }).join('')

    const tableHead = '<thead><tr><th class="num">#</th><th>Articolo</th><th class="qty">Q.tà</th><th class="chk">✓</th></tr></thead>'
    // Con più liste: una tabella con titolo per ciascuna (quelle vuote si
    // saltano); con una sola resta la tabella unica di sempre.
    const tablesHtml = multiList
      ? eventLists
          .map(l => ({ l, rows: list.filter(i => rowListId(i) === l.id) }))
          .filter(sec => sec.rows.length > 0)
          .map(sec => `<div class="listtitle">${esc(listLabel(sec.l))}<span>${sec.rows.length} voci · ${sec.rows.reduce((n, i) => n + (i.qty || 1), 0)} pezzi</span></div><table>${tableHead}<tbody>${renderRows(sec.rows)}</tbody></table>`)
          .join('')
      : `<table>${tableHead}<tbody>${renderRows(list) || '<tr><td colspan="4" style="text-align:center;color:#9a9a9a;padding:24px;">Nessun articolo nella lista</td></tr>'}</tbody></table>`

    const metaRow = (label, val) => val ? `<div class="mrow"><span class="mlabel">${label}</span><span class="mval">${esc(val)}</span></div>` : ''

    const html = `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Documento di Trasporto – ${esc(event.name)}</title>
    <style>
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; color: #111827; margin: 0; padding: 40px; }
      .head { display:flex; align-items:flex-start; justify-content:space-between; border-bottom: 3px solid #e63946; padding-bottom: 16px; margin-bottom: 6px; }
      .head img { height: 46px; width:auto; }
      .head .org { text-align:right; }
      .head .org .name { font-weight: 800; font-size: 15px; letter-spacing: 0.3px; margin-top: 2px; }
      .head .org .sub  { color: #6b7280; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; }
      .head .docref { text-align:right; margin-top:8px; }
      .head .docref .lbl { color: #9ca3af; font-size: 9px; font-weight:700; letter-spacing:1px; text-transform:uppercase; }
      .head .docref .val { color: #111827; font-size: 13px; font-weight:800; font-variant-numeric: tabular-nums; }
      .doctitle { font-size: 12px; font-weight: 700; color: #e63946; letter-spacing: 2px; text-transform: uppercase; margin: 18px 0 2px; }
      h1 { font-size: 24px; font-weight: 800; margin: 0 0 14px; letter-spacing: -0.4px; }
      .meta { background:#f5f5f3; border:1px solid #e5e7eb; border-radius:10px; padding:12px 16px; margin-bottom:22px; }
      .mrow { display:flex; gap:10px; font-size:13px; padding:3px 0; }
      .mlabel { color:#6b7280; min-width:96px; font-weight:600; }
      .mval { color:#111827; font-weight:600; text-transform: capitalize; }
      .listtitle { display:flex; justify-content:space-between; align-items:baseline; font-size:15px; font-weight:800; margin:22px 0 8px; }
      .listtitle span { color:#6b7280; font-size:11px; font-weight:600; }
      table { width: 100%; border-collapse: collapse; }
      thead th { background: #222c42; color: #fff; padding: 9px 12px; text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.6px; }
      thead th.num { width: 36px; text-align:center; }
      thead th.qty { width: 60px; text-align:center; }
      thead th.chk { width: 44px; text-align:center; }
      tbody td { padding: 9px 12px; border-bottom: 1px solid #e5e7eb; font-size: 13px; vertical-align: top; }
      tbody td.num { text-align:left; color:#9ca3af; font-weight:700; }
      tbody td.art { font-weight: 600; }
      tbody td.qty { text-align:center; font-weight: 800; color:#e63946; }
      tbody td.chk { text-align:center; }
      tbody td.chk::before { content:''; display:inline-block; width:16px; height:16px; border:1.5px solid #9ca3af; border-radius:4px; }
      tbody td.chk.checked::before { content:'✓'; display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; border:1.5px solid #059669; background:#059669; color:#fff; font-size:11px; font-weight:900; border-radius:4px; }
      tbody tr:nth-child(even) { background:#fafafa; }
      .tag { background:#fef3c7; color:#92400e; border-radius:4px; padding:0 5px; font-size:9px; font-weight:800; vertical-align:middle; }
      .note { color:#6b7280; font-size:11px; font-weight:400; margin-top:2px; }
      td.num.sub { color:#9ca3af; font-weight:600; font-size:12px; padding-left:28px; }
      td.art.sub { padding-left: 28px; font-weight:400; color:#374151; }
      .tot { margin-top:12px; text-align:right; font-size:13px; color:#374151; }
      .tot strong { color:#111827; }
      .sign { display:flex; gap:40px; margin-top:54px; }
      .sigbox { flex:1; }
      .sigline { border-top:1px solid #111827; padding-top:6px; font-size:12px; color:#6b7280; font-weight:600; }
      .footer { margin-top:40px; padding-top:12px; border-top:1px solid #e5e7eb; color:#9ca3af; font-size:11px; display:flex; justify-content:space-between; }
      @page { margin: 16mm; }
    </style></head><body>
      <div class="head">
        <img src="${team?.logoUrl || origin + '/logo-default.svg'}" alt="${esc(team?.name || 'Gestione Magazzino')}" onerror="this.style.display='none'" />
        <div>
          <div class="org"><div class="sub">Mittente</div><div class="name">${esc(team?.name || 'Gestione Magazzino')}</div></div>
          <div class="docref"><div class="lbl">Rif. documento</div><div class="val">${esc(docRef)}</div></div>
        </div>
      </div>

      <div class="doctitle">Documento di Trasporto</div>
      <h1>${esc(event.name)}</h1>

      <div class="meta">
        ${metaRow('Data noleggio', dateFull + dateEnd)}
        ${metaRow('Luogo di consegna', event.location)}
        ${phases.length ? metaRow('Fasi', phases.join('  ·  ')) : ''}
        ${metaRow('Colli/articoli', `${list.length} voci · ${totPezzi} pezzi totali`)}
      </div>

      ${tablesHtml}
      <p class="tot">Totale: <strong>${list.length} voci · ${totPezzi} pezzi</strong></p>

      <div class="sign">
        <div class="sigbox"><div class="sigline">Firma Mittente</div></div>
        <div class="sigbox"><div class="sigline">Firma Cliente</div></div>
      </div>

      <div class="footer">
        <span>Documento generato il ${genDate} · Rif. ${esc(docRef)}</span>
        <span>${esc(team?.name || 'Gestione Magazzino')} — Gestione Magazzino</span>
      </div>
    </body></html>`

    const win = window.open('', '_blank')
    win.document.write(html)
    win.document.close()
    win.focus()
    setTimeout(() => win.print(), 250)
  }

  // Ordine dei gruppi: Kit, le categorie della squadra, righe Extra, e Altro per ultimo.
  const CAT_ORDER = ['Kit', ...catNames.filter(n => n !== 'Altro'), 'Extra', 'Altro']
  const filteredEventItems = itemListSearch.trim()
    ? eventItems.filter(i => matchesSearch(itemListSearch, i.name))
    : eventItems
  // Raggruppa le righe di UNA lista per categoria, nell'ordine di CAT_ORDER
  // — unica fonte per sia il rendering (renderGroupedItems) sia l'ordine
  // "visivo" piatto usato dallo shift+click (orderedVisibleItemIds sotto),
  // così i due non possono disallinearsi.
  const groupByCategory = (rows) => {
    const catGrouped = {}
    rows.forEach(item => {
      // Categorie "orfane" finiscono in Altro invece di sparire: un articolo può
      // avere qui la categoria congelata al momento dell'aggiunta all'evento,
      // che non esiste più tra quelle attuali se nel frattempo è stata rinominata
      // nel magazzino (es. vecchia migrazione categorie) — il dato non va perso.
      const rawCat = item.isExtra ? 'Extra' : (item.category || 'Altro')
      const cat = rawCat === 'Kit' || rawCat === 'Extra' ? rawCat : groupOf(rawCat)
      if (!catGrouped[cat]) catGrouped[cat] = []
      catGrouped[cat].push(item)
    })
    const catKeys = CAT_ORDER.filter(c => catGrouped[c])
    return { catGrouped, catKeys }
  }
  // Ordine "visivo" piatto di tutte le righe mostrate ora in tutte le liste
  // visibili (stessa lista→categoria→riga di renderGroupedItems) — serve
  // solo a calcolare l'intervallo di uno shift+click nella selezione multipla.
  const orderedVisibleItemIds = visibleLists.flatMap(l => {
    const rows = filteredEventItems.filter(i => rowListId(i) === l.id)
    const { catGrouped, catKeys } = groupByCategory(rows)
    return catKeys.flatMap(cat => catGrouped[cat].map(item => item.id))
  })
  // Righe di UNA lista raggruppate per categoria (stessa resa di sempre).
  const renderGroupedItems = (rows) => {
    const { catGrouped, catKeys } = groupByCategory(rows)
    const multiCat = catKeys.length > 1
    return catKeys.map(cat => (
      <div key={cat}>
        {multiCat && (
          <div style={{ display:'flex', alignItems:'center', gap:8, padding:'12px 16px 4px' }}>
            <span style={{ fontSize:12 }}>{iconOf(cat)}</span>
            <span style={{ fontSize:10, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.8px' }}>{cat}</span>
            <div style={{ flex:1, height:1, background:'var(--border)' }} />
            <span style={{ fontSize:10, color:'var(--text3)' }}>{catGrouped[cat].length}</span>
          </div>
        )}
        {catGrouped[cat].map(item => (
          <EventItemRow key={item.id} item={item} onRemove={removeFromEvent} onEdit={setEditItem} vehicles={vehicles} externalVehicles={externalVehicles} onSetVehicle={setItemVehicle} onRequestExternalVehicle={() => setPendingExternalVehicleFor(item.id)} bulkMode={selectMode} bulkSelected={bulkSelectedIds.has(item.id)} flash={flashIds.has(item.id)} onBulkToggle={toggleBulkSelect} onLongPressSelect={enterSelectModeWith} location={itemDetails[item.itemRef || item.id]?.location || null} warehouseNotes={itemDetails[item.itemRef || item.id]?.notes || null} allItems={allItems} event={event} otherEvents={otherEvents} />
        ))}
      </div>
    ))
  }
  // Un blocco per lista (intestazione FUORI dalla card, il menu ⋯ non viene
  // tagliato dall'overflow arrotondato).
  const renderListBlock = (l) => {
    const all = eventItems.filter(i => rowListId(i) === l.id)
    const rows = filteredEventItems.filter(i => rowListId(i) === l.id)
    const loadedCount = all.filter(i => i.loaded).length
    const hasUnloaded = all.some(i => !i.loaded)
    const menuOpen = listMenuId === l.id
    const menuBtn = { display:'block', width:'100%', textAlign:'left', padding:'11px 14px', fontSize:13, fontWeight:600, background:'transparent', color:'var(--text)', borderRadius:0 }
    // La principale non si elimina più (si può solo rinominare) — troppo
    // ambiguo dove "vanno" gli oggetti aggiunti di default una volta sparita.
    const canDelete = l.id !== MAIN_LIST_ID && all.length === 0
    // Evento appena creato, nessun oggetto da nessuna parte: stessa
    // schermata guidata di sempre (icona + "tocca +" + scorciatoia
    // template) invece del generico "lista vuota" — solo sulla principale,
    // le altre liste vuote (evento già avviato) restano col messaggio corto.
    const showOnboarding = l.id === MAIN_LIST_ID && eventItems.length === 0
    const collapsed = collapsedLists.has(l.id)
    return (
      <div key={l.id} style={{ margin:'16px 16px 0' }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8 }}>
          {/* Selezione multipla: casella accanto al nome della lista per
              selezionare/deselezionare in un tocco tutti gli oggetti (visibili)
              di questa lista. Stessa casella delle righe; "–" se solo alcuni. */}
          {selectMode && rows.length > 0 && (() => {
            const ids = rows.map(i => i.id)
            const selCount = ids.filter(id => bulkSelectedIds.has(id)).length
            const allSel = selCount === ids.length
            return (
              <button type="button" className="rc-select-checkbox btn-no-anim" role="checkbox" aria-checked={allSel ? true : selCount > 0 ? 'mixed' : false}
                aria-label={t('eventDetail.selectAllListAria', { name: listLabel(l) })}
                onClick={() => setBulkSelectedIds(prev => {
                  const next = new Set(prev)
                  if (allSel) ids.forEach(id => next.delete(id)); else ids.forEach(id => next.add(id))
                  return next
                })}
                style={{
                  width:22, height:22, borderRadius:6, flexShrink:0, position:'relative', zIndex:20, padding:0,
                  border: `2px solid ${selCount > 0 ? 'var(--accent)' : 'var(--border)'}`,
                  background: selCount > 0 ? 'var(--accent)' : 'transparent',
                  display:'flex', alignItems:'center', justifyContent:'center', color:'white', fontSize:14, fontWeight:900, lineHeight:1,
                }}>
                {allSel ? '✓' : selCount > 0 ? '–' : ''}
              </button>
            )
          })()}
          {/* Titolo+conteggio tap-tap: apre/chiude il blocco sotto, invece
              di un bottoncino freccia a parte — tocco più comodo, e lascia
              "+"/"⋯" liberi come bottoni separati. zIndex sopra il velo
              invisibile "chiudi menu" qui sotto (zIndex:19): altrimenti con
              un menu ⋯ aperto il tap qui veniva assorbito solo per
              chiuderlo, senza comunque collassare la lista — ora chiude
              ENTRAMBI in un unico tocco (vedi toggleListCollapsed). */}
          <button className="list-title-btn" onClick={() => toggleListCollapsed(l.id)} aria-expanded={!collapsed}
            style={{ position:'relative', zIndex:20, display:'flex', alignItems:'center', gap:6, flex:1, minWidth:0, background:'transparent', border:'none', padding:'5px 6px', margin:'-5px -6px', borderRadius:8, textAlign:'left' }}>
            <span style={{ color:'var(--text2)', display:'flex', flexShrink:0, transition:'transform 0.2s', transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </span>
            <p style={{ flex:1, minWidth:0, fontWeight:800, fontSize:14, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{listLabel(l)}</p>
            <span style={{ fontSize:12, color:'var(--text2)', flexShrink:0 }}>{t('eventDetail.listCounts', { loaded: loadedCount, total: all.length })}</span>
          </button>
          {/* Sfuma e si disattiva durante la selezione multipla, come il FAB
              in fondo pagina — niente da aggiungere mentre si stanno
              modificando oggetti già in lista (vedi commento sul FAB). */}
          {clip && (
            <button onClick={() => pasteClip(l.id)} aria-label={t('eventDetail.pasteAria', { count: clip.rows.length })} title={`${t('eventDetail.pasteAria', { count: clip.rows.length })} (⌘/Ctrl+V)`}
              style={{ height:30, padding:'0 10px', borderRadius:8, background:'var(--card)', border:'1px dashed var(--accent)', color:'var(--accent)', display:'flex', alignItems:'center', gap:5, flexShrink:0, fontSize:12, fontWeight:800, whiteSpace:'nowrap', opacity: selectMode ? 0.4 : 1, pointerEvents: selectMode ? 'none' : 'auto' }}>
              {t('eventDetail.pasteAction')} · {clip.rows.length}
            </button>
          )}
          <button onClick={() => openAddModal(l.id)} aria-label={t('eventDetail.addToThisListAria', { name: listLabel(l) })}
            style={{ width:30, height:30, borderRadius:8, background:'var(--card)', border:'1px solid var(--border)', color:'var(--accent)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0, opacity: selectMode ? 0 : 1, pointerEvents: selectMode ? 'none' : 'auto', transition:'opacity 0.2s ease' }}>
            <Plus size={15} />
          </button>
          <div style={{ position:'relative', flexShrink:0 }}>
            <button onClick={() => setListMenuId(menuOpen ? null : l.id)} aria-label={t('eventDetail.listMenuAria', { name: listLabel(l) })} aria-expanded={menuOpen}
              style={{ width:30, height:30, borderRadius:8, background:'var(--card)', border:'1px solid var(--border)', color:'var(--text2)', display:'flex', alignItems:'center', justifyContent:'center', fontSize:16, fontWeight:800, lineHeight:1 }}>⋯</button>
            {menuOpen && (
              <>
                <div onClick={() => setListMenuId(null)} style={{ position:'fixed', inset:0, zIndex:19 }} />
                <div className="menu-pop" style={{ position:'absolute', right:0, top:'calc(100% + 4px)', minWidth:230, zIndex:20, background:'var(--card)', border:'1px solid var(--border)', borderRadius:12, boxShadow:'0 8px 28px rgba(0,0,0,0.14)', overflow:'hidden', transformOrigin:'top right' }}>
                  <button style={menuBtn} onClick={() => { setListMenuId(null); setListModal({ mode:'rename', listId:l.id, name:l.name }) }}>{t('eventDetail.renameList')}</button>
                  {hasUnloaded && (
                    <button style={{ ...menuBtn, borderTop:'1px solid var(--border)' }} onClick={() => { setListMenuId(null); setListModal({ mode:'moveUnloaded', listId:l.id, name:'' }) }}>{t('eventDetail.moveUnloadedToNewList')}</button>
                  )}
                  {canDelete && (
                    <button style={{ ...menuBtn, borderTop:'1px solid var(--border)', color:'var(--red)' }} onClick={() => { setListMenuId(null); deleteList(l.id) }}>{t('eventDetail.deleteListLabel')}</button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        {/* Sempre montato (non più if/else): si anima con grid-template-rows
            invece di sparire di scatto — il contenuto si restringe verso il
            titolo appena sopra (transformOrigin:'top'), come se vi si
            raggruppasse dentro, invece di un semplice taglio netto. Stessa
            curva ease-out-espo (niente rimbalzi) dei menu a comparsa sotto. */}
        <div style={{ display:'grid', gridTemplateRows: collapsed ? '0fr' : '1fr', transition:'grid-template-rows 0.3s cubic-bezier(0.16,1,0.3,1)' }}>
          <div style={{ overflow:'hidden', opacity: collapsed ? 0 : 1, transform: collapsed ? 'scale(0.97)' : 'scale(1)', transformOrigin:'top', transition:'opacity 0.22s ease, transform 0.3s cubic-bezier(0.16,1,0.3,1)' }}>
            <div style={{ background:'var(--card)', border:'1px solid var(--border)', borderRadius:'var(--radius)', overflow:'hidden' }}>
              {showOnboarding
                ? <div className="empty-state" style={{ padding:'40px 20px' }}>
                    <p style={{ fontSize:32 }}>📋</p>
                    <h3>{t('eventDetail.emptyListTitle')}</h3>
                    <p>{t('eventDetail.emptyListDescBefore')} <strong style={{ color:'var(--accent)' }}>+</strong> {t('eventDetail.emptyListDescAfter')}</p>
                    {clip && (
                      <button onClick={() => pasteClip(l.id)}
                        style={{ marginTop:14, marginRight: templates.length > 0 ? 8 : 0, padding:'7px 16px', borderRadius:20, background:'transparent', border:'1px dashed var(--accent)', color:'var(--accent)', fontSize:13, fontWeight:800 }}>
                        {t('eventDetail.pasteAction')} · {t('eventDetail.pasteCountItems', { count: clip.rows.length })}
                      </button>
                    )}
                    {templates.length > 0 && (
                      <button
                        onClick={() => setShowTemplatePicker(true)}
                        style={{ marginTop:14, padding:'7px 16px', borderRadius:20, background:'transparent', border:'1px solid rgba(90,82,201,0.35)', color:'#7c6fcd', fontSize:13, fontWeight:700, display:'inline-flex', alignItems:'center', gap:6 }}
                      >
                        {t('eventDetail.useTemplate')}
                      </button>
                    )}
                  </div>
                : all.length === 0
                  ? <p style={{ padding:'22px 20px', textAlign:'center', color:'var(--text2)', fontSize:13 }}>{t('eventDetail.emptyListShort')}</p>
                  : rows.length === 0
                    ? <p style={{ padding:'18px 20px', textAlign:'center', color:'var(--text3)', fontSize:13 }}>{t('eventDetail.noItemsMatchSearch', { query: itemListSearch })}</p>
                    : renderGroupedItems(rows)}
            </div>
          </div>
        </div>
      </div>
    )
  }
  // Riga "etichetta + valore" per il blocco info sotto il nome evento
  // (data/location/preventivo/contatto) — stessa forma per tutte le righe
  // invece di un badge diverso per ognuna, per essere leggibili in un colpo
  // d'occhio. Solo etichetta scritta, senza icona affiancata (ridondante
  // avere entrambe). `href` rende il valore un link (tel:/mailto:).
  const infoRow = (label, value, href) => (
    <div style={{ display:'flex', alignItems:'center', gap:7, fontSize:13.5 }}>
      <span style={{ color:'var(--text2)', fontWeight:700, flexShrink:0 }}>{label}</span>
      {href ? (
        <a href={href} style={{ flex:1, minWidth:0, color:'var(--blue)', fontWeight:700, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{value}</a>
      ) : (
        <span style={{ flex:1, minWidth:0, color:'var(--text)', fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{value}</span>
      )}
    </div>
  )

  // Chi è assegnato a questo evento, unendo le due fonti: i blocchi della
  // timeline "Assegna personale" (orario proprio, anche esterni — vedi
  // utils/externalVehicles.js per lo stesso schema lato furgoni) e il
  // vecchio assignedWorkers per chi è stato assegnato solo da lì. Una
  // persona con più blocchi sullo stesso evento (es. sia sull'evento che su
  // una fase) mostra comunque solo il nome: il dettaglio per data è nel
  // riepilogo (EventSummaryModal), qui basta il colpo d'occhio.
  const peopleBlocksById = {}
  assignmentBlocks.forEach(b => {
    const pid = b.workerId || b.externalWorkerId
    if (!pid) return
    ;(peopleBlocksById[pid] ||= []).push(b)
  })
  const assignedFromBlocks = Object.entries(peopleBlocksById).map(([pid, list]) => {
    const name = list[0].workerId ? workers.find(w => w.id === pid)?.name : list[0].externalWorkerName
    if (!name) return null
    const single = list.length === 1 ? list[0] : null
    // "Orario proprio" di QUEL giorno — l'eventuale orario su misura
    // (event.dayTimes, da StaffTimeline.jsx) prima di quello generale
    // dell'evento, stessa logica di EventSummaryModal.jsx: senza, un blocco
    // che copre esattamente l'orario su misura del giorno mostrerebbe
    // comunque "· HH:MM–HH:MM" come se fosse un orario speciale.
    const dayOverride = single && event.dayTimes?.[single.date]
    const expected = dayOverride?.timeStart && dayOverride?.timeEnd
      ? [dayOverride.timeStart, dayOverride.timeEnd]
      : (single && single.date === event.date && event.allDay === false) ? [event.timeStart, event.timeEnd] : null
    const isFullSpan = single && expected && single.startTime === expected[0] && single.endTime === expected[1]
    return { key: pid, id: pid, name, hours: single && !isFullSpan ? `${single.startTime}–${single.endTime}` : null, kind: list[0].workerId ? 'worker' : 'external' }
  }).filter(Boolean)
  const blockPersonIds = new Set(Object.keys(peopleBlocksById))
  const assignedLegacy = (event.assignedWorkers || [])
    .filter(wid => !blockPersonIds.has(wid))
    .map(wid => workers.find(w => w.id === wid))
    .filter(Boolean)
    .map(w => ({ key: w.id, id: w.id, name: w.name, hours: null, kind: 'worker' }))
  const assignedPeople = [...assignedFromBlocks, ...assignedLegacy]

  // Disassegna: se la persona ha blocchi (nuovo sistema) li cancella tutti —
  // deleteAssignmentBlock tiene da sola assignedWorkers in sync, vedi
  // utils/assignmentBlocks.js — altrimenti (solo vecchio sistema) fa il
  // toggle diretto come prima.
  const unassignPerson = async (person) => {
    const myBlocks = assignmentBlocks.filter(b => b.workerId === person.id || b.externalWorkerId === person.id)
    if (myBlocks.length === 0) {
      if (person.kind === 'worker') await toggleWorkerAssignment(eventRef, event, person.id)
      return
    }
    let remaining = assignmentBlocks
    for (const b of myBlocks) {
      await deleteAssignmentBlock(b, { eventsById: { [event.id]: event }, allBlocks: remaining })
      remaining = remaining.filter(x => x.id !== b.id)
    }
  }

  return (
    <div className="page" style={embedded ? { minHeight: 0, paddingBottom: 96, animation: 'none' } : undefined}>
      {saveError && (
        <div role="alert" style={{ position:'fixed', top:16, left:'50%', transform:'translateX(-50%)', zIndex:999, background:'rgba(40,16,20,0.97)', border:'1.5px solid var(--red)', borderRadius:14, padding:'12px 18px', maxWidth:'90vw', boxShadow:'0 8px 32px rgba(0,0,0,0.35)', display:'flex', alignItems:'center', gap:10 }}>
          <Warn size={16} />
          <p style={{ color:'#fff', fontSize:13, fontWeight:600, lineHeight:1.4 }}>{saveError}</p>
          <button onClick={() => setSaveError('')} aria-label={t('common.close')} style={{ background:'transparent', color:'rgba(255,255,255,0.7)', fontSize:16, fontWeight:700, flexShrink:0, padding:'0 2px' }}>✕</button>
        </div>
      )}
      <div className="rc-page-header" style={{ padding: embedded ? '18px 24px 16px' : '52px 20px 16px' }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', marginBottom:12 }}>
          {embedded ? (
            <div style={{ display:'flex', gap:expanding ? 0 : 8 }}>
              {/* Mentre la colonna si allarga a pagina intera, il ✕ diventa il "← Indietro" della pagina intera e l'icona espandi sparisce */}
              <button onClick={expanding ? undefined : onClose} className="rc-pill-btn" aria-label={expanding ? t('common.back') : t('common.close')} style={{ padding:'9px 14px', fontSize:13 }}>
                <span key={expanding ? 'b' : 'x'} className={expanding ? 'tk-fade' : undefined}>{expanding ? `← ${t('common.back')}` : '✕'}</span>
              </button>
              <button onClick={onOpenFull} className="rc-pill-btn" aria-label={t('eventDetail.fullPage')} title={t('eventDetail.fullPage')} tabIndex={expanding ? -1 : undefined}
                style={{ padding: expanding ? '9px 0' : '9px 14px', fontSize:13, overflow:'hidden', opacity: expanding ? 0 : 1, maxWidth: expanding ? 0 : 60, borderWidth: expanding ? 0 : undefined, transition:'opacity 0.18s ease, max-width 0.3s cubic-bezier(0.16,1,0.3,1), padding 0.3s cubic-bezier(0.16,1,0.3,1)' }}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>
              </button>
            </div>
          ) : (
            <button onClick={() => navigate(-1)} className="rc-pill-btn" style={{ padding:'9px 14px', fontSize:13 }}>← {t('common.back')}</button>
          )}
          {loadListsOn && (
            <div style={{ display:'flex', gap:8 }}>
              <button onClick={exportPDF} className="rc-pill-btn"
                style={{ padding:'9px 13px', fontSize:13, gap:5 }}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>
                {t('eventDetail.pdf')}
              </button>
            <button
              onClick={() => navigate(`/events/${id}/scan`)}
              className="btn-no-anim" style={{ background:'#e63946', border:'none', color:'#fff', borderRadius:10, padding:'9px 14px', fontSize:13, fontWeight:800, display:'flex', alignItems:'center', gap:6 }}
            >
              <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M1 1h4v4H1zm14 0h4v4h-4zM1 15h4v4H1zM5 5h2V1h2v4h2V1h2v4h2V1h4v4h-2v2h2v2h-4V9h-2v4h2v2h-2v2h-2v-2H9v4H7v-4H5V9H3V7H1V5h2V3h2v2zm4 4H7V7h2v2zm8 8h-2v2h2v-2zm2-2h2v2h-2v-2zm2-2h-2v-2h2v2zm-4 0h-2v-2h2v2z"/></svg>
              {t('eventDetail.startLoading')}
            </button>
            </div>
          )}
        </div>

        {/* Nome evento + badge installazione + tasto ℹ️ note */}
        <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:10 }}>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', marginBottom:4 }}>
              <h1 style={{ fontSize:24, fontWeight:800 }}>{event.name}</h1>
              {event.type === 'installation' && (
                <span style={{ background:'rgba(90,82,201,0.15)', color:'#7c6fcd', border:'1px solid rgba(90,82,201,0.3)', borderRadius:8, padding:'2px 10px', fontSize:11, fontWeight:800, flexShrink:0 }}>INSTALLAZIONE</span>
              )}
            </div>
            {/* Blocco info: stessa forma etichetta+valore per data, location,
                preventivo e contatto — una lista leggibile invece di badge
                diversi per ogni informazione. Telefono ed email sono link
                diretti (tel:/mailto:) per chiamare o scrivere senza dover
                copiare il numero. */}
            <div style={{ display:'flex', flexDirection:'column', gap:5, marginTop:4 }}>
              {infoRow(t('eventDetail.dateFieldLabel'),
                (event.dateEnd && event.dateEnd !== event.date
                  ? t('workerCalendar.dateRange', {
                      start: formatDate(event.date+'T12:00:00', { day:'numeric', month:'long' }, i18n.language),
                      end: formatDate(event.dateEnd+'T12:00:00', { day:'numeric', month:'long', year:'numeric' }, i18n.language),
                    })
                  : `${formatDate(event.date+'T12:00:00', { weekday:'long', day:'numeric', month:'long', year:'numeric' }, i18n.language)}${event.date === today ? ` · ${t('calendar.today').toUpperCase()}` : ''}`
                ) + (!event.allDay && (event.timeStart || event.timeEnd) ? ` · ${[event.timeStart, event.timeEnd].filter(Boolean).join('–')}` : '')
              )}
              {/* Orari su misura per singoli giorni (impostati da "Assegna
                  personale" su un evento multi-giorno, vedi
                  StaffTimeline.jsx/StaffAssignPanel.jsx) — un evento di
                  più giorni non ha un unico orario valido per tutti, qui si
                  vede a colpo d'occhio quali giorni ne hanno uno diverso. */}
              {event.dayTimes && Object.keys(event.dayTimes).length > 0 && (
                <div style={{ display:'flex', flexWrap:'wrap', gap:'3px 10px', marginLeft:16 }}>
                  {Object.entries(event.dayTimes)
                    .filter(([, v]) => v?.timeStart && v?.timeEnd)
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([d, v]) => (
                      <span key={d} style={{ fontSize:12.5, color:'var(--text2)', fontWeight:600 }}>
                        {formatDate(d+'T12:00:00', { day:'numeric', month:'short' }, i18n.language)}: {v.timeStart}–{v.timeEnd}
                      </span>
                    ))}
                </div>
              )}
              {event.location && infoRow(t('calendar.locationLabel'), event.location)}
              {event.quoteRef && infoRow(t('eventDetail.quoteFieldLabel'), event.quoteRef)}
              {event.eventManager?.name && infoRow(t('eventDetail.contactFieldLabel'), event.eventManager.name)}
              {event.eventManager?.phone && infoRow(t('eventDetail.phoneFieldLabel'), event.eventManager.phone, `tel:${event.eventManager.phone}`)}
              {event.eventManager?.email && infoRow(t('eventDetail.emailFieldLabel'), event.eventManager.email, `mailto:${event.eventManager.email}`)}
            </div>
            {event.phases && ['montaggio','smontaggio'].some(k => event.phases[k]) && (
              <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginTop:8 }}>
                {[
                  { key:'montaggio',  label:t('calendar.legendAssembly'),    color:'#2563eb', bg:'var(--c-blue-bg)' },
                  { key:'smontaggio', label:t('calendar.legendDisassembly'), color:'#ea580c', bg:'var(--c-orange-bg)' },
                ].filter(p => event.phases[p.key]).map(p => {
                  const isToday = event.phases[p.key] === today
                  return (
                    <span key={p.key} style={{ display:'inline-flex', alignItems:'center', gap:5, background: isToday ? p.color : p.bg, color: isToday ? 'white' : p.color, borderRadius:8, padding:'4px 10px', fontSize:11, fontWeight:800, border: isToday ? 'none' : `1px solid ${p.color}33` }}>
                      {p.label} · {formatDate(event.phases[p.key]+'T12:00:00', {weekday:'short',day:'numeric',month:'short'}, i18n.language)}
                      {isToday && ` · ${t('calendar.today').toUpperCase()}`}
                    </span>
                  )
                })}
              </div>
            )}
            {/* Worker assegnati — dal vecchio assignedWorkers e/o dai blocchi
                della timeline "Assegna personale" (con orario, se diverso da
                quello dell'intero evento), vedi assignedPeople sopra. */}
            <div style={{ display:'flex', alignItems:'center', gap:6, flexWrap:'wrap', marginTop:8 }}>
              {/* Persone assegnate: cerchietti con le iniziali (anello rosso se
                  assente quel giorno), nome e orario al passaggio del mouse. Si
                  gestiscono da "Assegna". */}
              {assignedPeople.map(p => {
                const unavail = p.kind === 'worker' ? isWorkerUnavailable(p.id, event, unavailability) : false
                const ini = (p.name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()
                return (
                  <span key={p.key} title={`${p.name}${p.hours ? ` · ${p.hours}` : ''}`}
                    style={{ width:28, height:28, borderRadius:'50%', background: personColor(p.id || p.name), color:'#fff', fontSize:10.5, fontWeight:800, display:'inline-flex', alignItems:'center', justifyContent:'center', flexShrink:0, boxShadow: unavail ? '0 0 0 2px var(--c-surface), 0 0 0 4px #e63946' : 'none' }}>
                    {ini}
                  </span>
                )
              })}
              {/* Scorciatoia alla timeline "Assegna personale" (Calendar.jsx),
                  già pronta su questo evento — niente più un modal proprio
                  qui: gli orari (e gli esterni) vivono solo lì, un posto solo
                  da mantenere invece di due sistemi paralleli. */}
              <button
                onClick={() => (isMobile ? setShowAssignSheet(true) : navigate('/calendar', { state: { assignEventId: event.id, assignDate: event.date } }))}
                className="btn-no-anim" style={{ display:'inline-flex', alignItems:'center', gap:5, background:'var(--c-fill)', border:'none', borderRadius:20, padding:'6px 13px', fontSize:12, fontWeight:700, color:'var(--c-ink2)' }}
              >
                {t('eventDetail.assign')}
              </button>
              {/* Interruttore "Montato" (solo admin): l'evento è stato allestito in sede. Sta qui, non tra Pronto/Caricato/
                  Rientrato, perché non fa parte del lavoro in magazzino né dell'inventario. */}
              {profile?.role === 'admin' && (
                <button type="button" aria-pressed={!!event.assembled} title={t('eventDetail.assembledHint')}
                  onClick={async () => {
                    try { await updateDoc(eventRef, { assembled: !event.assembled, assembledAt: event.assembled ? null : serverTimestamp() }) }
                    catch (e) { console.error('[assembled]', e); setSaveError(t('eventDetail.saveErrorMessage')) }
                  }}
                  className="btn-no-anim" style={{ display:'inline-flex', alignItems:'center', gap:5, background: event.assembled ? 'var(--c-t-green)' : 'var(--c-fill)', border:'none', borderRadius:20, padding:'6px 13px', fontSize:12, fontWeight:700, color: event.assembled ? 'var(--c-green)' : 'var(--c-ink2)' }}>
                  {event.assembled && <Check size={13} />}
                  {t('eventDetail.assembled')}
                </button>
              )}
            </div>
          </div>
          {event.notes && (
            <button
              onClick={() => setShowEventNotes(v => !v)}
              aria-label={t('eventDetail.eventNotesToggleAria')}
              aria-pressed={showEventNotes}
              style={{
                flexShrink:0, width:30, height:30, borderRadius:'50%', marginTop:4,
                background: showEventNotes ? '#1a1a1a' : 'var(--c-fill)',
                border:'none',
                color: showEventNotes ? 'white' : 'var(--c-ink2)',
                fontWeight:900, fontSize:14,
                display:'flex', alignItems:'center', justifyContent:'center',
              }}
            >
              {showEventNotes ? '✕' : 'i'}
            </button>
          )}
        </div>

        {/* Pannello note espandibile - scorre sotto il titolo, non copre tutto */}
        {showEventNotes && event.notes && (
          <div style={{
            marginTop:12, padding:'12px 14px',
            background:'rgba(79,195,247,0.07)',
            border:'1px solid rgba(79,195,247,0.2)',
            borderRadius:10,
            maxHeight:160, overflowY:'auto',
          }}>
            <p style={{ color:'var(--text)', fontSize:14, lineHeight:1.7, whiteSpace:'pre-wrap' }}>{event.notes}</p>
          </div>
        )}
      </div>

      {event.fromArchive && (
        <div style={{ padding:'10px 16px', background:'rgba(79,195,247,0.08)', borderBottom:'1px solid rgba(79,195,247,0.2)' }}>
          <p style={{ color:'var(--blue)', fontSize:13, fontWeight:700 }}>{t('eventDetail.createdFromTemplate')}</p>
        </div>
      )}
      <div style={{ padding:'16px', background:'var(--bg2)', borderBottom:'1px solid var(--border)' }}>
        <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr 1fr', gap:8, marginBottom:12 }}>
          <div style={{ background:'var(--card)', border:'1px solid var(--border)', borderRadius:'var(--radius)', padding:'10px' }}>
            <p style={{ color:'var(--text2)', fontSize:11.5, marginBottom:4 }}>{t('eventDetail.preparedStat')}</p>
            <p style={{ fontWeight:800, fontSize:19, color: total > 0 && prepared === total ? 'var(--green)' : '#059669' }}>{prepared}<span style={{ color:'var(--text2)', fontSize:13, fontWeight:400 }}>/{total}</span></p>
          </div>
          <div style={{ background:'var(--card)', border:'1px solid var(--border)', borderRadius:'var(--radius)', padding:'10px' }}>
            <p style={{ color:'var(--text2)', fontSize:11.5, marginBottom:4 }}>{t('eventDetail.loadedStat')}</p>
            <p style={{ fontWeight:800, fontSize:19, color: total > 0 && loaded === total ? 'var(--green)' : 'var(--accent2)' }}>{loaded}<span style={{ color:'var(--text2)', fontSize:13, fontWeight:400 }}>/{total}</span></p>
          </div>
          <div style={{ background:'var(--card)', border:'1px solid var(--border)', borderRadius:'var(--radius)', padding:'10px' }}>
            <p style={{ color:'var(--text2)', fontSize:11.5, marginBottom:4 }}>{t('eventDetail.returnedStat')}</p>
            <p style={{ fontWeight:800, fontSize:19, color: total > 0 && returned === total ? 'var(--green)' : 'var(--text2)' }}>{returned}<span style={{ color:'var(--text2)', fontSize:13, fontWeight:400 }}>/{total}</span></p>
          </div>
        </div>
        {total > 0 && (
          <div style={{ background:'var(--card2)', borderRadius:4, height:6, overflow:'hidden' }}>
            <div style={{ background: returned === total ? 'var(--green)' : 'var(--accent2)', height:'100%', width:'100%', borderRadius:4, transformOrigin:'left', transition:'transform 0.4s ease', transform:`scaleX(${Math.max(loaded,returned)/total})` }} />
          </div>
        )}
        {returned === total && total > 0 && <p style={{ color:'var(--green)', fontSize:13, marginTop:8, fontWeight:700 }}>{t('eventDetail.allReturned')}</p>}
        {mancanti > 0 && (
          <div style={{ marginTop:10, padding:'8px 12px', background:'rgba(234,88,12,0.08)', border:'1px solid rgba(234,88,12,0.25)', borderRadius:10, display:'flex', alignItems:'center', gap:8 }}>
            <span style={{ fontSize:16 }}>⚠️</span>
            <p style={{ color:'#ea580c', fontSize:13, fontWeight:700 }}>{t('eventDetail.missingItems', { count: mancanti })}</p>
          </div>
        )}

        {/* Bottone chiudi installazione (lato admin — EventDetail.jsx è la
            pagina evento SOLO admin; i magazzinieri su /events/:id vedono
            invece WorkerScanner.jsx, che ha la sua stessa versione più sotto). */}
        {event.type === 'installation' && (
          <button
            onClick={() => setShowCloseInstallModal(true)}
            style={{ width:'100%', marginTop:12, padding:'13px', borderRadius:12,
              background:'rgba(90,82,201,0.12)', border:'1px solid rgba(90,82,201,0.3)',
              color:'#7c6fcd', fontWeight:700, fontSize:14,
              display:'flex', alignItems:'center', justifyContent:'center', gap:8
            }}
          >
            {t('eventDetail.closeInstallation')}
          </button>
        )}
      </div>

      <CloseInstallationModal
        open={showCloseInstallModal}
        onClose={() => { setShowCloseInstallModal(false); if (embedded) onClose?.(); else navigate('/events') }}
        message={t('eventDetail.confirmCloseInstallationMessage')}
        onConfirm={async () => { await closeInstallationEvent(id, eventItems); return true }}
      />

      {/* Contenuti Brasserie — solo se un organizzatore ha configurato una settimana per questa data */}
      {brasserieWeek && (
        <div style={{ margin:'12px 16px 0', background:'var(--card)', border:'1px solid rgba(155,89,224,0.3)', borderRadius:'var(--radius)', padding:'14px 16px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:10 }}>
            <p style={{ fontWeight:700, fontSize:14, display:'flex', alignItems:'center', gap:6 }}>{t('eventDetail.brasserieContent')}</p>
            <span className="badge" style={{
              background: brasserieWeek.status === 'published' ? 'rgba(105,240,174,0.15)' : 'rgba(245,166,35,0.15)',
              color: brasserieWeek.status === 'published' ? 'var(--green)' : 'var(--accent2)',
            }}>
              {brasserieWeek.status === 'published' ? t('eventDetail.published') : t('eventDetail.draft')}
            </span>
          </div>
          <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom:12 }}>
            <div style={{ display:'flex', justifyContent:'space-between', fontSize:13 }}>
              <span style={{ color:'var(--text2)' }}>{t('eventDetail.artists')}</span>
              <span style={{ fontWeight:700, color: brasserieArtistiFilled === brasserieArtistiSlots.length && brasserieArtistiSlots.length > 0 ? 'var(--green)' : 'var(--text)' }}>{brasserieArtistiFilled}/{brasserieArtistiSlots.length}</span>
            </div>
            <div style={{ display:'flex', justifyContent:'space-between', fontSize:13 }}>
              <span style={{ color:'var(--text2)' }}>{t('eventDetail.foodStand')}</span>
              <span style={{ fontWeight:700, color: brasserieFood?.logoUrl ? 'var(--green)' : 'var(--red)' }}>{brasserieFood?.logoUrl ? '✓' : '✗'}</span>
            </div>
            <div style={{ display:'flex', justifyContent:'space-between', fontSize:13 }}>
              <span style={{ color:'var(--text2)' }}>{t('eventDetail.preShowDj')}</span>
              <span style={{ fontWeight:700, color: brasserieDj?.logoUrl ? 'var(--green)' : 'var(--red)' }}>{brasserieDj?.logoUrl ? '✓' : '✗'}</span>
            </div>
            <div style={{ display:'flex', justifyContent:'space-between', fontSize:13 }}>
              <span style={{ color:'var(--text2)' }}>{t('eventDetail.nextGraphic')}</span>
              <span style={{ fontWeight:700, color: brasserieNextList.length > 0 ? 'var(--green)' : 'var(--red)' }}>
                {brasserieNextList.length > 1 ? `✓ ×${brasserieNextList.length}` : brasserieNextList.length === 1 ? '✓' : '✗'}
              </span>
            </div>
            {brasserieExtraSponsors.length > 0 && (
              <div style={{ display:'flex', justifyContent:'space-between', fontSize:13 }}>
                <span style={{ color:'var(--text2)' }}>{t('eventDetail.extraSponsors')}</span>
                <span style={{ fontWeight:700, color: brasserieExtraSponsors.every(s => s.logoUrl) ? 'var(--green)' : 'var(--accent2)' }}>
                  {brasserieExtraSponsors.filter(s => s.logoUrl).length}/{brasserieExtraSponsors.length}
                </span>
              </div>
            )}
          </div>
          <button onClick={downloadBrasserieZip} disabled={zipping} className="btn btn-secondary btn-full" style={{ display:'inline-flex', alignItems:'center', justifyContent:'center', gap:7 }}>
            {zipping ? t('eventDetail.preparingZip') : t('eventDetail.downloadLogosZip')}
          </button>
          {zipError && (
            <p style={{ color:'var(--red)', fontSize:12, marginTop:8, lineHeight:1.5 }}>{zipError}</p>
          )}
        </div>
      )}

      {/* Contenuti organizzatore evento (generico) — collegato per id reale, non per data */}
      {organizerContent?.items?.length > 0 && (
        <div style={{ margin:'12px 16px 0', background:'var(--card)', border:'1px solid rgba(22,160,133,0.3)', borderRadius:'var(--radius)', padding:'14px 16px' }}>
          <p style={{ fontWeight:700, fontSize:14, marginBottom:10 }}>{t('eventDetail.organizerContent')}</p>
          {organizerContent.items.map(item => (
            <div key={item.id} style={{ display:'flex', justifyContent:'space-between', alignItems:'center', background:'var(--bg3)', borderRadius:10, padding:'10px 12px', marginBottom:8 }}>
              <div style={{ minWidth:0, marginRight:10 }}>
                <p style={{ fontSize:13, fontWeight:600, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{item.fileName}</p>
                <p style={{ fontSize:11, color:'var(--text2)', marginTop:1 }}>{ORGANIZER_CATEGORY_LABELS[item.category] || item.category}</p>
              </div>
              <a href={item.url} download={item.fileName} target="_blank" rel="noopener noreferrer" className="btn btn-secondary" style={{ padding:'8px 14px', fontSize:12, flexShrink:0 }}>{t('eventDetail.download')}</a>
            </div>
          ))}
        </div>
      )}

      {/* Sezione liste di carico — nascosta se il modulo è disattivato per
          questa squadra (Impostazioni → Moduli); nome/data/luogo/note
          dell'evento sopra restano visibili in ogni caso. */}
      {loadListsOn && <>
      {/* Ricerca oggetti + selezione multipla */}
      {eventItems.length > 0 && (() => {
        // Senza oggetti selezionati le azioni sono spente (grigie, trasparenti, non cliccabili) e
        // si accendono con una breve dissolvenza non appena se ne sceglie uno.
        const hasSel = bulkSelectedIds.size > 0
        const chipStyle = (active, danger) => ({
          opacity: hasSel ? 1 : 0.35, pointerEvents: hasSel ? 'auto' : 'none', transition:'opacity 0.2s ease, background 0.2s ease, color 0.2s ease',
          flexShrink:0, whiteSpace:'nowrap', padding:'8px 14px', borderRadius:20, fontSize:13, fontWeight:700,
          background: active ? 'var(--accent)' : danger ? 'rgba(220,38,38,0.08)' : 'var(--card2)',
          color: active ? '#fff' : danger ? 'var(--red)' : 'var(--text2)',
          border: `1px solid ${active ? 'var(--accent)' : danger ? 'rgba(220,38,38,0.25)' : 'var(--border)'}`,
        })
        // Liste dove spostare i selezionati: tutte tranne quelle che li contengono già tutti.
        const selectedRows = eventItems.filter(i => bulkSelectedIds.has(i.id))
        const moveTargets = eventLists.filter(l => !selectedRows.every(r => rowListId(r) === l.id))
        // Chip del pannello furgoni (computer): stessa forma dei bottoni stato,
        // un tap sceglie E applica a tutti i selezionati.
        const bulkBigBtn = { flex:'0 1 auto', minHeight:40, padding:'8px 18px', borderRadius:12, fontSize:13.5, fontWeight:700, display:'inline-flex', alignItems:'center', justifyContent:'center' }
        const vehicleChipStyle = { ...bulkBigBtn, flex:'0 1 auto', whiteSpace:'nowrap', background:'var(--card2)', color:'var(--text)', border:'1px solid var(--border)' }
        // Chip delle azioni — stessa fila su telefono e computer, solo la
        // cornice che la contiene cambia posizione (vedi sotto). "Elimina"
        // chiede conferma da sé (confirm()), non serve un pannello; "Nuova
        // lista" apre il popup nome lista già usato per crearne una.
        const actionChips = (
          <div style={{ display:'flex', gap:6, overflowX:'auto', WebkitOverflowScrolling:'touch', paddingBottom:2 }}>
            <span style={{ fontSize:12, fontWeight:700, color:'var(--text2)', flexShrink:0, alignSelf:'center', paddingRight:2 }}>{t('eventDetail.bulkSelectedCount', { count: bulkSelectedIds.size })}</span>
            <button disabled={!hasSel} onClick={() => setBulkAction(a => a === 'vehicle' ? null : 'vehicle')} aria-pressed={bulkAction === 'vehicle'} style={chipStyle(bulkAction === 'vehicle')}>{t('eventDetail.assignVehicleToMultiple')}</button>
            <button disabled={!hasSel} onClick={() => { if (moveTargets.length === 0) setListModal({ mode:'moveSelected', name:'' }); else setBulkAction(a => a === 'move' ? null : 'move') }} aria-pressed={bulkAction === 'move'} style={chipStyle(bulkAction === 'move')}>{t('eventDetail.moveToList')}</button>
            <button disabled={!hasSel} onClick={copySelected} title="⌘/Ctrl+C" style={chipStyle(false)}>{t('eventDetail.copyAction')}</button>
            <button disabled={!hasSel} onClick={() => setBulkAction(a => a === 'status' ? null : 'status')} aria-pressed={bulkAction === 'status'} style={chipStyle(bulkAction === 'status')}>{t('eventDetail.bulkStatusAction')}</button>
            <button disabled={!hasSel} onClick={() => setPowerOpen(true)} style={chipStyle(false)}>{t('powerPatch.chip')}</button>
            <PendingButton disabled={!hasSel} onClick={applyBulkDelete} busy={bulkBusy === 'delete'} style={chipStyle(false, true)}>{t('eventDetail.bulkDeleteAction')}</PendingButton>
          </div>
        )
        // "Sposta in lista": le altre liste dell'evento (quelle dove i selezionati non sono già tutti)
        // più "Nuova lista" con gli oggetti scelti. Un tap su una lista sposta subito.
        const moveOptions = (rowStyle) => (
          <>
            {moveTargets.map(l => (
              <PendingButton key={l.id} onClick={() => applyBulkMove(l.id)} style={rowStyle}>{listLabel(l)}</PendingButton>
            ))}
            <button onClick={() => { setBulkAction(null); setMobileMoreOpen(false); setListModal({ mode:'moveSelected', name:'' }) }} style={{ ...rowStyle, border:'1.5px dashed var(--accent)', background:'transparent', color:'var(--accent)' }}>+ {t('eventDetail.moveToListNew')}</button>
          </>
        )
        // Pannello completo per il computer: select furgone inline (niente
        // popup lì, c'è spazio) + sposta lista + i 4 bottoni stato affiancati.
        const actionPanel = bulkAction && (
          <div>
            {bulkAction === 'vehicle' && (
              <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                {vehicles.filter(v => v.active !== false).map(v => {
                  const conflict = vehicleConflictEvent(v.id, event, otherEvents)
                  return (
                    <PendingButton key={v.id} onClick={() => applyBulkVehicle(`v:${v.id}`)} busy={bulkBusy === `veh:v:${v.id}`} style={vehicleChipStyle}>
                      {v.emoji ? v.emoji + ' ' : ''}{v.name}
                      {conflict && <span style={{ fontWeight:600, fontSize:11.5, color:'#ea580c', marginLeft:6 }}>{t('eventDetail.vehicleBusySuffix', { eventName: conflict.name })}</span>}
                    </PendingButton>
                  )
                })}
                {externalVehicles.map(v => {
                  const conflict = externalVehicleConflictEvent(v.id, event, otherEvents)
                  return (
                    <PendingButton key={v.id} onClick={() => applyBulkVehicle(`e:${v.id}`)} busy={bulkBusy === `veh:e:${v.id}`} style={vehicleChipStyle}>
                      🚐 {v.name}
                      {conflict && <span style={{ fontWeight:600, fontSize:11.5, color:'#ea580c', marginLeft:6 }}>{t('eventDetail.vehicleBusySuffix', { eventName: conflict.name })}</span>}
                    </PendingButton>
                  )
                })}
                <button onClick={() => setPendingExternalVehicleFor('bulk')}
                  style={{ ...vehicleChipStyle, background:'transparent', border:'1.5px dashed var(--accent)', color:'var(--accent)' }}>
                  + {t('eventDetail.externalShort')}
                </button>
                <PendingButton onClick={() => applyBulkVehicle('__none__')} busy={bulkBusy === 'veh:__none__'}
                  style={{ ...vehicleChipStyle, background:'transparent', color:'var(--text2)' }}>
                  {t('eventDetail.noVehicleRemove')}
                </PendingButton>
              </div>
            )}
            {bulkAction === 'move' && <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>{moveOptions(vehicleChipStyle)}</div>}
            {bulkAction === 'status' && (
              <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                <PendingButton onClick={() => applyBulkStatus('pending')} className="btn btn-secondary" style={bulkBigBtn}>{t('eventDetail.statusPending')}</PendingButton>
                <PendingButton onClick={() => applyBulkStatus('pronto')} className="btn btn-secondary" style={bulkBigBtn}>{t('eventDetail.statusActionReady')}</PendingButton>
                <PendingButton onClick={() => applyBulkStatus('loaded')} className="btn btn-secondary" style={bulkBigBtn}>{t('eventDetail.loadedButton')}</PendingButton>
                <PendingButton onClick={() => applyBulkStatus('returned')} className="btn btn-secondary" style={bulkBigBtn}>{t('eventDetail.returnedButton')}</PendingButton>
              </div>
            )}
          </div>
        )
        // "⋯" su telefono: se un pannello è già aperto lo richiude e torna
        // all'elenco delle azioni, invece di sommare i due (comportamento
        // "indietro"), altrimenti apre/chiude semplicemente l'elenco.
        const toggleMobileMore = () => {
          if (bulkAction) { setBulkAction(null); setMobileMoreOpen(true) }
          else setMobileMoreOpen(o => !o)
        }
        // Pillola flottante, non più riga a tutta larghezza su sfondo
        // bianco — ogni voce si allarga solo quanto serve al suo testo.
        // Riusata anche per i 4 bottoni stato su telefono (sempre in
        // verticale lì, mai affiancati come sul computer).
        const menuRowStyle = { display:'flex', alignItems:'center', whiteSpace:'nowrap', minHeight:48, padding:'13px 20px', borderRadius:24, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:15, fontWeight:700, boxShadow:'0 4px 14px rgba(0,0,0,0.10)' }
        // Elenco verticale delle azioni diverse da "Elimina" (che resta
        // sempre a vista sulla barra) — una voce per azione, si chiude da
        // sola non appena ne scegli una. Allineate a destra, niente pannello
        // comune dietro. "Assegna furgone" apre direttamente il popup a
        // elenco (vedi showBulkVehiclePicker), non il pannello col select.
        const mobileMoreMenu = (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:6 }}>
            <button onClick={() => { setMobileMoreOpen(false); setShowBulkVehiclePicker(true) }} style={menuRowStyle}>{t('eventDetail.assignVehicleToMultiple')}</button>
            <button onClick={() => { setMobileMoreOpen(false); if (moveTargets.length === 0) setListModal({ mode:'moveSelected', name:'' }); else setBulkAction('move') }} style={menuRowStyle}>{t('eventDetail.moveToList')}</button>
            <button onClick={() => { setMobileMoreOpen(false); copySelected() }} style={menuRowStyle}>{t('eventDetail.copyAction')}</button>
            <button onClick={() => { setBulkAction('status'); setMobileMoreOpen(false) }} style={menuRowStyle}>{t('eventDetail.bulkStatusAction')}</button>
            <button onClick={() => { setMobileMoreOpen(false); setPowerOpen(true) }} style={menuRowStyle}>{t('powerPatch.chip')}</button>
          </div>
        )
        // Versione telefono del pannello sopra la barra: "sposta in lista" e stato
        // (pillole verticali come il menu sopra) — il furgone passa dal popup.
        const mobileActionPanel = bulkAction === 'move' ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:6 }}>
            {moveOptions(menuRowStyle)}
          </div>
        ) : bulkAction === 'status' ? (
          <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:6 }}>
            <PendingButton onClick={() => applyBulkStatus('pending')} style={menuRowStyle}>{t('eventDetail.statusPending')}</PendingButton>
            <PendingButton onClick={() => applyBulkStatus('pronto')} style={menuRowStyle}>{t('eventDetail.statusActionReady')}</PendingButton>
            <PendingButton onClick={() => applyBulkStatus('loaded')} style={menuRowStyle}>{t('eventDetail.loadedButton')}</PendingButton>
            <PendingButton onClick={() => applyBulkStatus('returned')} style={menuRowStyle}>{t('eventDetail.returnedButton')}</PendingButton>
          </div>
        ) : null
        return (
          <>
          <div style={{ margin:'12px 16px 0' }}>
            <div style={{ display:'flex', alignItems:'center', gap:8 }}>
              <div style={{ position:'relative', display:'flex', alignItems:'center', flex:1, minWidth:0 }}>
                <svg style={{ position:'absolute', left:10, pointerEvents:'none' }} viewBox="0 0 24 24" fill="var(--text3)" width="14" height="14"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
                <label htmlFor="ed-item-search" style={{ position:'absolute', width:1, height:1, padding:0, margin:-1, overflow:'hidden', whiteSpace:'nowrap', border:0, clip:'rect(0,0,0,0)' }}>{t('eventDetail.searchItemsPlaceholder')}</label>
                <input id="ed-item-search" value={itemListSearch} onChange={e => setItemListSearch(e.target.value)}
                  placeholder={t('eventDetail.searchItemsPlaceholder')}
                  style={{ width:'100%', padding: itemListSearch ? '9px 34px 9px 32px' : '9px 10px 9px 32px', borderRadius:10, border:'1px solid var(--border)', background:'var(--card)', color:'var(--text)', fontSize:13 }} />
                {itemListSearch && (
                  <button onClick={() => setItemListSearch('')} aria-label={t('common.close')}
                    style={{ position:'absolute', right:6, width:26, height:26, borderRadius:6, background:'var(--card2)', color:'var(--text2)', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>✕</button>
                )}
              </div>
              <button
                onClick={() => selectMode ? exitSelectMode() : setSelectMode(true)}
                style={{ background: selectMode ? 'var(--card2)' : 'var(--card)', border:'1px solid var(--border)', color:'var(--text2)', borderRadius:10, padding:'9px 14px', fontSize:13, fontWeight:700, flexShrink:0, whiteSpace:'nowrap' }}
              >
                {selectMode ? t('common.cancel') : t('eventDetail.selectItems')}
              </button>
            </div>

            {/* Telefono: niente barra bianca — solo "Elimina" + "⋯" flottanti,
                più in alto rispetto alla tab bar (che intanto è sfumata via)
                così restano comode da vedere/toccare anche con il pollice,
                col conteggio a sinistra e i due bottoni a destra. "⋯" apre
                verso l'alto, allineato a destra sopra sé stesso, l'elenco
                delle altre azioni o il pannello di quella scelta — con
                dietro un velo scuro (tocca per richiudere), stacca meglio
                le pillole flottanti dalla lista sotto. */}
            {selectMode && isMobile && (embedded ? (x) => x : (x) => createPortal(x, document.body))(
              <>
                {(mobileMoreOpen || bulkAction) && (
                  <div onClick={() => { setMobileMoreOpen(false); setBulkAction(null) }}
                    style={{ position:'fixed', inset:0, zIndex:100, background:'rgba(17,17,32,0.28)' }} />
                )}
                <div className="rc-bulk-bar" style={{ position:'fixed', left:16, right:16, bottom:`calc(env(safe-area-inset-bottom) + ${embedded ? 24 : 112}px)`, zIndex:101, display:'flex', flexDirection:'column', gap:8 }}>
                  {mobileMoreOpen && (
                    <div className="menu-pop" style={{ display:'flex', justifyContent:'flex-end', transformOrigin:'bottom right' }}>{mobileMoreMenu}</div>
                  )}
                  {mobileActionPanel && (
                    <div className="menu-pop" style={{ display:'flex', justifyContent:'flex-end', transformOrigin:'bottom right' }}>{mobileActionPanel}</div>
                  )}
                  <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
                    <span style={{ fontSize:12, fontWeight:700, color:'var(--text2)', background:'var(--card)', border:'1px solid var(--border)', borderRadius:20, padding:'7px 12px', boxShadow:'0 4px 14px rgba(0,0,0,0.10)', whiteSpace:'nowrap' }}>{t('eventDetail.bulkSelectedCount', { count: bulkSelectedIds.size })}</span>
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <PendingButton disabled={!hasSel} onClick={applyBulkDelete} busy={bulkBusy === 'delete'} style={{ ...chipStyle(false, true), boxShadow:'0 4px 14px rgba(0,0,0,0.10)' }}>{t('eventDetail.bulkDeleteAction')}</PendingButton>
                      <button disabled={!hasSel} onClick={toggleMobileMore} aria-expanded={mobileMoreOpen || !!bulkAction}
                        style={{ ...chipStyle(mobileMoreOpen || !!bulkAction), padding:'8px 16px', fontSize:18, lineHeight:1, boxShadow:'0 4px 14px rgba(0,0,0,0.10)' }}>⋯</button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
            {/* Desktop: barra azioni sotto la ricerca; scorrendo la lista resta incollata
                in alto (sticky). Sta FUORI dal contenitore della ricerca apposta: uno sticky
                si muove solo dentro il proprio genitore, e lì dentro spariva appena la
                ricerca usciva dallo schermo. Qui il genitore è tutta la pagina.
                Telefono: stessa barra ma in fondo allo schermo (vedi sopra, nel portale) —
                lì non c'è abbastanza spazio fisso senza rubarlo alla tab bar, che infatti
                sfuma via (vedi useEffect su selectMode/.select-mode). */}
            {selectMode && !isMobile && (
              <div className="rc-bulk-bar" style={{ position:'sticky', top:8, zIndex:30, margin:'8px 16px 0', background:'var(--card)', border:'1px solid var(--border)', borderRadius:'var(--radius)', padding:'10px 12px', boxShadow:'0 4px 16px rgba(0,0,0,0.08)' }}>
                {actionChips}
                {actionPanel && <div style={{ marginTop:10 }}>{actionPanel}</div>}
              </div>
            )}
          </>
        )
      })()}

      {/* Lista articoli — un blocco per lista, sempre: dà sempre accesso al
          menu (rinomina, sposta i non caricati, elimina se vuota) anche con
          la sola principale, non solo da quando ce ne sono altre. */}
      {visibleLists.map(renderListBlock)}

      {/* Nuova lista: subito sotto le liste esistenti (era tra le persone
          assegnate nell'intestazione, dove non c'entrava nulla). Sfuma
          durante la selezione multipla, come il resto delle aggiunte. */}
      {loadListsOn && (
        <div style={{ margin:'12px 16px 0', opacity: selectMode ? 0 : 1, pointerEvents: selectMode ? 'none' : 'auto', transition:'opacity 0.2s ease' }}>
          <button type="button" className="btn-no-anim" onClick={() => setListModal({ mode:'new', name:'' })}
            style={{ width:'100%', padding:'11px 14px', borderRadius:14, background:'transparent', border:'1.5px dashed var(--c-dash)', color:'var(--c-ink2)', fontSize:13, fontWeight:700, display:'inline-flex', alignItems:'center', justifyContent:'center', gap:6 }}>
            + {t('eventDetail.newList')}
          </button>
        </div>
      )}

      <Toast message={copyToast} />

      {/* FAB aggiungi articoli — sfuma via durante la selezione multipla,
          stesso trattamento della tab bar (niente da aggiungere mentre si
          stanno modificando oggetti già in lista). */}
      <div style={embedded ? { position:'sticky', bottom:'calc(env(safe-area-inset-bottom) + 24px)', height:0, zIndex:50 } : undefined}>
      <button
        onClick={openAddModal}
        aria-label={t('eventDetail.addItemsAriaLabel')}
        style={{
          position: embedded ? 'absolute' : 'fixed', bottom: embedded ? 0 : 'calc(env(safe-area-inset-bottom) + 144px)', right: embedded ? 24 : 20, zIndex:50,
          width:56, height:56, borderRadius:'50%',
          background:'var(--accent)', color:'white',
          display:'flex', alignItems:'center', justifyContent:'center',
          boxShadow:'0 6px 20px rgba(230,57,70,0.45)', border:'none',
          opacity: selectMode ? 0 : 1, pointerEvents: selectMode ? 'none' : 'auto', transition:'opacity 0.2s ease',
        }}
      >
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
      </button>
      </div>
      </>}

      {/* Conferma: chiusura con articoli selezionati non aggiunti */}
      {showAssignSheet && (
        <EventAssignSheet event={event} blocks={assignmentBlocks} workers={workers} unavailability={unavailability} teamId={teamId} user={user} onClose={() => setShowAssignSheet(false)} />
      )}
      {/* Potenza e patch DMX: sugli oggetti selezionati */}
      <EventPowerPatch open={powerOpen && bulkSelectedIds.size > 0} onClose={() => setPowerOpen(false)}
        scopeLabel={t('powerPatch.scopeSelected', { count: bulkSelectedIds.size })}
        eventItems={eventItems.filter(i => bulkSelectedIds.has(i.id))}
        catalog={allItems} eventName={event.name} />
      <ListNameModal
        open={!!listModal}
        title={listModal?.mode === 'rename' ? t('eventDetail.renameListTitle') : listModal?.mode === 'moveUnloaded' ? t('eventDetail.moveUnloadedTitle') : t('eventDetail.newListTitle')}
        message={listModal?.mode === 'moveUnloaded' ? t('eventDetail.moveUnloadedMessage') : listModal?.mode === 'moveSelected' ? t('eventDetail.moveSelectedMessage', { count: bulkSelectedIds.size }) : undefined}
        initialName={listModal?.name || ''}
        placeholder={t('eventDetail.listNamePlaceholder')}
        confirmLabel={listModal?.mode === 'rename' ? t('common.save') : t('eventDetail.createListLabel')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setListModal(null)}
        onConfirm={name => {
          if (listModal.mode === 'rename') return renameList(listModal.listId, name)
          if (listModal.mode === 'moveSelected') return createListAndMoveSelected(name)
          return createList(name, listModal.mode === 'moveUnloaded' ? listModal.listId : null)
        }}
      />

      {pendingExternalVehicleFor && (
        <QuickExternalPopup
          title={t('eventDetail.quickExternalVehicleTitle')}
          description={t('eventDetail.quickExternalVehicleDesc')}
          placeholder={t('eventDetail.externalVehiclePlaceholder')}
          onConfirm={confirmPendingExternalVehicle}
          onCancel={() => setPendingExternalVehicleFor(null)}
        />
      )}

      {/* Popup "Assegna furgone" in blocco su telefono — un elenco a tap
          invece del select inline (vedi showBulkVehiclePicker sopra), stesso
          pattern a elenco del picker dei template poco sopra. */}
      {showBulkVehiclePicker && (
        <div className={`modal-overlay${bulkVehiclePickerDrag.closing ? ' closing' : ''}`} onClick={bulkVehiclePickerDrag.onOverlayClick}>
          <div className={`modal${bulkVehiclePickerDrag.jiggling ? ' modal-jiggle' : ''}${bulkVehiclePickerDrag.closing ? ' closing' : ''}`} style={{ position:'relative' }} {...bulkVehiclePickerDrag.props}>
            <button className="close-btn" onClick={bulkVehiclePickerDrag.close} aria-label={t("common.close")}>✕</button>
            <h2>{t('eventDetail.assignVehicleToMultiple')}</h2>
            <div style={{ display:'flex', flexDirection:'column', gap:8, marginTop:16, maxHeight:'55dvh', overflowY:'auto' }}>
              {vehicles.filter(v => v.active !== false).map(v => {
                const conflict = vehicleConflictEvent(v.id, event, otherEvents)
                return (
                  <PendingButton key={v.id} onClick={() => applyBulkVehicle(`v:${v.id}`)} busy={bulkBusy === `veh:v:${v.id}`}
                    style={{ display:'flex', alignItems:'center', gap:10, padding:'14px 16px', borderRadius:12, background:'var(--card2)', border:'1px solid var(--border)', textAlign:'left', fontWeight:700, fontSize:15 }}>
                    {v.emoji ? v.emoji + ' ' : ''}{v.name}
                    {conflict && <span style={{ fontWeight:600, fontSize:12.5, color:'var(--text2)' }}>&nbsp;{t('eventDetail.vehicleBusySuffix', { eventName: conflict.name })}</span>}
                  </PendingButton>
                )
              })}
              {externalVehicles.map(v => {
                const conflict = externalVehicleConflictEvent(v.id, event, otherEvents)
                return (
                  <PendingButton key={v.id} onClick={() => applyBulkVehicle(`e:${v.id}`)} busy={bulkBusy === `veh:e:${v.id}`}
                    style={{ display:'flex', alignItems:'center', gap:10, padding:'14px 16px', borderRadius:12, background:'var(--card2)', border:'1px solid var(--border)', textAlign:'left', fontWeight:700, fontSize:15 }}>
                    🚐 {v.name}
                    {conflict && <span style={{ fontWeight:600, fontSize:12.5, color:'var(--text2)' }}>&nbsp;{t('eventDetail.vehicleBusySuffix', { eventName: conflict.name })}</span>}
                  </PendingButton>
                )
              })}
              <button onClick={() => { setShowBulkVehiclePicker(false); setPendingExternalVehicleFor('bulk') }}
                style={{ display:'flex', alignItems:'center', gap:10, padding:'14px 16px', borderRadius:12, background:'var(--card2)', border:'1px dashed var(--border)', textAlign:'left', fontWeight:700, fontSize:15, color:'var(--accent)' }}>
                {t('eventDetail.addExternalVehicle')}
              </button>
              <PendingButton onClick={() => applyBulkVehicle('__none__')} busy={bulkBusy === 'veh:__none__'}
                style={{ display:'flex', alignItems:'center', gap:10, padding:'14px 16px', borderRadius:12, background:'transparent', border:'1px solid var(--border)', textAlign:'left', fontWeight:700, fontSize:15, color:'var(--text2)' }}>
                {t('eventDetail.noVehicleRemove')}
              </PendingButton>
            </div>
          </div>
        </div>
      )}

      {showDiscardCart && (
        <div onClick={() => setShowDiscardCart(false)} style={{ position:'fixed', inset:0, zIndex:10001, background:'rgba(10,12,18,0.5)', backdropFilter:'blur(6px)', WebkitBackdropFilter:'blur(6px)', display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
          <div onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" style={{ background:'var(--c-surface)', borderRadius:24, padding:'26px 22px 20px', width:'100%', maxWidth:320, textAlign:'center', boxShadow:'0 24px 70px rgba(0,0,0,0.35)' }}>
            <div style={{ width:54, height:54, borderRadius:'50%', margin:'0 auto 14px', display:'flex', alignItems:'center', justifyContent:'center', background:'rgba(234,88,12,0.12)', color:'#ea580c' }}>
              <Warn size={26} />
            </div>
            <h3 style={{ fontSize:18, fontWeight:800, color:'var(--c-ink)', margin:'0 0 6px', letterSpacing:'-0.3px' }}>{t('eventDetail.discardTitle')}</h3>
            <p style={{ fontSize:14, color:'var(--c-ink2)', margin:0, lineHeight:1.45 }}>
              {t('eventDetail.discardMessage', { count: cart.length })}
            </p>
            <div style={{ display:'flex', gap:10, marginTop:20 }}>
              <button onClick={() => setShowDiscardCart(false)} style={{ flex:1, padding:12, borderRadius:13, fontSize:14, fontWeight:700, background:'var(--c-fill)', color:'var(--c-ink2)', border:'none' }}>{t('eventDetail.continue')}</button>
              <button onClick={() => { setShowDiscardCart(false); setCart([]); setShowAddItem(false) }} style={{ flex:1, padding:12, borderRadius:13, fontSize:14, fontWeight:700, background:'#ea580c', color:'#fff', border:'none' }}>{t('eventDetail.exit')}</button>
            </div>
          </div>
        </div>
      )}

      {showAddItem && (
        <div className={`modal-overlay${addItemDrag.closing ? ' closing' : ''}`} onClick={addItemDrag.onOverlayClick}>
          <div className={`modal${addItemDrag.jiggling ? ' modal-jiggle' : ''}${addItemDrag.closing ? ' closing' : ''}`} style={{ position:'relative', height:`calc(88dvh - ${kbInset}px)`, maxHeight:`calc(88dvh - ${kbInset}px)`, marginBottom:kbInset, display:'flex', flexDirection:'column', padding:0, transition:'height 0.22s ease, margin-bottom 0.22s ease' }} {...addItemDrag.props}>

            {/* Header fisso */}
            <div style={{ padding:'20px 20px 12px', borderBottom:'1px solid var(--border)', flexShrink:0 }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:12 }}>
                <h2 style={{ margin:0, fontSize:18 }}>{t('eventDetail.addToListTitle')}</h2>
                <button className="close-btn" onClick={addItemDrag.close} aria-label={t("common.close")}>✕</button>
              </div>
              {/* Barra di ricerca */}
              <div style={{ position:'relative' }}>
                <input
                  value={search}
                  onChange={e => changeSearch(e.target.value)}
                  placeholder={t('inventory.searchPlaceholder')}
                  aria-label={t('inventory.searchPlaceholder')}
                  style={{ paddingLeft:36 }}
                />
                <svg style={{ position:'absolute', left:10, top:'50%', transform:'translateY(-50%)' }} viewBox="0 0 24 24" fill="var(--text2)" width="16" height="16">
                  <path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>
                </svg>
                {search && (
                  <button onClick={() => changeSearch('')} aria-label={t('eventDetail.clearSearchAria')} style={{ position:'absolute', right:10, top:'50%', transform:'translateY(-50%)', background:'var(--card2)', borderRadius:'50%', width:20, height:20, fontSize:12, color:'var(--text2)', display:'flex', alignItems:'center', justifyContent:'center' }}>✕</button>
                )}
              </div>
              {/* Lista di destinazione — solo se l'evento ha più liste.
                  "+ Nuova lista" sta nella STESSA riga, come ultima pillola:
                  stesso formato delle altre ma tratteggiata e verde, così
                  resta chiaro che è un'azione "crea" e non una scelta. */}
              {multiList && (
                <div style={{ marginTop:10 }}>
                  <p style={{ fontSize:11, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:6 }}>{t('eventDetail.addToListLabel')}</p>
                  <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                    {eventLists.map(l => (
                      <button
                        key={l.id}
                        className="btn-no-anim"
                        aria-pressed={targetListId === l.id}
                        onClick={() => setAddTargetList(l.id)}
                        style={{
                          padding:'6px 12px', borderRadius:20, fontSize:12, fontWeight:700, maxWidth:'100%', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                          background: targetListId === l.id ? 'var(--accent)' : 'var(--card2)',
                          color: targetListId === l.id ? '#fff' : 'var(--text2)',
                          border: `1px solid ${targetListId === l.id ? 'var(--accent)' : 'var(--border)'}`,
                        }}
                      >{listLabel(l)}</button>
                    ))}
                    <button
                      onClick={() => setListModal({ mode:'new', name:'' })}
                      className="btn-no-anim" style={{ display:'inline-flex', alignItems:'center', gap:5, background:'var(--c-fill)', border:'none', borderRadius:20, padding:'6px 13px', fontSize:12, fontWeight:700, color:'var(--c-ink2)' }}
                    >
                      + {t('eventDetail.newList')}
                    </button>
                  </div>
                </div>
              )}
              {/* Con una sola lista oggi non c'è nessuna riga lista da
                  condividere: il bottone resta comunque disponibile da solo,
                  stessa pillola. */}
              {!multiList && (
                <button
                  className="btn-no-anim"
                  onClick={() => setListModal({ mode:'new', name:'' })}
                  style={{ marginTop:10, display:'inline-flex', alignItems:'center', gap:5, background:'rgba(26,158,92,0.10)', border:'1px dashed rgba(26,158,92,0.5)', borderRadius:20, padding:'4px 12px', fontSize:12, fontWeight:700, color:'var(--green)' }}
                >
                  + {t('eventDetail.newList')}
                </button>
              )}
              {/* Articolo extra */}
              <button
                className="btn-no-anim"
                onClick={() => setShowExtraModal(true)}
                style={{ marginTop:8, width:'100%', padding:'9px 14px', borderRadius:10, background:'#111827', border:'none', color:'#fff', fontSize:13, fontWeight:700, display:'flex', alignItems:'center', justifyContent:'center', gap:6 }}
              >
                {t('eventDetail.addExtraItem')}
              </button>
            </div>

            {/* Carrello selezionati — riga unica scrollabile in orizzontale */}
            {cart.length > 0 && (
              <div style={{ background:'rgba(105,240,174,0.06)', borderBottom:'1px solid rgba(105,240,174,0.2)', padding:'10px 0 10px 16px', flexShrink:0 }}>
                <p style={{ color:'var(--green)', fontWeight:700, fontSize:12, textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:8, paddingRight:16 }}>
                  {t('eventDetail.selectedCount', { count: cart.length })}
                </p>
                <div style={{ display:'flex', flexWrap:'nowrap', gap:6, overflowX:'auto', paddingRight:16, scrollbarWidth:'none', WebkitOverflowScrolling:'touch' }}>
                  {cart.map(c => (
                    <div key={c.id} style={{ flexShrink:0, display:'flex', alignItems:'center', gap:6, background:'var(--card2)', borderRadius:20, padding:'5px 8px 5px 12px', fontSize:13, whiteSpace:'nowrap' }}>
                      <span style={{ fontWeight:600 }}>{c.name}</span>
                      <span style={{ color:'var(--text2)', fontSize:12 }}>{!c.isExtra && targetListItems.some(e => !e.isExtra && (e.id === c.id || e.itemRef === c.id)) ? `+${c.qty}` : `×${c.qty}`}</span>
                      <button onClick={() => removeFromCart(c.id)} aria-label={t('eventDetail.removeFromCartAria', { name: c.name })} style={{ background:'rgba(255,82,82,0.2)', color:'var(--red)', borderRadius:'50%', width:18, height:18, fontSize:11, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>✕</button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Lista articoli scorrevole */}
            <div style={{ overflowY:'auto', flex:1 }}>

              {/* Sezione suggerimenti — visibile solo senza ricerca attiva */}
              {!search && (loadingSuggestions || suggestions.length > 0) && (
                <div style={{ borderBottom:'1px solid var(--border)' }}>
                  <p style={{ fontSize:11, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.5px', padding:'12px 16px 6px' }}>
                    {t('eventDetail.suggestedForEvent')}
                  </p>
                  {loadingSuggestions
                    ? <p style={{ fontSize:13, color:'var(--text2)', padding:'8px 16px 14px' }}>{t('eventDetail.analyzingPastEvents')}</p>
                    : suggestions.map(item => (
                      <DismissibleSuggestion key={`sug_${item.id}`} item={item} onDismiss={() => dismissSuggestion(item)}>
                        <AddItemRow
                          item={item}
                          onAdd={addToCart}
                          icon={iconOf(item.category)}
                          inCart={cart.some(c => c.id === item.id)}
                          cartQty={cart.find(c => c.id === item.id)?.qty}
                        />
                      </DismissibleSuggestion>
                    ))
                  }
                </div>
              )}

              {/* Lista completa */}
              {!search && filteredForList.length > 0 && (
                <p style={{ fontSize:11, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.5px', padding:'12px 16px 6px' }}>
                  {t('eventDetail.allItems')}
                </p>
              )}
              {filteredForList.length === 0 && search
                ? <p style={{ color:'var(--text2)', textAlign:'center', padding:'30px 20px' }}>{t('eventDetail.noResultsFor', { search })}</p>
                : filteredForList.length === 0 && !search && suggestions.length === 0
                ? <p style={{ color:'var(--text2)', textAlign:'center', padding:'30px 20px' }}>{t('eventDetail.allItemsAlreadyInList')}</p>
                : filteredForList.map(item => (
                  <AddItemRow
                    key={item.id}
                    item={item}
                    onAdd={addToCart}
                    icon={iconOf(item.category)}
                    inCart={cart.some(c => c.id === item.id)}
                    cartQty={cart.find(c => c.id === item.id)?.qty}
                    inListQty={inListQty.get(item.id)}
                    onRemove={removeFromCart}
                  />
                ))
              }
            </div>

            {/* Pulsante conferma fisso in basso */}
            <div style={{ padding:'14px 16px', borderTop:'1px solid var(--border)', flexShrink:0, background:'var(--bg2)' }}>
              <SaveButton
                onSave={confirmCart}
                onDone={addItemDrag.close}
                onError={addItemDrag.triggerJiggle}
                disabled={cart.length === 0}
                className="btn btn-primary btn-full"
                style={{ opacity: cart.length === 0 ? 0.4 : 1, fontSize:16, padding:'14px' }}
              >
                {cart.length === 0
                  ? t('eventDetail.selectItemsPrompt')
                  : t('eventDetail.confirmAddItems', { count: cart.length })
                }
              </SaveButton>
            </div>
          </div>
        </div>
      )}

      {/* Modal aggiunta extra — sovrapposto al modal principale (z-index 300) */}
      {showExtraModal && (
        <div className={`modal-overlay${extraDrag.closing ? ' closing' : ''}`} onClick={extraDrag.onOverlayClick} style={{ zIndex: 300 }}>
          <div className={`modal${extraDrag.jiggling ? ' modal-jiggle' : ''}${extraDrag.closing ? ' closing' : ''}`} style={{ position:'relative' }} {...extraDrag.props}>
            <button className="close-btn" onClick={extraDrag.close} aria-label={t("common.close")}>✕</button>
            <h2>{t('eventDetail.extraItemTitle')}</h2>
            <p style={{ color:'var(--text2)', fontSize:13, marginBottom:16, lineHeight:1.5 }}>{t('eventDetail.extraItemDesc')}</p>
            <div className="form-group">
              <label htmlFor="ed-extra-name">{t('eventDetail.nameLabel')}</label>
              <input id="ed-extra-name" value={extraForm.name} onChange={e => setExtraForm({...extraForm, name:e.target.value})} placeholder={t('eventDetail.extraNamePlaceholder')} autoFocus />
            </div>
            <div className="form-group">
              <label htmlFor="ed-extra-qty">{t('eventDetail.quantityLabel')}</label>
              <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                <button onClick={() => setExtraForm(f => ({...f, qty:Math.max(1,f.qty-1)}))} aria-label={t('eventDetail.decreaseQtyAria')}
                  style={{ width:44, height:44, borderRadius:8, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:18, display:'flex', alignItems:'center', justifyContent:'center' }}>-</button>
                <QtyInput id="ed-extra-qty" value={extraForm.qty} max={9999} aria-label={t('eventDetail.qtyInputAria')}
                  onChange={q => setExtraForm(f => ({...f, qty:q}))}
                  style={{ textAlign:'center', fontWeight:800, fontSize:16, width:60, padding:'6px 4px' }} />
                <button onClick={() => setExtraForm(f => ({...f, qty:f.qty+1}))} aria-label={t('eventDetail.increaseQtyAria')}
                  style={{ width:44, height:44, borderRadius:8, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:18, display:'flex', alignItems:'center', justifyContent:'center' }}>+</button>
              </div>
            </div>
            <div className="form-group">
              <label htmlFor="ed-extra-notes">{t('eventDetail.notesOptional')}</label>
              <input id="ed-extra-notes" value={extraForm.notes} onChange={e => setExtraForm({...extraForm, notes:e.target.value})} placeholder={t('eventDetail.extraNotesPlaceholder')} />
            </div>
            <button onClick={addExtraItem} className="btn btn-primary btn-full" style={{ marginTop:8 }}
              disabled={!extraForm.name.trim()}>
              {t('eventDetail.confirmAddToList')}
            </button>
          </div>
        </div>
      )}

      {/* Modal scelta template — applica una lista a evento già esistente */}
      {showTemplatePicker && (
        <div className={`modal-overlay${templatePickerDrag.closing ? ' closing' : ''}`} onClick={templatePickerDrag.onOverlayClick}>
          <div className={`modal${templatePickerDrag.jiggling ? ' modal-jiggle' : ''}${templatePickerDrag.closing ? ' closing' : ''}`} style={{ position:'relative' }} {...templatePickerDrag.props}>
            <button className="close-btn" onClick={templatePickerDrag.close} aria-label={t("common.close")}>✕</button>
            <h2>{t('eventDetail.useTemplateTitle')}</h2>
            <p style={{ color:'var(--text2)', fontSize:13, marginBottom:16, lineHeight:1.5 }}>{t('eventDetail.useTemplateDesc')}</p>
            <div style={{ display:'flex', flexDirection:'column', gap:8, maxHeight:'55dvh', overflowY:'auto' }}>
              {templates.map(tpl => {
                const count = (tpl.components || []).length
                return (
                  <button
                    key={tpl.id}
                    onClick={() => applyTemplate(tpl)}
                    style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:10, padding:'14px 16px', borderRadius:12, background:'var(--card2)', border:'1px solid var(--border)', textAlign:'left' }}
                  >
                    <div style={{ minWidth:0 }}>
                      <p style={{ fontWeight:700, fontSize:15, color:'var(--text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{tpl.name}</p>
                      <p style={{ color:'var(--text2)', fontSize:13 }}>{t('eventDetail.templateItemCount', { count })}</p>
                    </div>
                    <span style={{ flexShrink:0, color:'#7c6fcd', fontSize:13, fontWeight:700, display:'inline-flex', alignItems:'center', gap:3 }}>{t('eventDetail.useTemplateAction')}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Bottom sheet modifica oggetto */}
      {editItem && (
        <div className={`modal-overlay${itemEditDrag.closing ? ' closing' : ''}`} onClick={itemEditDrag.onOverlayClick}>
          <div className={`modal${itemEditDrag.jiggling ? ' modal-jiggle' : ''}${itemEditDrag.closing ? ' closing' : ''}`} style={{ position:'relative' }} {...itemEditDrag.props}>
            <button className="close-btn" onClick={itemEditDrag.close} aria-label={t("common.close")}>✕</button>
            <p style={{ fontSize:12, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.8px', marginBottom:4 }}>{t('eventDetail.editItemTitle')}</p>
            <h2 style={{ fontSize:18, fontWeight:800, marginBottom:20 }}>{editItem.name}</h2>

            {(() => {
              // Tetto = quantità TOTALE posseduta, non quella disponibile ora
              // (stesso principio, e stesso bug da correggere qui, dello
              // stepper in AddItemRow più sotto): usare availableQty capiva
              // un oggetto ancora fuori per un rent/altro evento OGGI, anche
              // se rientra ben prima della data di QUESTO evento — impediva
              // di pianificare la quantità giusta su una lista futura, senza
              // nemmeno passare dall'avviso di disponibilità (che quello sì
              // guarda le date). totalQty non si riduce mai per il carico
              // corrente, quindi qui non serve più "restituire" la quota
              // della riga già caricata come prima.
              const catalogItem = allItems.find(i => i.id === (editItem.itemRef || editItem.id))
              const maxQty = catalogItem
                ? Math.max(1, catalogItem.totalQty ?? catalogItem.availableQty ?? 1)
                : 999
              return (
                <div className="form-group">
                  <label>{t('eventDetail.quantityLabel')}</label>
                  <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                    <button
                      onClick={() => setEditItem(ei => ({ ...ei, qty: Math.max(1, ei.qty - 1) }))}
                      aria-label={t('eventDetail.decreaseQtyAria')}
                      style={{ width:44, height:44, borderRadius:12, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:22, display:'flex', alignItems:'center', justifyContent:'center', fontWeight:700 }}>−</button>
                    <QtyInput value={editItem.qty} max={maxQty} aria-label={t('eventDetail.qtyInputAria')}
                      onChange={q => setEditItem(ei => ({ ...ei, qty: q }))}
                      wrapStyle={{ flex:1, minWidth:0 }}
                      style={{ width:'100%', textAlign:'center', fontWeight:800, fontSize:24, color:'var(--text)', padding:'8px 4px' }} />
                    <button
                      onClick={() => setEditItem(ei => ({ ...ei, qty: Math.min(maxQty, ei.qty + 1) }))}
                      aria-label={t('eventDetail.increaseQtyAria')}
                      style={{ width:44, height:44, borderRadius:12, background:'var(--card2)', border:'1px solid var(--border)', color:'var(--text)', fontSize:22, display:'flex', alignItems:'center', justifyContent:'center', fontWeight:700 }}>+</button>
                  </div>
                </div>
              )
            })()}

            <div className="form-group">
              <label>{t('eventDetail.eventNoteLabel')}</label>
              <input
                value={editItem.eventNote || ''}
                onChange={e => setEditItem(ei => ({ ...ei, eventNote: e.target.value }))}
                placeholder={t('eventDetail.eventNotePlaceholder')}
              />
            </div>

            {multiList && (
              <div className="form-group">
                <label htmlFor="ed-item-list">{t('eventDetail.itemListLabel')}</label>
                <select id="ed-item-list" value={editItem.listId || MAIN_LIST_ID} onChange={e => setEditItem(ei => ({ ...ei, listId: e.target.value }))}>
                  {eventLists.map(l => <option key={l.id} value={l.id}>{listLabel(l)}</option>)}
                </select>
              </div>
            )}

            {(() => {
              const catalogItem = allItems.find(i => i.id === (editItem.itemRef || editItem.id))
              // Il picker vale per qualsiasi oggetto con più di un pezzo in
              // magazzino, non solo i kit — per un'americana da 2m non conta
              // quale unità esce, quindi si lascia semplicemente vuoto.
              const canPickInstances = editItem.isBundle || (catalogItem?.totalQty || 0) > 1
              if (!canPickInstances) return null
              const catalogInstances = ensureInstanceList(catalogItem?.instances, catalogItem?.totalQty ?? editItem.qty)
              const selected = editItem.instanceNumbers || []
              const toggleInstance = num => setEditItem(ei => {
                const current = ei.instanceNumbers || []
                if (current.includes(num)) return { ...ei, instanceNumbers: current.filter(n => n !== num) }
                if (current.length >= ei.qty) return ei
                return { ...ei, instanceNumbers: [...current, num].sort((a, b) => a - b) }
              })
              const damagedSelected = catalogInstances.filter(inst => selected.includes(inst.number) && (inst.brokenComponents || []).length > 0)
              // Oltre 10 unità la griglia di bottoni diventa impraticabile
              // (es. 100 cavi corrente) — sotto quella soglia si sceglie a
              // tap, sopra si scrivono i numeri a mano separati da virgola:
              // resta possibile puntare a unità precise anche con un
              // magazzino grande (es. 20 VX1000), solo senza dover cercare
              // il numero giusto in una griglia enorme.
              const useManualInput = catalogInstances.length > 10
              // Ogni token va diviso SOLO da virgola: un numero scritto male
              // (es. "2.4" invece di "2, 4") non deve sparire in silenzio —
              // meglio segnalarlo che salvare un numero diverso da quello voluto.
              const parseManualInstances = raw => {
                const tokens = raw.split(',').map(s => s.trim()).filter(Boolean)
                const valid = []
                let hasInvalid = false
                tokens.forEach(tok => {
                  const n = /^\d+$/.test(tok) ? parseInt(tok, 10) : null
                  if (n !== null && n >= 1 && n <= catalogInstances.length) valid.push(n)
                  else hasInvalid = true
                })
                return { numbers: [...new Set(valid)].sort((a, b) => a - b), hasInvalid }
              }
              const manualRaw = editItem.instanceNumbersText ?? selected.join(', ')
              const manualHasInvalid = useManualInput && parseManualInstances(manualRaw).hasInvalid
              return (
                <div className="form-group">
                  <label>{t(editItem.isBundle ? 'eventDetail.kitInstancesLabel' : 'eventDetail.unitInstancesLabel', { count: editItem.qty })}</label>
                  {useManualInput ? (
                    <>
                      <input
                        value={manualRaw}
                        onChange={e => {
                          const raw = e.target.value
                          const { numbers } = parseManualInstances(raw)
                          setEditItem(ei => ({ ...ei, instanceNumbersText: raw, instanceNumbers: numbers }))
                        }}
                        placeholder={t('eventDetail.unitInstancesManualPlaceholder')}
                        style={{ fontFamily:'monospace' }}
                      />
                      {manualHasInvalid && (
                        <p style={{ color:'var(--red)', fontSize:12, marginTop:6, display:'flex', alignItems:'center', gap:5 }}>
                          <Warn size={12} /> {t('eventDetail.unitInstancesInvalidInput')}
                        </p>
                      )}
                    </>
                  ) : (
                    <div style={{ display:'flex', flexWrap:'wrap', gap:8, marginBottom: damagedSelected.length ? 8 : 0 }}>
                      {catalogInstances.map(inst => {
                        const isSelected = selected.includes(inst.number)
                        const isDamaged = (inst.brokenComponents || []).length > 0
                        return (
                          <button
                            key={inst.number}
                            type="button"
                            onClick={() => toggleInstance(inst.number)}
                            aria-label={t('eventDetail.kitInstanceToggleAria', { number: inst.number })}
                            aria-pressed={isSelected}
                            style={{
                              width:44, height:44, borderRadius:10, fontWeight:800, fontSize:14,
                              display:'flex', alignItems:'center', justifyContent:'center',
                              background: isSelected ? (isDamaged ? 'rgba(248,113,113,0.18)' : 'rgba(105,240,174,0.15)') : 'var(--card2)',
                              border: isSelected ? `1.5px solid ${isDamaged ? 'var(--red)' : 'var(--green)'}` : '1.5px solid var(--border)',
                              color: isSelected ? (isDamaged ? 'var(--red)' : 'var(--green)') : 'var(--text2)',
                            }}>
                            {inst.number}
                          </button>
                        )
                      })}
                    </div>
                  )}
                  {!editItem.isBundle && selected.length === 0 && (
                    <p style={{ color:'var(--text3)', fontSize:12, marginTop:6 }}>{t('eventDetail.unitInstancesHint')}</p>
                  )}
                  {damagedSelected.length > 0 && (
                    <p style={{ color:'var(--red)', fontSize:12, lineHeight:1.5, display:'flex', alignItems:'flex-start', gap:5 }}>
                      <Warn size={13} />
                      <span>
                        {damagedSelected.map(inst => t('eventDetail.kitInstanceIssue', {
                          number: inst.number,
                          names: inst.brokenComponents.map(b => catalogItem?.components?.find(c => c.itemId === b.itemId)?.name || '?').join(', '),
                        })).join(' · ')}
                      </span>
                    </p>
                  )}
                </div>
              )
            })()}

            <button
              className="btn-no-anim"
              aria-pressed={editItem.mancante}
              onClick={() => setEditItem(ei => ({ ...ei, mancante: !ei.mancante }))}
              style={{ width:'100%', marginBottom:12, padding:'11px 14px', borderRadius:10, display:'flex', alignItems:'center', justifyContent:'space-between',
                background: editItem.mancante ? 'rgba(234,88,12,0.08)' : 'var(--card2)',
                border: editItem.mancante ? '1.5px solid rgba(234,88,12,0.35)' : '1.5px solid var(--border)',
              }}
            >
              <span style={{ fontSize:13, fontWeight:700, color: editItem.mancante ? '#ea580c' : 'var(--text2)' }}>{t('eventDetail.missingItem')}</span>
              <span style={{ width:36, height:20, borderRadius:10, background: editItem.mancante ? '#ea580c' : 'var(--border)', display:'flex', alignItems:'center', padding:'0 3px', transition:'background 0.2s', justifyContent: editItem.mancante ? 'flex-end' : 'flex-start' }}>
                <span style={{ width:14, height:14, borderRadius:'50%', background:'white', display:'block' }} />
              </span>
            </button>

            <SaveButton
              onSave={() => saveItemEdit(editItem, { keepOpen: true })}
              onDone={itemEditDrag.close}
              onError={itemEditDrag.triggerJiggle}
              className="btn btn-primary btn-full"
              style={{ marginTop:8 }}>
              {t('eventDetail.save')}
            </SaveButton>

            <PendingButton
              onClick={async () => { if (await removeFromEvent(editItem.id) !== false) setEditItem(null) }}
              style={{ width:'100%', marginTop:10, padding:'12px', borderRadius:10, background:'rgba(248,113,113,0.10)', border:'1px solid rgba(248,113,113,0.25)', color:'var(--red)', fontWeight:700, fontSize:14 }}>
              {t('eventDetail.removeFromList')}
            </PendingButton>

            {/* Cronologia — chi ha aggiunto/caricato/segnato mancante questo
                oggetto, letta da itemActivity (vedi src/utils/itemActivity.js). */}
            {(() => {
              const itemHistory = activityLog.filter(a => a.itemId === editItem.id)
              if (itemHistory.length === 0) return null
              const ACTIVITY_COLORS = {
                added:'var(--blue)', removed:'var(--red)',
                pronto:'#059669', unpronto:'var(--text3)',
                loaded:'var(--accent2)', unloaded:'var(--text3)',
                returned:'var(--green)', unreturned:'var(--text3)',
                missing:'#ea580c', unmissing:'var(--text3)',
              }
              return (
                <div style={{ marginTop:20, paddingTop:16, borderTop:'1px solid var(--border)' }}>
                  <p style={{ fontSize:12, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:10 }}>{t('eventDetail.historyTitle')}</p>
                  <div style={{ display:'flex', flexDirection:'column', gap:10, maxHeight:220, overflowY:'auto' }}>
                    {itemHistory.map(entry => (
                      <div key={entry.id} style={{ display:'flex', alignItems:'flex-start', gap:9 }}>
                        <span style={{ width:8, height:8, borderRadius:'50%', background: ACTIVITY_COLORS[entry.action] || 'var(--text3)', flexShrink:0, marginTop:5 }} />
                        <div style={{ flex:1, minWidth:0 }}>
                          <p style={{ fontSize:13, fontWeight:600 }}>
                            {t(`eventDetail.activity_${entry.action}`, { name: entry.userName || t('eventDetail.unknownUser') })}
                          </p>
                          <p style={{ fontSize:11, color:'var(--text2)', marginTop:1 }}>
                            {entry.createdAt?.toDate ? formatDate(entry.createdAt.toDate(), { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }, i18n.language) : t('eventDetail.historyJustNow')}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })()}
          </div>
        </div>
      )}
    </div>
  )
}

// Riga suggerimento con swipe-to-dismiss in stile Mail — vedi useSwipeDismiss.
// Uno scarto libera subito lo slot per il prossimo suggerimento migliore
// (il chiamante lo toglie dal ranking, non solo dal render) e alimenta il
// contatore sul catalogo che smorza i suggerimenti ripetutamente ignorati.
function DismissibleSuggestion({ item, children, onDismiss }) {
  const { t } = useTranslation()
  const swipe = useSwipeDismiss(onDismiss)
  return (
    <div style={{ position:'relative', overflow:'hidden' }}>
      {/* Il rosso riempie TUTTO lo spazio che si apre durante il trascinamento,
          non solo la larghezza del bottone finale — altrimenti a metà swipe
          si vedrebbe uno spicchio "vuoto" prima del rosso, non un vero buco
          rosso come lo swipe-to-delete di Mail. */}
      <div style={{ position:'absolute', inset:0, background:'var(--red)' }}>
        <button
          type="button"
          onClick={swipe.commit}
          aria-label={t('eventDetail.suggestionDismissAria', { name: item.name })}
          style={{ width:'100%', height:'100%', background:'transparent', color:'#fff', border:'none', display:'flex', alignItems:'center', justifyContent:'flex-end', paddingRight:22 }}
        >
          <span style={{ fontSize:12.5, fontWeight:800 }}>{t('eventDetail.suggestionDismiss')}</span>
        </button>
      </div>
      <div ref={swipe.rowRef} {...swipe.rowProps} style={{ position:'relative', background:'var(--card)', touchAction:'pan-y' }}>
        {children}
        {swipe.revealed && (
          <div
            onClick={swipe.close}
            role="button"
            aria-label={t('common.close')}
            style={{ position:'absolute', inset:0 }}
          />
        )}
      </div>
    </div>
  )
}

// Quantità digitabile, con un calcolo "nascosto": scrivendo "6x5" (anche "6×5",
// "6*5" o più fattori, "2x3x4") la quantità diventa il prodotto — comodo per
// cavi, americane e simili contati a gruppi. Si vede il risultato appena si
// esce dal campo, si preme Invio o si scrive "=". Mentre si scrive il testo
// resta quello digitato (altrimenti "6x" non si potrebbe nemmeno completare).
// Tastiera di testo (non numerica): su telefono la "x" non esiste in quella
// numerica.
const QTY_EXPR = /^\s*\d+(\s*[x×*]\s*\d+)+\s*$/i
// Prodotto grezzo se `text` è un calcolo completo ("6x5"), altrimenti null.
function qtyProduct(text) {
  const expr = text.replace(/=\s*$/, '')
  if (!QTY_EXPR.test(expr)) return null
  return expr.split(/[x×*]/i).reduce((acc, n) => acc * (parseInt(n, 10) || 0), 1)
}
function parseQty(text, max) {
  const cap = Math.max(1, Math.min(max, 9999))
  const product = qtyProduct(text)
  if (product !== null) return Math.min(cap, Math.max(1, product))
  const n = parseInt(text, 10)
  return Math.min(cap, Math.max(1, Number.isNaN(n) ? 1 : n))
}
// `wrapStyle`: stile del contenitore (serve a `flex:1` quando il campo deve
// allargarsi). Mentre c'è un calcolo completo in corso, un'etichetta "= 30"
// sopra il campo mostra già il risultato (con "max" se è stato limitato).
function QtyInput({ value, max, onChange, wrapStyle, ...rest }) {
  const [text, setText] = useState(null) // null = non in modifica, mostra `value`
  const commit = () => { if (text !== null) { onChange(parseQty(text, max)); setText(null) } }
  const product = text !== null ? qtyProduct(text) : null
  const preview = product !== null ? parseQty(text, max) : null
  return (
    <span style={{ position:'relative', display:'inline-flex', ...wrapStyle }}>
      <input type="text" inputMode="text" autoComplete="off" enterKeyHint="done" placeholder="6x5" {...rest}
        value={text ?? String(value)}
        onFocus={e => { setText(value === 1 ? '' : String(value)); e.target.select() }}
        onChange={e => {
          const raw = e.target.value.replace(/[^0-9x×*=\s]/gi, '')
          if (raw.endsWith('=')) { onChange(parseQty(raw, max)); setText(null); return }
          setText(raw)
          // Numero semplice o calcolo già completo: aggiorna subito la quantità
          if (!/[x×*]\s*$/i.test(raw) && raw.trim()) onChange(parseQty(raw, max))
        }}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); e.target.blur() } }} />
      {preview !== null && (
        <span aria-live="polite" style={{ position:'absolute', bottom:'100%', left:'50%', transform:'translateX(-50%)', marginBottom:6, padding:'3px 9px', borderRadius:10, background:'#1a1a1a', color:'#fff', fontSize:12, fontWeight:800, whiteSpace:'nowrap', pointerEvents:'none', zIndex:5 }}>
          = {preview}{product > preview ? ' (max)' : ''}
        </span>
      )}
    </span>
  )
}

// inCart = scelto adesso (la quantità si può ancora cambiare); inListQty = già nella lista di destinazione.
// In entrambi i casi la riga è colorata e lo dice a parole.
//
// Oggetto GIÀ IN LISTA: il numero mostra il totale (3), il bottoncino è una spunta verde = "è a posto così".
// Cambiando il numero (non sotto quello già in lista) la spunta torna un "+": toccandolo si aggiungono solo i pezzi
// in più al carrello (+2) e, alla conferma, si sommano alla riga esistente (3 → 5). Sotto il numero già in lista non
// si scende: per togliere pezzi c'è la modifica della riga.
function AddItemRow({ item, onAdd, onRemove, icon, inCart, cartQty, inListQty = 0 }) {
  const { t } = useTranslation()
  const inList = inListQty > 0
  // quanti pezzi in più sono già nel carrello per questa riga già in lista
  const addedExtra = inList && inCart ? (cartQty || 0) : 0
  const [qty, setQty] = useState(inList ? inListQty + addedExtra : (cartQty || 1))
  // Tetto = quantità TOTALE in magazzino, non quella disponibile ora: la
  // disponibilità in tempo reale può essere già ridotta da un altro evento
  // in corso, ma questo non deve impedire di pianificarne uno futuro — a
  // quello ci pensa l'avviso di disponibilità insufficiente al momento di
  // confermare (vedi confirmCart), non un tetto rigido qui sullo stepper.
  const max = item.totalQty ?? item.availableQty ?? 1

  // Sincronizza qty se l'utente cambia nel carrello
  useEffect(() => {
    if (inList) setQty(inListQty + addedExtra)
    else if (cartQty) setQty(cartQty)
  }, [cartQty, inList, inListQty, addedExtra])

  const handleAdd = () => {
    if (!inList) { onAdd(item, qty); return }
    const extra = qty - inListQty
    if (extra > 0) onAdd(item, extra)
    else if (inCart) onRemove?.(item.id)
  }
  // Già in lista: la spunta resta finché il numero coincide con quanto è già deciso; appena cambia diventa "+"
  const dirty = inList && qty !== inListQty + addedExtra
  const setRowQty = q => {
    const next = inList ? Math.max(inListQty, q) : q
    setQty(next)
    if (inCart && !inList) onAdd(item, next)
  }
  const pendingExtra = inList ? qty - inListQty : 0

  return (
    <div className="item-row" style={{ padding:'12px 16px', background: inCart || inListQty > 0 ? 'rgba(26,158,92,0.13)' : 'transparent', borderLeft: inCart || inListQty > 0 ? '3px solid var(--green)' : '3px solid transparent' }}>
      <div className="item-icon" style={{ fontSize:18, flexShrink:0 }}>{icon}</div>
      <div style={{ flex:1, minWidth:0 }}>
        <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:2, flexWrap:'wrap' }}>
          <p style={{ fontWeight:700, fontSize:14 }}>{item.name}</p>
          {(inCart || inListQty > 0) && (
            <span style={{ background:'var(--green)', color:'#fff', borderRadius:6, padding:'2px 7px', fontSize:10.5, fontWeight:800, whiteSpace:'nowrap' }}>
              {inList ? t('eventDetail.alreadyInListBadge', { qty: inListQty }) : t('eventDetail.alreadySelectedBadge', { qty: cartQty })}
            </span>
          )}
          {inList && pendingExtra > 0 && (
            <span style={{ background: dirty ? 'rgba(230,57,70,0.12)' : 'rgba(26,158,92,0.18)', color: dirty ? 'var(--accent)' : 'var(--green)', borderRadius:6, padding:'2px 7px', fontSize:10.5, fontWeight:800, maxWidth:'100%' }}>
              {t('eventDetail.addMoreBadge', { count: pendingExtra, total: qty })}
            </span>
          )}
          {/* Un solo badge, come nell'elenco Magazzino (Inventory.jsx): isBundle
              è l'unico flag che un kit riceve davvero oggi (isKit/kitSize sono
              di un vecchio sistema più semplice, mai più scritto da nessuna
              UI attuale — vedi la nota su item.isKit qui sotto per l'unico
              posto dove conta ancora) — avere anche il vecchio badge "🧰
              BUNDLE" qui duplicava l'etichetta sugli stessi kit. */}
          {item.isBundle && <span style={{ background:'rgba(245,166,35,0.15)', color:'var(--accent2)', border:'1px solid rgba(245,166,35,0.3)', borderRadius:6, padding:'2px 7px', fontSize:10, fontWeight:800, display:'inline-flex', alignItems:'center', gap:3 }}><Kit size={11} /> KIT</span>}
        </div>
        <p style={{ color:'var(--text2)', fontSize:12 }}>
          {[item.brand, item.model].filter(Boolean).join(' ')}
          {' '}
          {item.isBundle && item.components
            ? t('eventDetail.componentsCount', { count: item.components.length })
            : item.isKit && item.kitSize
            ? t('eventDetail.kitsAvailable', { count: item.availableQty ?? item.totalQty, pieces: (item.availableQty ?? item.totalQty) * item.kitSize })
            : t('eventDetail.availableShort', { count: item.availableQty ?? item.totalQty })}
          {item.category === 'Consumabili' && item.consumableUnit && item.consumableUnit !== 'pezzi' && ` (${t(`inventory.unitShort_${item.consumableUnit}`)})`}
        </p>
        {item.location && (
          <div style={{ display:'inline-flex', alignItems:'center', gap:4, marginTop:5, background:'rgba(79,195,247,0.10)', border:'1px solid rgba(79,195,247,0.22)', borderRadius:6, padding:'2px 8px' }}>
            <span style={{ fontSize:11 }}>📍</span>
            <span style={{ color:'var(--blue)', fontSize:11, fontWeight:700 }}>{item.location}</span>
          </div>
        )}
      </div>
      <div style={{ display:'flex', alignItems:'center', gap:8, flexShrink:0 }}>
        <div className="qty-ctrl">
          <button onClick={() => setRowQty(Math.max(inList ? inListQty : 1, qty-1))}>−</button>
          <QtyInput value={qty} max={Math.max(max, inListQty)} aria-label={t('eventDetail.qtyInputAria')}
            onChange={setRowQty} />
          <button onClick={() => setRowQty(Math.min(Math.max(1, max, inListQty), qty+1))}>+</button>
        </div>
        {(() => {
          // Già in lista e a posto → spunta; cambiato → "+". Oggetto nuovo: come sempre (spunta se nel carrello).
          const showCheck = inList ? !dirty : inCart
          return (
            <button
              onClick={handleAdd}
              disabled={inList && !dirty}
              aria-label={showCheck ? t('eventDetail.alreadyInListBadge', { qty: inListQty || cartQty }) : t('eventDetail.addMoreAria')}
              style={{
                width:34, height:34, borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0,
                background: showCheck ? 'var(--green)' : 'var(--accent)',
                color: 'white',
                transition: 'all 0.15s',
                ...(inList && !dirty ? { opacity:1, cursor:'default' } : {}),
              }}
            >
              {showCheck ? <Check size={16} /> : <Plus size={18} />}
            </button>
          )
        })()}
      </div>
    </div>
  )
}

// Riga lista evento con location live
function EventItemRow({ item, location, warehouseNotes, onRemove, onEdit, vehicles, externalVehicles, onSetVehicle, onRequestExternalVehicle, bulkMode, bulkSelected, flash, onBulkToggle, onLongPressSelect, allItems, event, otherEvents }) {
  const { t } = useTranslation()
  const { iconOf } = useCategories()
  // Pressione prolungata (soprattutto da cellulare): entra in selezione con
  // questa riga già scelta, senza dover risalire al bottone "Seleziona" in
  // alto. Se si è già in selezione il long press non fa nulla di diverso dal
  // tap normale (che già alterna la spunta), quindi qui è un no-op.
  const longPress = useLongPress(
    () => { if (!bulkMode) onLongPressSelect(item.id) },
    e => bulkMode ? onBulkToggle(item.id, e.shiftKey) : onEdit({ id: item.id, name: item.name, qty: item.qty || 1, eventNote: item.eventNote || '', mancante: item.mancante || false, wasMancante: item.mancante || false, isBundle: item.isBundle || false, isExtra: item.isExtra || false, itemRef: item.itemRef || item.id, instanceNumbers: item.instanceNumbers || [], hadInstances: (item.instanceNumbers || []).length > 0, listId: rowListId(item) })
  )
  const vehicle = vehicles.find(v => v.id === item.vehicleId)
  const externalVehicleName = item.externalVehicleId ? (externalVehicles.find(v => v.id === item.externalVehicleId)?.name || item.externalVehicleName) : null
  const vehicleConflict = vehicle
    ? vehicleConflictEvent(vehicle.id, event, otherEvents)
    : item.externalVehicleId ? externalVehicleConflictEvent(item.externalVehicleId, event, otherEvents) : null
  const vehicleBusy = !!vehicleConflict
  // Stato di sola lettura pronto/carico/rientro — si aggiorna dallo scanner
  // (Avvia carico), qui è solo un riepilogo, non un controllo.
  const itemStatus = item.returned && item.returnedBroken
    ? { label: t('workerScanner.returnedBrokenBadge'), bg:'rgba(255,82,82,0.15)', color:'var(--red)' }
    : item.returned
    ? { label: t('eventDetail.returnedButton'), bg:'rgba(105,240,174,0.15)', color:'var(--green)' }
    : item.loaded
    ? { label: t('eventDetail.loadedButton'), bg:'rgba(245,166,35,0.15)', color:'var(--accent2)' }
    : item.pronto
    ? { label: t('eventDetail.readyDone'), bg:'rgba(5,150,105,0.15)', color:'#059669' }
    : { label: t('eventDetail.statusPending'), bg:'var(--card2)', color:'var(--text3)' }

  // Unità fisiche assegnate a questa riga (kit o oggetto singolo) — lette in
  // tempo reale dal documento in magazzino, così se un baule viene segnato
  // incompleto l'avviso compare qui automaticamente (vedi kitInstances.js).
  const catalogItem = allItems.find(i => i.id === (item.itemRef || item.id)) || null
  const assignedInstances = catalogItem
    ? (catalogItem.instances || []).filter(inst => (item.instanceNumbers || []).includes(inst.number))
    : []
  const damagedInstances = assignedInstances.filter(inst => (inst.brokenComponents || []).length > 0)
  // Stessa unità reale del catalogo (pezzi/metri/rotoli) — un consumabile
  // in metri non deve leggersi come se fosse a pezzi, vedi WorkerScanner.jsx.
  const qtyUnitLabel = item.category === 'Consumabili'
    ? t(`inventory.unitShort_${catalogItem?.consumableUnit || 'pezzi'}`)
    : t('inventory.unitShort_pezzi')

  return (
    <div data-row-id={item.id} className={flash ? 'row-flash' : undefined} style={{ borderBottom:'1px solid var(--border)', background: bulkSelected ? 'rgba(216,56,63,0.06)' : item.mancante ? 'rgba(234,88,12,0.04)' : 'transparent', borderLeft: bulkSelected ? '3px solid var(--accent)' : item.mancante ? '3px solid #ea580c' : '3px solid transparent' }}>
      <div style={{ padding:'14px 16px', display:'flex', alignItems:'center', gap:12 }}>
        {/* Icona + testo — anche bottone reale per l'apertura da tastiera
            (le azioni a destra restano bottoni separati, non annidati qui). */}
        <button type="button"
          className="btn-no-anim"
          {...longPress}
          onMouseDown={e => { if (bulkMode && e.shiftKey) e.preventDefault(); longPress.onMouseDown(e) }}
          aria-label={bulkMode ? t('eventDetail.bulkToggleAria', { name: item.name }) : t('eventDetail.editItemAria', { name: item.name })}
          aria-pressed={bulkMode ? bulkSelected : undefined}
          style={{
            flex:1, minWidth:0, display:'flex', alignItems:'center', gap:12, background:'transparent', border:'none', padding:0, margin:0, textAlign:'left', font:'inherit', color:'inherit', cursor:'pointer',
            // La pressione prolungata (useLongPress) altrimenti viene
            // "rubata" dalla selezione testo nativa di iOS/Android, che apre
            // il menu Copia/Incolla sopra al dito invece di far scattare la
            // selezione multipla — e quel popup porta con sé lo scroll della
            // pagina per mostrarsi, la "risalita" improvvisa.
            WebkitTapHighlightColor:'transparent', WebkitTouchCallout:'none', WebkitUserSelect:'none', userSelect:'none', touchAction:'manipulation',
          }}
        >
        {bulkMode && (
          <div className="rc-select-checkbox" style={{
            width:22, height:22, borderRadius:6, flexShrink:0,
            border: `2px solid ${bulkSelected ? 'var(--accent)' : 'var(--border)'}`,
            background: bulkSelected ? 'var(--accent)' : 'transparent',
            display:'flex', alignItems:'center', justifyContent:'center', color:'white', fontSize:14, fontWeight:900,
          }}>
            {bulkSelected ? '✓' : ''}
          </div>
        )}
        <div style={{ display:'flex', alignItems:'center', gap:12, flex:1, minWidth:0, opacity: item.loaded ? 0.45 : 1, transition:'opacity 0.3s' }}>
        <div style={{ fontSize:24 }}>{iconOf(item.category)}</div>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:4, flexWrap:'wrap' }}>
            <p style={{ fontWeight:700, fontSize:15 }}>{item.name}</p>
            {item.isExtra && (
              <span style={{ background:'rgba(245,166,35,0.15)', color:'var(--accent2)', border:'1px solid rgba(245,166,35,0.35)', borderRadius:6, padding:'1px 7px', fontSize:10, fontWeight:800, flexShrink:0 }}>EXTRA</span>
            )}
            {item.mancante && (
              <span style={{ background:'rgba(234,88,12,0.12)', color:'#ea580c', border:'1px solid rgba(234,88,12,0.3)', borderRadius:6, padding:'1px 7px', fontSize:10, fontWeight:800, flexShrink:0 }}>⚠️ MANCA</span>
            )}
            {vehicle && (
              <span title={vehicleConflict ? t('eventDetail.vehicleBusyTooltip', { eventName: vehicleConflict.name }) : undefined} style={{ background: vehicleBusy ? 'rgba(216,56,63,0.12)' : `${vehicle.color || 'var(--blue)'}22`, color: vehicleBusy ? 'var(--red)' : (vehicle.color || 'var(--blue)'), border: `1px solid ${vehicleBusy ? 'rgba(216,56,63,0.35)' : `${vehicle.color || 'var(--blue)'}55`}`, borderRadius:6, padding:'1px 7px', fontSize:10, fontWeight:800, flexShrink:0 }}>{vehicleBusy ? '⚠️' : (vehicle.emoji || vehicle.name?.trim()?.charAt(0)?.toUpperCase() || '🚐')} {vehicle.name}</span>
            )}
            {!vehicle && externalVehicleName && (
              <span title={vehicleConflict ? t('eventDetail.vehicleBusyTooltip', { eventName: vehicleConflict.name }) : t('eventDetail.externalVehicleBadgeHint')} style={{ background: vehicleBusy ? 'rgba(216,56,63,0.12)' : 'rgba(124,111,205,0.14)', color: vehicleBusy ? 'var(--red)' : '#7c6fcd', border: `1px solid ${vehicleBusy ? 'rgba(216,56,63,0.35)' : 'rgba(124,111,205,0.4)'}`, borderRadius:6, padding:'1px 7px', fontSize:10, fontWeight:800, flexShrink:0 }}>{vehicleBusy ? '⚠️' : '🚐'} {externalVehicleName}</span>
            )}
            {(item.instanceNumbers || []).length > 0 && (
              <span style={{
                background: damagedInstances.length ? 'rgba(248,113,113,0.15)' : 'rgba(148,163,184,0.15)',
                color: damagedInstances.length ? 'var(--red)' : 'var(--text2)',
                border: `1px solid ${damagedInstances.length ? 'rgba(248,113,113,0.35)' : 'var(--border)'}`,
                borderRadius:6, padding:'1px 7px', fontSize:10, fontWeight:800, flexShrink:0, display:'inline-flex', alignItems:'center', gap:3,
              }}>
                {damagedInstances.length > 0 && <Warn size={10} />} {t('eventDetail.kitInstancesBadge', { numbers: item.instanceNumbers.join(', ') })}
              </span>
            )}
          </div>
          <p style={{ color:'var(--text2)', fontSize:13 }}>{item.qty || 1} {qtyUnitLabel}</p>
          {item.eventNote ? (
            <p style={{ color:'var(--accent2)', fontSize:12, marginTop:3, fontStyle:'italic' }}>📝 {item.eventNote}</p>
          ) : warehouseNotes ? (
            <p style={{ color:'var(--text3)', fontSize:11, marginTop:3, fontStyle:'italic' }}>💡 {warehouseNotes}</p>
          ) : null}
          {damagedInstances.length > 0 && (
            <p style={{ color:'var(--red)', fontSize:11, marginTop:3, lineHeight:1.4 }}>
              <Warn size={10} />{' '}
              {damagedInstances.map(inst => t('eventDetail.kitInstanceIssue', {
                number: inst.number,
                names: inst.brokenComponents.map(b => catalogItem?.components?.find(c => c.itemId === b.itemId)?.name || '?').join(', '),
              })).join(' · ')}
            </p>
          )}
          {location ? (
            <div style={{ display:'inline-flex', alignItems:'center', gap:4, marginTop:5, background:'rgba(79,195,247,0.10)', border:'1px solid rgba(79,195,247,0.22)', borderRadius:6, padding:'3px 8px' }}>
              <span style={{ fontSize:11 }}>📍</span>
              <span style={{ color:'var(--blue)', fontSize:12, fontWeight:700 }}>{location}</span>
            </div>
          ) : (
            <p style={{ color:'var(--text3)', fontSize:11, marginTop:4, fontStyle:'italic' }}>{t('eventDetail.positionNotSpecified')}</p>
          )}
        </div>
        </div>
        </button>
        {!bulkMode && (
        <div style={{ display:'flex', flexDirection:'column', gap:6, alignItems:'flex-end' }} onClick={e => e.stopPropagation()}>
          {/* Sola lettura: pronto/carico/rientro si spuntano dallo scanner
              (Avvia carico), non più da qui — avere due punti che scrivono
              lo stesso stato creava confusione senza motivo, dato che
              l'admin ha comunque la stessa pagina scanner a disposizione. */}
          <span style={{
            minHeight:28, display:'flex', alignItems:'center', justifyContent:'center',
            background: itemStatus.bg, color: itemStatus.color,
            borderRadius:8, padding:'5px 10px', fontSize:12, fontWeight:700, whiteSpace:'nowrap',
          }}>
            {itemStatus.label}
          </span>
        </div>
        )}
      </div>
    </div>
  )
}
