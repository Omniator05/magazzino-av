import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../context/AuthContext'
import { useConfirm } from '../context/ConfirmProvider'
import { db } from '../firebase'
import { collection, query, orderBy, onSnapshot, addDoc, updateDoc, deleteDoc, doc, where, serverTimestamp } from 'firebase/firestore'
import { Pin, User, Calendar, Wrench, Check, List, Clock } from '../components/Icon'
import { eventHoursLabel, phaseHoursLabel, isRentLastDay, endsAfterMidnight } from '../utils/assignmentTimes'
import { assigneesOnDay } from '../utils/workerAssignment'
import AssigneeAvatars from '../components/AssigneeAvatars'
import MonthPager from '../components/MonthPager'
import { formatDate, capitalize } from '../utils/formatDate'
import { useModalDrag } from '../hooks/useModalDrag'
import { useModalScrollLock } from '../hooks/useModalScrollLock'
import { useIsMobile } from '../hooks/useIsMobile'
import DateRangeField from '../components/DateRangeField'
import TimeField from '../components/TimeField'
import Toast from '../components/Toast'
import EventSummaryModal from '../components/EventSummaryModal'
import TaskSummaryModal from '../components/TaskSummaryModal'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { awaitIfOnline } from '../utils/offlineSave'
import { notifyTeamPush } from '../utils/pushNotifications'
import SegmentedControl from '../components/SegmentedControl'
import AbsenceTypeBadge, { absenceTypeOptions } from '../components/AbsenceTypeBadge'

// Lun→Dom a partire da un lunedì noto: dà le iniziali dei giorni nella lingua attiva
const WEEKDAY_ANCHOR = new Date(2024, 0, 1)
function getWeekdayLabels(lang) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(WEEKDAY_ANCHOR)
    d.setDate(WEEKDAY_ANCHOR.getDate() + i)
    return formatDate(d, { weekday: 'narrow' }, lang)
  })
}

function getMonthGrid(year, month) {
  const firstDay = new Date(year, month, 1)
  const startOffset = (firstDay.getDay() + 6) % 7
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const daysInPrevMonth = new Date(year, month, 0).getDate()

  const cells = []
  for (let i = startOffset - 1; i >= 0; i--) {
    cells.push({ day: daysInPrevMonth - i, current: false, dateObj: new Date(year, month - 1, daysInPrevMonth - i) })
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ day: d, current: true, dateObj: new Date(year, month, d) })
  }
  let nextDay = 1
  while (cells.length % 7 !== 0) {
    cells.push({ day: nextDay, current: false, dateObj: new Date(year, month + 1, nextDay) })
    nextDay++
  }
  return cells
}

function toDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

export default function WorkerCalendar() {
  const { t, i18n } = useTranslation()
  const { user, profile, teamId } = useAuth()
  const confirm = useConfirm()
  const isOnline = useOnlineStatus()
  const today = new Date()
  const todayStr = toDateStr(today)
  const WEEKDAYS = getWeekdayLabels(i18n.language)
  const [cursor, setCursor] = useState({ year: today.getFullYear(), month: today.getMonth() })
  const [allEvents, setAllEvents] = useState([])
  const [googleEvents, setGoogleEvents] = useState([])
  const [unavailability, setUnavailability] = useState([])
  const [selectedDate, setSelectedDate] = useState(todayStr)
  const [toast, setToast] = useState('')
  const showToast = (msg) => { setToast(msg); setTimeout(() => setToast(''), 4000) }
  // Riepilogo evento al tap — stesso componente e stesso comportamento
  // dell'admin (Calendar.jsx), invece di saltare dritti alla lista di
  // carico. Servono anche workers (per risolvere i nomi degli assegnati,
  // non solo "io sì/no") e i blocchi orari della timeline "Assegna
  // personale" (assignmentBlocks), per mostrare l'orario quando c'è.
  const [workers, setWorkers] = useState([])
  const [assignmentBlocks, setAssignmentBlocks] = useState([])
  const [summaryEvent, setSummaryEvent] = useState(null)
  const [summaryTask, setSummaryTask] = useState(null)

  // Flusso "Segnala assenza"
  const [reportMode, setReportMode] = useState(false)
  const [rangeStart, setRangeStart] = useState(null)
  const [hoverDate, setHoverDate] = useState(null) // anteprima range stile "booking" al passaggio del mouse
  const [pendingRange, setPendingRange] = useState(null)
  const [reasonInput, setReasonInput] = useState('')
  const [typeInput, setTypeInput] = useState('ferie')
  // Assenza di qualche ora invece che tutto il giorno (es. "non ci sarò la
  // mattina") — solo per un giorno singolo, vedi gating nel modal sotto.
  const [allDayInput, setAllDayInput] = useState(true)
  const [startTimeInput, setStartTimeInput] = useState('')
  const [endTimeInput, setEndTimeInput] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [savingUnavail, setSavingUnavail] = useState(false)
  const [unavailOpen, setUnavailOpen] = useState(false)
  // Su computer/tablet (postazione compresa) la pagina non scorre: scorre solo il calendario sotto l'intestazione,
  // come in Calendar.jsx lato admin, così l'ultima settimana del mese non finisce sotto la barra delle schede.
  const isMobile = useIsMobile()
  useModalScrollLock(!!pendingRange || !isMobile)

  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'events'), where('teamId', '==', teamId), orderBy('date'))
    return onSnapshot(q, snap => {
      // `archived` (solo i rent/install chiusi, vedi Calendar.jsx per lo
      // stesso cambiamento) non va più tolto da qui: resta visibile sul suo
      // giorno in calendario invece di sparire del tutto dopo la chiusura.
      setAllEvents(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    })
  }, [teamId])

  useEffect(() => {
    if (!user || !teamId) return
    const q = query(collection(db, 'unavailability'), where('teamId', '==', teamId), where('workerId', '==', user.uid))
    return onSnapshot(q, snap => {
      setUnavailability(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    })
  }, [user, teamId])

  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'profiles'), where('teamId', '==', teamId), orderBy('name'))
    return onSnapshot(q, snap => {
      setWorkers(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => (p.role === 'worker' || p.role === 'admin' || p.role === 'freelance') && !p.isStation))
    })
  }, [teamId])

  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'assignmentBlocks'), where('teamId', '==', teamId))
    return onSnapshot(q, snap => setAssignmentBlocks(snap.docs.map(d => ({ id: d.id, ...d.data() }))))
  }, [teamId])

  // Eventi importati da Google Calendar (sync giornaliero in sola lettura, vedi /api/sync-google-calendar)
  useEffect(() => {
    if (!teamId) return
    const q = query(collection(db, 'googleCalendarEvents'), where('teamId', '==', teamId), orderBy('date'))
    return onSnapshot(q, snap => {
      setGoogleEvents(snap.docs.map(d => ({ id: d.id, ...d.data() })))
    })
  }, [teamId])

  // ESC chiude il modal di conferma assenza
  useEffect(() => {
    if (!pendingRange) return
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setPendingRange(null)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [pendingRange])

  const isAssignedToMe = (ev) => (ev.assignedWorkers || []).includes(user?.uid)
  const isUnavailable = (dStr) => unavailability.some(u => dStr >= u.startDate && dStr <= u.endDate)

  const PHASE_META = {
    montaggio:  { color: '#2563eb', label: t('calendar.legendAssembly') },
    smontaggio: { color: '#ea580c', label: t('calendar.legendDisassembly') },
  }

  // Tutti gli "elementi" che toccano un giorno: l'evento (data inizio) + le fasi
  // (montaggio/smontaggio). Per un magazziniere il colore del PUNTINO conta
  // una cosa sola — rosso se assegnato a lui, blu altrimenti — anche nei
  // giorni di sola fase: niente colori extra per montaggio/smontaggio senza
  // una legenda che li spieghi. `phaseLabel`/`phaseColor` restano comunque
  // sull'item: servono al badge testuale (già autoesplicativo, ha la scritta)
  // nel pannello del giorno selezionato più sotto, non al puntino nella griglia.
  const dayItems = (dStr) => {
    const items = []
    allEvents.forEach(e => {
      if (!e.date) return
      const assigned = isAssignedToMe(e)
      const color = assigned ? 'var(--accent)' : 'var(--blue)'
      const end = e.dateEnd && e.dateEnd >= e.date ? e.dateEnd : e.date
      if (dStr >= e.date && dStr <= end) {
        items.push({ event: e, assigned, color })
      }
      if (e.phases) {
        Object.entries(e.phases).forEach(([k, v]) => {
          if (v === dStr && PHASE_META[k]) {
            items.push({ event: e, assigned, color, phaseKey: k, phaseLabel: PHASE_META[k].label, phaseColor: PHASE_META[k].color })
          }
        })
      }
    })
    return items
  }

  // Attività libere (assegnate da "Assegna personale", senza evento) che
  // riguardano ME in un giorno, con il MIO orario e la MIA nota: un cambio di
  // orario fatto dall'admin si vede qui subito. Una che scavalca la
  // mezzanotte (fine ≤ inizio) compare anche il giorno dopo, come "continua".
  const myTasksOn = (dStr) => {
    const out = []
    assignmentBlocks.forEach(b => {
      if (b.eventId || b.workerId !== user?.uid) return
      if (b.date === dStr) out.push({ block: b, cont: false })
      else if (b.endTime <= b.startTime && toDateStr(new Date(new Date(b.date + 'T12:00:00').getTime() + 86400000)) === dStr) out.push({ block: b, cont: true })
    })
    return out.sort((a, b) => (a.cont ? '00:00' : a.block.startTime).localeCompare(b.cont ? '00:00' : b.block.startTime))
  }
  const openMyTask = (b) => setSummaryTask({
    ...b,
    assigned: assignmentBlocks.filter(x => !x.eventId && (x.taskGroupId || x.id) === (b.taskGroupId || b.id)),
  })

  // Eventi Google Calendar che toccano un giorno (multi-giorno se dateEnd è impostata)
  const dayGoogleEvents = (dStr) => googleEvents.filter(e => {
    if (!e.date) return false
    const end = e.dateEnd && e.dateEnd >= e.date ? e.dateEnd : e.date
    return dStr >= e.date && dStr <= end
  })

  const goPrevMonth = () => setCursor(c => c.month === 0 ? { year: c.year - 1, month: 11 } : { year: c.year, month: c.month - 1 })
  const goNextMonth = () => setCursor(c => c.month === 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: c.month + 1 })
  const goToday = () => { setCursor({ year: today.getFullYear(), month: today.getMonth() }); setSelectedDate(todayStr) }

  const startReportMode = () => {
    setReportMode(true)
    setRangeStart(null)
    setHoverDate(null)
    setSelectedDate(null)
  }
  const cancelReportMode = () => {
    setReportMode(false)
    setRangeStart(null)
    setHoverDate(null)
    setSelectedDate(todayStr)
  }

  const handleDayTap = (dStr) => {
    if (reportMode) {
      if (!rangeStart) {
        setRangeStart(dStr)
      } else {
        const start = dStr < rangeStart ? dStr : rangeStart
        const end   = dStr < rangeStart ? rangeStart : dStr
        setPendingRange({ start, end })
        setReportMode(false)
        setRangeStart(null)
        setHoverDate(null)
      }
    } else {
      setSelectedDate(dStr)
    }
  }

  const confirmUnavailability = async () => {
    if (!pendingRange || !user) return
    setSavingUnavail(true)
    try {
      // Le ore hanno senso solo su un giorno singolo — se l'intervallo è poi
      // stato allargato a più giorni dopo aver attivato "solo alcune ore"
      // (il campo sparisce, ma allDayInput resta quello di prima), qui si
      // forza comunque "tutto il giorno" invece di salvare ore non più valide.
      const allDay = pendingRange.end !== pendingRange.start || allDayInput !== false
      const data = {
        startDate: pendingRange.start,
        endDate: pendingRange.end,
        reason: reasonInput.trim(),
        type: typeInput || 'altro',
        allDay,
        startTime: allDay ? null : (startTimeInput || null),
        endTime: allDay ? null : (endTimeInput || null),
      }
      if (editingId) {
        // awaitIfOnline: offline non aspettiamo la conferma del server
        // (arriva solo al ritorno della rete) — il dato è già in coda in
        // locale, il modal si chiude subito con un avviso invece di
        // restare bloccato.
        await awaitIfOnline(updateDoc(doc(db, 'unavailability', editingId), data), isOnline)
      } else {
        await awaitIfOnline(addDoc(collection(db, 'unavailability'), {
          ...data, workerId: user.uid, teamId, createdAt: serverTimestamp(),
        }), isOnline)
        // Avvisa l'admin (badge in-app + push immediata + email best-effort)
        // — stesso meccanismo di Calendar.jsx (lì serve solo quando è un
        // worker a segnalare, qui siamo sempre un worker).
        const workerName = profile?.name || profile?.username || t('common.noName')
        await awaitIfOnline(addDoc(collection(db, 'notifications'), {
          teamId, type: 'absence',
          workerName,
          startDate: data.startDate, endDate: data.endDate, reason: data.reason,
          seenBy: [], createdAt: serverTimestamp(),
        }), isOnline)
        const dateLabel = data.startDate === data.endDate
          ? formatDate(data.startDate + 'T12:00:00', { day: 'numeric', month: 'short' }, i18n.language)
          : `${formatDate(data.startDate + 'T12:00:00', { day: 'numeric', month: 'short' }, i18n.language)} → ${formatDate(data.endDate + 'T12:00:00', { day: 'numeric', month: 'short' }, i18n.language)}`
        notifyTeamPush({
          title: t('calendar.pushNewAbsenceTitle'),
          body: `${workerName} · ${dateLabel}`,
          url: '/calendar',
          audience: { type: 'admins' },
        })
        // Email best-effort, solo se online — offline non c'è comunque
        // rete per inviarla, e aspettare getIdToken()/fetch senza
        // connessione bloccherebbe la chiusura del modal. L'admin la vede
        // in app al prossimo accesso (sopra) anche senza questa email.
        if (isOnline) {
          try {
            const idToken = await user.getIdToken()
            await fetch('/api/send-email', {
              method: 'POST',
              headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                type: 'absence',
                workerName: profile?.name || profile?.username || t('common.noName'),
                startDate: data.startDate, endDate: data.endDate, reason: data.reason,
              }),
            })
          } catch {}
        }
      }
      if (!isOnline) showToast(t('common.savedOfflineToast'))
      setPendingRange(null)
      setReasonInput('')
      setTypeInput('ferie')
      setAllDayInput(true)
      setStartTimeInput('')
      setEndTimeInput('')
      setEditingId(null)
      setSelectedDate(todayStr)
    } finally { setSavingUnavail(false) }
  }

  const openEditAbsence = (u) => {
    setEditingId(u.id)
    setPendingRange({ start: u.startDate, end: u.endDate })
    setReasonInput(u.reason || '')
    setTypeInput(u.type || 'altro')
    setAllDayInput(u.allDay !== false)
    setStartTimeInput(u.startTime || '')
    setEndTimeInput(u.endTime || '')
  }

  const closeAbsenceModal = () => {
    setPendingRange(null)
    setReasonInput('')
    setTypeInput('ferie')
    setAllDayInput(true)
    setStartTimeInput('')
    setEndTimeInput('')
    setEditingId(null)
  }

  const absenceDrag = useModalDrag(closeAbsenceModal, undefined, confirmUnavailability, !!pendingRange)

  const removeUnavailability = async (id) => {
    if (!(await confirm({ title: t('workerCalendar.confirmRemoveTitle'), message: t('workerCalendar.confirmRemoveMessage'), confirmLabel: t('workerCalendar.confirmRemoveLabel'), danger: true }))) return
    await deleteDoc(doc(db, 'unavailability', id))
  }

  // Anche quelle passate: altrimenti non c'è più modo di correggere data o
  // motivo di un'assenza sbagliata una volta finita — stesso motivo di
  // Calendar.jsx (myAbsences) lato admin. La lista resta comunque chiusa di
  // default (unavailOpen), quindi non allunga la pagina.
  const sortedUnavailability = [...unavailability]
    .sort((a,b) => a.startDate.localeCompare(b.startDate))
  const selectedItems = selectedDate ? dayItems(selectedDate) : []
  // Ordine fisso nel pannello del giorno selezionato: prima gli eventi
  // assegnati a te, poi gli altri eventi, poi i rent/install (che qui, a
  // differenza della griglia dove comparivano solo su inizio/fine, erano
  // ripetuti su ogni giorno del loro periodo) — resi via sempre e solo
  // sull'inizio/fine, stessa regola della griglia mensile, per non
  // "occupare" ogni giorno intermedio anche in questo pannello. I
  // promemoria scadenza restano sempre ultimissimi, non sono prenotazioni.
  const selectedEvents = (() => {
    const m = new Map()
    selectedItems.forEach(it => {
      if (it.event.type === 'installation') {
        const end = it.event.dateEnd && it.event.dateEnd >= it.event.date ? it.event.dateEnd : it.event.date
        if (selectedDate !== it.event.date && selectedDate !== end) return
      }
      // coincides: true solo se l'evento vero ricade DAVVERO su questo
      // giorno (non solo una sua fase) — serve a decidere se aggiungere
      // anche il tag "Evento" accanto a quello fase più sotto.
      const cur = m.get(it.event.id) || { event: it.event, assigned: it.assigned, phases: [], coincides: false }
      if (it.phaseLabel) cur.phases.push({ key: it.phaseKey, label: it.phaseLabel, color: it.phaseColor })
      else cur.coincides = true
      m.set(it.event.id, cur)
    })
    // Serata che è finita dopo la mezzanotte (18:00–02:00) il giorno prima: oggi compare come "continua".
    const yesterday = selectedDate ? toDateStr(new Date(new Date(selectedDate + 'T12:00:00').getTime() - 86400000)) : null
    allEvents.forEach(e => {
      if (!e.date || e.date !== yesterday || m.has(e.id) || !endsAfterMidnight(e)) return
      m.set(e.id, { event: e, assigned: isAssignedToMe(e), phases: [], coincides: true, cont: true })
    })
    const rank = ({ event: ev, assigned }) => ev.isDeadlineReminder ? 3 : ev.type === 'installation' ? 2 : assigned ? 0 : 1
    return [...m.values()].sort((a, b) => rank(a) - rank(b))
  })()
  // Chi lavora su un evento in un giorno (come nelle card del Calendario admin): le persone
  // dell'evento e, se il giorno è anche una fase, quelle assegnate alla fase.
  const personName = (workerId, fallback) => (workerId ? workers.find(w => w.id === workerId)?.name : null) || fallback || null
  const peopleOfEvent = (ev, date, phases, coincides) => {
    const out = new Map()
    const add = (key, workerId, name, hours) => {
      const n = personName(workerId, name)
      if (n && !out.has(key)) out.set(key, { key, id: workerId || key, name: n, hours })
    }
    if (coincides || phases.length === 0) assigneesOnDay(ev, date, assignmentBlocks).forEach(a => add(a.key, a.workerId, a.name, a.hours))
    if (phases.length > 0) assignmentBlocks.filter(b => b.eventId === ev.id && b.date === date && b.phase).forEach(b => add(b.workerId || `ext:${b.externalWorkerId || b.externalWorkerName}`, b.workerId, b.externalWorkerName, b.startTime && b.endTime ? `${b.startTime}–${b.endTime}` : null))
    return [...out.values()]
  }
  const peopleOfTask = b => {
    const out = new Map()
    assignmentBlocks.filter(x => !x.eventId && (x.taskGroupId || x.id) === (b.taskGroupId || b.id)).forEach(x => {
      const key = x.workerId || `ext:${x.externalWorkerId || x.externalWorkerName}`
      const n = personName(x.workerId, x.externalWorkerName)
      if (n && !out.has(key)) out.set(key, { key, id: x.workerId || key, name: n, hours: x.startTime && x.endTime ? `${x.startTime}–${x.endTime}` : null })
    })
    return [...out.values()]
  }
  const selectedGoogleEvents = selectedDate ? dayGoogleEvents(selectedDate) : []
  const selectedMyTasks = selectedDate ? myTasksOn(selectedDate) : []
  const selectedDateObj = selectedDate ? new Date(selectedDate + 'T00:00:00') : null

  return (
    <div className="page" style={isMobile ? { paddingBottom:90 } : { paddingBottom:0, height:'100dvh', display:'flex', flexDirection:'column' }}>
      <Toast message={toast} />
      <div className="page-header" style={{ background:'var(--c-surface)', borderBottom:'1px solid var(--c-line)', paddingBottom:14, flexShrink:0 }}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
          <div>
            <h1 style={{ fontSize:26, letterSpacing:'-0.5px', color:'var(--c-ink)' }}>{t('workerCalendar.title')}</h1>
            <p style={{ color:'var(--c-ink3)' }}>{t('workerCalendar.assignedCount', { count: allEvents.filter(isAssignedToMe).length })}</p>
          </div>
          {!reportMode && (
            <button onClick={startReportMode} className="btn-no-anim"
              style={{ background:'var(--c-fill)', border:'none', color:'var(--c-ink2)', borderRadius:10, padding:'9px 13px', fontSize:12.5, fontWeight:700 }}>
              {t('calendar.reportAbsence')}
            </button>
          )}
        </div>

        {/* Navigazione mese: stesso schema del calendario admin — frecce
            leggere senza sfondo, mese al centro che al tocco riporta a oggi
            (con "Oggi" rosso sotto quando si è sul mese corrente). */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:6, marginTop:16 }}>
          <button onClick={goPrevMonth} aria-label={t('calendar.prevMonthAria')} className="btn-no-anim"
            style={{ width:40, height:40, borderRadius:10, background:'transparent', display:'flex', alignItems:'center', justifyContent:'center', fontSize:22, color:'var(--c-ink3)' }}>‹</button>
          <button onClick={goToday} className="btn-no-anim rc-cal-today-btn"
            style={{ textAlign:'center', background:'none', border:'none', padding:'2px 12px', borderRadius:9, minWidth:150 }}>
            <div style={{ fontSize:17, fontWeight:800, whiteSpace:'nowrap', color:'var(--c-ink)' }}>
              {capitalize(formatDate(new Date(cursor.year, cursor.month, 1), { month:'long' }, i18n.language))} {cursor.year}
            </div>
            <div className="rc-cal-today-label" style={{ fontSize:11, fontWeight:800, marginTop:1, color: (cursor.year === today.getFullYear() && cursor.month === today.getMonth()) ? '#e63946' : 'var(--c-ink2)' }}>
              {t('calendar.today')}
            </div>
          </button>
          <button onClick={goNextMonth} aria-label={t('calendar.nextMonthAria')} className="btn-no-anim"
            style={{ width:40, height:40, borderRadius:10, background:'transparent', display:'flex', alignItems:'center', justifyContent:'center', fontSize:22, color:'var(--c-ink3)' }}>›</button>
        </div>

        {/* Banner modalità selezione assenza */}
        {reportMode && (
          <div style={{ marginTop:14, background:'rgba(216,56,63,0.08)', border:'1px solid rgba(216,56,63,0.3)', borderRadius:12, padding:'12px 14px', display:'flex', justifyContent:'space-between', alignItems:'center', gap:10 }}>
            <p style={{ fontSize:13, color:'var(--accent)', fontWeight:600, lineHeight:1.4, display:'flex', alignItems:'center', gap:7 }}>
              <Calendar size={15} /> {!rangeStart ? t('calendar.tapFirstDay') : t('calendar.tapLastDay')}
            </p>
            {/* Stessa pillola (sfondo + angoli arrotondati) del bottone admin
                equivalente in Calendar.jsx: senza background/border-radius
                propri, l'hover globale ci disegnava sopra un'ombra ad angoli
                vivi — "quadrata" — invece di seguire una forma arrotondata. */}
            <button onClick={cancelReportMode} style={{ background:'var(--card2)', color:'var(--text2)', borderRadius:10, padding:'6px 12px', fontSize:13, fontWeight:700, flexShrink:0 }}>{t('common.cancel')}</button>
          </div>
        )}
      </div>

      {/* Su computer questo blocco (mese + pannello del giorno) è l'unica parte che scorre. */}
      <div style={isMobile ? undefined : { flex:1, minHeight:0, overflowY:'auto', overscrollBehavior:'contain', paddingBottom:124 }}>
      <div style={{ padding:'0 0 8px' }}>
        {/* Griglia unita da sole righe hairline dentro un contenitore bianco —
            stesso linguaggio del calendario admin. */}
        <div style={{ background:'var(--c-surface)', borderBottom:'1px solid var(--c-line)', overflow:'hidden' }}>
        <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)', borderBottom:'1px solid var(--c-line)' }}>
          {WEEKDAYS.map((w, i) => (
            <div key={i} style={{ textAlign:'center', fontSize:10, fontWeight:700, color:'var(--c-ink3)', textTransform:'uppercase', letterSpacing:'0.2px', padding:'8px 0' }}>{w}</div>
          ))}
        </div>

        <MonthPager monthKey={`${cursor.year}-${cursor.month}`} onPrev={goPrevMonth} onNext={goNextMonth} renderPage={offset => {
          const pageMonth = new Date(cursor.year, cursor.month + offset, 1)
          const cells = getMonthGrid(pageMonth.getFullYear(), pageMonth.getMonth())
          return (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(7,1fr)' }}>
          {cells.map((cell, i) => {
            const isLastCol = i % 7 === 6
            const isLastRow = Math.floor(i / 7) === Math.ceil(cells.length / 7) - 1
            const dStr = toDateStr(cell.dateObj)
            // Un rent/install può durare mesi: ripeterlo su ogni giorno della
            // griglia lo fa sembrare "occupato" anche quando non c'è nulla da
            // fare — qui, SOLO nella griglia (il pannello del giorno selezionato
            // sotto resta invariato), un rent/install compare solo il giorno di
            // inizio e quello di fine. Stessa regola di Calendar.jsx lato admin.
            const itemsRaw = dayItems(dStr).filter(it => {
              if (it.phaseLabel || it.event.type !== 'installation') return true
              const end = it.event.dateEnd && it.event.dateEnd >= it.event.date ? it.event.dateEnd : it.event.date
              return dStr === it.event.date || dStr === end
            })
            // Se l'evento vero compare già questo giorno, la sua fase (stessa
            // data, es. smontaggio in giornata) resta comunque una riga a sé
            // — altrimenti sparisce del tutto, non si vede più da nessuna
            // parte che è anche il giorno dello smontaggio — solo l'etichetta
            // cambia (fase invece di ripetere il nome, già sulla riga sopra).
            const dayEventsOnly = itemsRaw.filter(it => !it.phaseLabel)
            const items = itemsRaw
            const googleItems = dayGoogleEvents(dStr)
            const myTasks = myTasksOn(dStr)
            const hasMyEvent = items.some(it => it.assigned && !it.event.isDeadlineReminder) || myTasks.length > 0
            const unavail = isUnavailable(dStr)
            const isToday = dStr === todayStr
            const isPast = dStr < todayStr
            const isSelected = !reportMode && dStr === selectedDate
            const isRangeStart = reportMode && dStr === rangeStart
            // Anteprima range stile "booking" mentre passi il mouse dopo aver
            // scelto il primo giorno — stessa logica di Calendar.jsx lato admin.
            const isInPreviewRange = reportMode && rangeStart && hoverDate && !isRangeStart &&
              dStr >= (rangeStart <= hoverDate ? rangeStart : hoverDate) &&
              dStr <= (rangeStart <= hoverDate ? hoverDate : rangeStart)

            let bg = cell.current ? 'var(--c-surface)' : 'transparent'
            let ring = isToday ? 'inset 0 2px 0 #e63946' : 'none'
            if (isToday) bg = 'rgba(230,57,70,0.045)'
            if (hasMyEvent) bg = 'rgba(230,57,70,0.09)'
            if (isSelected) { bg = 'rgba(0,102,204,0.08)'; ring = 'inset 0 0 0 1.5px #0066cc' }
            if (isInPreviewRange) bg = 'rgba(216,56,63,0.06)'
            if (isRangeStart) { bg = 'rgba(216,56,63,0.12)'; ring = 'inset 0 0 0 1.5px #e63946' }

            return (
              <button
                key={i}
                onClick={() => handleDayTap(dStr)}
                onMouseEnter={() => { if (reportMode && rangeStart) setHoverDate(dStr) }}
                style={{
                  position:'relative',
                  minHeight:76,
                  borderRadius:0,
                  padding:'6px 3px 4px',
                  background: bg,
                  boxShadow: ring,
                  borderRight: isLastCol ? 'none' : '1px solid var(--c-line)',
                  borderBottom: isLastRow ? 'none' : '1px solid var(--c-line)',
                  opacity: cell.current ? (isPast ? 0.45 : 1) : 0.3,
                  display:'flex',
                  flexDirection:'column',
                  alignItems:'center',
                  gap:2,
                  overflow:'hidden',
                  cursor:'pointer',
                  transition:'background 0.1s ease, border-color 0.1s ease',
                }}
              >
                <span style={{
                  fontSize:13, fontWeight: isToday || hasMyEvent ? 800 : 600,
                  color: hasMyEvent ? 'var(--accent)' : isToday ? 'var(--accent)' : (cell.current ? 'var(--text)' : 'var(--text3)'),
                }}>
                  {cell.day}
                </span>
                {/* Nomi evento (fino a 2 righe, troncati) in una card del colore
                    assegnato/non assegnato — stesso stile "Google Calendar"
                    dell'ammin (Calendar.jsx), un puntino da solo non diceva
                    cosa fosse. Colore resta semplice apposta (rosso se
                    assegnato a te, blu altrimenti, grigio per i promemoria
                    scadenza): niente colori extra per tipo evento senza una
                    legenda che li spieghi, vedi dayItems più sopra. */}
                {(() => {
                  const rank = it => it.event.isDeadlineReminder ? 4 : it.phaseLabel ? 1 : it.event.type === 'installation' ? 3 : 0
                  const titleItems = [...items].sort((a, b) => rank(a) - rank(b))
                  if (titleItems.length === 0 && googleItems.length === 0) return null
                  // La riga della card evento mostra sempre il nome vero; la
                  // fase (se coincide con l'evento vero) mostra la sua
                  // etichetta ("Smontaggio") invece di ripetere il nome — i
                  // due tag "Evento"/fase affiancati sono solo nel pannello
                  // del giorno selezionato e nel modal, dove c'è più spazio
                  // per non doverli stringere qui nella griglia.
                  const rowText = it => {
                    if (!it.phaseLabel) return it.event.name
                    const coincides = dayEventsOnly.some(e => e.event.id === it.event.id)
                    return coincides ? it.phaseLabel : `${it.phaseLabel} · ${it.event.name}`
                  }
                  return (
                    <div style={{ width:'100%', display:'flex', flexDirection:'column', gap:2 }}>
                      {titleItems.slice(0, 2).map(it => (
                        <span key={it.phaseLabel ? `${it.event.id}-${it.phaseLabel}` : it.event.id} style={{
                          display:'flex', alignItems:'center', gap:2, fontSize:9.5, fontWeight:700, lineHeight:1.35,
                          padding:'1.5px 4px', borderRadius:4, maxWidth:'100%',
                          overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                          background: it.event.isDeadlineReminder ? 'var(--card2)' : isPast ? 'var(--text2)' : it.color,
                          color: it.event.isDeadlineReminder ? 'var(--text3)' : '#fff',
                        }}>
                          {it.event.type === 'installation' && <Wrench size={9} />}
                          <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
                            {rowText(it)}
                          </span>
                        </span>
                      ))}
                      {titleItems.length > 2 && (
                        <span style={{ fontSize:9, fontWeight:700, color:'var(--text3)' }}>+{titleItems.length - 2}</span>
                      )}
                      {googleItems.length > 0 && (
                        <div style={{ display:'flex', gap:3, flexWrap:'wrap', justifyContent:'center' }}>
                          <span style={{ width:6, height:6, borderRadius:2, flexShrink:0, background:'#4285F4', opacity: isPast ? 0.55 : 1 }} />
                        </div>
                      )}
                    </div>
                  )
                })()}
                {myTasks.length > 0 && (
                  <div style={{ width:'100%', display:'flex', flexDirection:'column', gap:2 }}>
                    {myTasks.slice(0, 1).map(({ block: b }) => (
                      <span key={b.id} style={{ display:'flex', alignItems:'center', fontSize:9.5, fontWeight:700, lineHeight:1.35, padding:'1.5px 4px', borderRadius:4, maxWidth:'100%', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', background: isPast ? 'var(--text2)' : 'var(--accent)', color:'#fff' }}>
                        {b.label || t('staffTimeline.untitledTask')}
                      </span>
                    ))}
                    {myTasks.length > 1 && <span style={{ fontSize:9, fontWeight:700, color:'var(--text3)' }}>+{myTasks.length - 1}</span>}
                  </div>
                )}
                {unavail && (
                  <div style={{
                    position:'absolute', inset:0,
                    background:'repeating-linear-gradient(-50deg, rgba(144,144,176,0.18) 0px, rgba(144,144,176,0.18) 1.5px, transparent 1.5px, transparent 6px)',
                    pointerEvents:'none',
                  }} />
                )}
              </button>
            )
          })}
        </div>
          )
        }} />
        </div>

        <div style={{ display:'flex', gap:14, marginTop:14, padding:'0 16px', flexWrap:'wrap' }}>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <span style={{ width:8, height:8, borderRadius:'50%', background:'var(--blue)', display:'inline-block' }} />
            <span style={{ fontSize:12, color:'var(--text2)' }}>{t('workerCalendar.legendCompanyEvents')}</span>
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <span style={{ width:8, height:8, borderRadius:'50%', background:'var(--accent)', display:'inline-block' }} />
            <span style={{ fontSize:12, color:'var(--text2)' }}>{t('workerCalendar.legendAssignedToYou')}</span>
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:6 }}>
            <span style={{ width:10, height:10, borderRadius:2, background:'repeating-linear-gradient(-50deg, rgba(144,144,176,0.45) 0px, rgba(144,144,176,0.45) 1.5px, transparent 1.5px, transparent 5px)', border:'1px solid rgba(144,144,176,0.3)', display:'inline-block' }} />
            <span style={{ fontSize:12, color:'var(--text2)' }}>{t('workerCalendar.legendUnavailable')}</span>
          </div>
        </div>
      </div>

      {/* Pannello giorno selezionato (solo fuori da reportMode) */}
      {!reportMode && selectedDate && (
        <div style={{ padding:'8px 16px 16px' }}>
          <p style={{ fontSize:12.5, fontWeight:800, color:'var(--c-ink)', textTransform:'uppercase', letterSpacing:'0.4px', marginBottom:10 }}>
            {formatDate(selectedDateObj, { weekday:'long', day:'numeric', month:'long' }, i18n.language)}
            {selectedDate === todayStr && ` · ${t('calendar.today')}`}
          </p>
          {selectedEvents.length === 0 && selectedGoogleEvents.length === 0 && selectedMyTasks.length === 0 ? (
            <p style={{ fontSize:13, color:'var(--text3)', fontStyle:'italic', padding:'8px 0' }}>{t('calendar.noEventsToday')}</p>
          ) : (
            selectedEvents.map(({ event: ev, assigned: mine, phases, coincides, cont }) => {
              // Promemoria scadenza (vedi utils/deadlines.js): non è una vera
              // lista di carico, non si apre — si cambia dalla scheda
              // furgone/oggetto che l'ha generato.
              if (ev.isDeadlineReminder) {
                return (
                  <div key={ev.id} style={{ display:'flex', alignItems:'center', gap:12, background:'var(--card)', border:'1px solid var(--border)', borderRadius:14, padding:'13px 14px', marginBottom:8 }}>
                    <span style={{ width:10, height:10, borderRadius:'50%', flexShrink:0, background:'var(--text3)' }} />
                    <div style={{ flex:1, minWidth:0 }}>
                      <p style={{ fontWeight:700, fontSize:15, color:'var(--text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{ev.name}</p>
                    </div>
                    <span style={{ flexShrink:0, fontSize:11, fontWeight:700, color:'var(--text2)', background:'var(--card2)', border:'1px solid var(--border)', borderRadius:8, padding:'3px 9px' }}>{t('deadlines.reminderBadge')}</span>
                  </div>
                )
              }
              return (
                <div
                  key={ev.id}
                  onClick={() => setSummaryEvent(ev)}
                  style={{
                    display:'flex', alignItems:'center', gap:12, cursor:'pointer',
                    background: mine ? 'rgba(230,57,70,0.05)' : 'var(--c-surface)',
                    border: `1px solid ${mine ? 'rgba(230,57,70,0.3)' : 'var(--c-line)'}`, borderRadius:14,
                    padding:'13px 14px', marginBottom:8,
                  }}
                >
                  <span style={{ width:10, height:10, borderRadius:'50%', flexShrink:0, background: mine ? 'var(--accent)' : 'var(--blue)' }} />
                  <div style={{ flex:1, minWidth:0 }}>
                    <p style={{ fontWeight:700, fontSize:15, color:'var(--text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap', display:'flex', alignItems:'center', gap:6 }}>
                      {ev.type === 'installation' && <Wrench size={13} />}{ev.name}
                    </p>
                    <p style={{ fontSize:12, color:'var(--text2)', marginTop:1, display:'flex', alignItems:'center', gap:4, fontVariantNumeric:'tabular-nums' }}><Clock size={12} /> {cont ? `${t('workerCalendar.taskContinues')} · 00:00–${ev.timeEnd}` : eventHoursLabel(ev, selectedDate, t('events.allDayLabel'))}</p>
                    {isRentLastDay(ev, selectedDate) && <div style={{ marginTop:5 }}><span style={{ display:'inline-block', background:'rgba(124,111,205,0.14)', color:'#5b4fcf', border:'1px solid rgba(124,111,205,0.35)', borderRadius:6, padding:'2px 8px', fontSize:11, fontWeight:800 }}>{t('calendar.rentLastDay')}</span></div>}
                    {ev.location && <p style={{ fontSize:12, color:'var(--text2)', marginTop:1, display:'flex', alignItems:'center', gap:4 }}><Pin size={12} /> {ev.location}</p>}
                    {phases.length > 0 && (
                      <div style={{ display:'flex', gap:6, flexWrap:'wrap', marginTop:5 }}>
                        {/* Il titolo sopra è già il nome vero, ma da solo non
                            dice che oggi è ANCHE la fase — il tag "Evento"
                            accanto a quello fase rende esplicito che vanno
                            fatti entrambi oggi. Solo se coincides: se questo
                            giorno è solo una data di fase (es. montaggio il
                            giorno prima dell'evento), niente tag "Evento" —
                            l'evento non è oggi, vedi selectedEvents sopra. */}
                        {coincides && (
                          <span style={{ display:'inline-flex', alignItems:'center', gap:5, background:'rgba(230,57,70,0.12)', color:'var(--accent)', border:'1px solid rgba(230,57,70,0.35)', borderRadius:6, padding:'1px 8px', fontSize:11, fontWeight:700 }}>
                            <span style={{ width:6, height:6, borderRadius:'50%', background:'var(--accent)' }} /> {t('calendar.genericEventTag')}
                          </span>
                        )}
                        {phases.map((p, i) => (
                          <span key={i} style={{ display:'inline-flex', alignItems:'center', gap:5, background:p.color+'18', color:p.color, border:`1px solid ${p.color}44`, borderRadius:6, padding:'1px 8px', fontSize:11, fontWeight:700 }}>
                            <span style={{ width:6, height:6, borderRadius:'50%', background:p.color }} /> {p.label}{p.key && phaseHoursLabel(ev, p.key) ? ` · ${phaseHoursLabel(ev, p.key)}` : ''}
                          </span>
                        ))}
                      </div>
                    )}
                    <AssigneeAvatars people={peopleOfEvent(ev, cont ? ev.date : selectedDate, phases, coincides)} style={{ marginTop:8 }} />
                    {mine && <p style={{ fontSize:11, color:'var(--accent)', fontWeight:700, marginTop:4, display:'flex', alignItems:'center', gap:4 }}><User size={12} /> {t('workerCalendar.assignedToYouInline')}</p>}
                  </div>
                  <span style={{ color:'var(--text3)', fontSize:20, flexShrink:0 }}>›</span>
                </div>
              )
            })
          )}
          {selectedMyTasks.length > 0 && (
            <div style={{ marginTop: selectedEvents.length > 0 ? 14 : 0 }}>
              <p style={{ fontSize:12, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:8 }}>{t('workerCalendar.myTasks')}</p>
              {selectedMyTasks.map(({ block: b, cont }) => (
                <div key={`${b.id}-${cont ? 'c' : 'o'}`} onClick={() => openMyTask(b)}
                  style={{ display:'flex', alignItems:'center', gap:12, cursor:'pointer', background:'rgba(216,56,63,0.06)', border:'1px solid rgba(216,56,63,0.3)', borderRadius:14, padding:'13px 14px', marginBottom:8 }}>
                  <span style={{ width:10, height:10, borderRadius:'50%', flexShrink:0, background:'var(--accent)' }} />
                  <div style={{ flex:1, minWidth:0 }}>
                    <p style={{ fontWeight:700, fontSize:15, color:'var(--text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{b.label || t('staffTimeline.untitledTask')}</p>
                    <p style={{ fontSize:12, fontWeight:600, color:'var(--text2)', marginTop:1, fontVariantNumeric:'tabular-nums' }}>
                      {cont ? `${t('workerCalendar.taskContinues')} · 00:00–${b.endTime}` : `${b.startTime}–${b.endTime}`}
                    </p>
                    {b.note && <p style={{ fontSize:12, color:'var(--text2)', marginTop:3, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{b.note}</p>}
                    <AssigneeAvatars people={peopleOfTask(b)} style={{ marginTop:8 }} />
                  </div>
                  <span style={{ color:'var(--text3)', fontSize:20, flexShrink:0 }}>›</span>
                </div>
              ))}
            </div>
          )}
          {selectedGoogleEvents.length > 0 && (
            <div style={{ marginTop: (selectedEvents.length > 0 || selectedMyTasks.length > 0) ? 14 : 0 }}>
              <p style={{ fontSize:12, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:8 }}>{t('calendar.fromGoogleCalendar')}</p>
              {selectedGoogleEvents.map(ev => (
                <div key={ev.id} style={{ display:'flex', alignItems:'center', gap:12, background:'rgba(66,133,244,0.06)', border:'1px solid rgba(66,133,244,0.22)', borderRadius:14, padding:'12px 14px', marginBottom:8 }}>
                  <span style={{ width:9, height:9, borderRadius:2, flexShrink:0, background:'#4285F4' }} />
                  <div style={{ flex:1, minWidth:0 }}>
                    <p style={{ fontWeight:700, fontSize:14, color:'var(--text)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{ev.title}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Lista indisponibilità — retraibile come "Le mie assenze" lato admin
          (Calendar.jsx): sono già filtrate a quelle non ancora passate, ma
          restando comunque chiusa di default non allunga la pagina ad ogni
          apertura del calendario. */}
      {sortedUnavailability.length > 0 && (
        <div style={{ padding:'8px 16px 24px' }}>
          <button onClick={() => setUnavailOpen(o => !o)} className="btn-no-anim" aria-expanded={unavailOpen}
            style={{ width:'auto', display:'inline-flex', alignItems:'center', gap:6, marginBottom: unavailOpen ? 10 : 0, background:'transparent', border:'none', padding:0 }}>
            <span style={{ color:'var(--text2)', display:'flex' }}><List size={13} /></span>
            <span style={{ fontSize:13, fontWeight:700, color:'var(--text2)', textTransform:'uppercase', letterSpacing:'0.5px' }}>{t('workerCalendar.myUnavailability')}</span>
            <span style={{ background:'var(--bg3)', borderRadius:10, padding:'1px 7px', fontSize:11, fontWeight:700, color:'var(--text2)' }}>{sortedUnavailability.length}</span>
            <span style={{ color:'var(--text2)', display:'flex', transition:'transform 0.2s', transform: unavailOpen ? 'rotate(90deg)' : 'rotate(0deg)' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
            </span>
          </button>
          {unavailOpen && sortedUnavailability.map(u => (
            <div key={u.id} style={{ display:'flex', alignItems:'center', gap:12, background:'rgba(144,144,176,0.08)', border:'1px solid var(--border)', borderRadius:14, padding:'12px 14px', marginBottom:8 }}>
              <span style={{ fontSize:18, flexShrink:0 }}>🚫</span>
              <div style={{ flex:1, minWidth:0 }}>
                <p style={{ fontWeight:700, fontSize:13, color:'var(--text)', display:'flex', alignItems:'center', gap:7, flexWrap:'wrap' }}>
                  {u.startDate === u.endDate
                    ? formatDate(u.startDate+'T12:00:00', { day:'numeric', month:'long', year:'numeric' }, i18n.language)
                    : `${formatDate(u.startDate+'T12:00:00', { day:'numeric', month:'short' }, i18n.language)} → ${formatDate(u.endDate+'T12:00:00', { day:'numeric', month:'short', year:'numeric' }, i18n.language)}`
                  }
                  {u.allDay === false && (u.startTime || u.endTime) && (
                    <span style={{ fontWeight:600, color:'var(--text2)' }}>{u.startTime || '?'}–{u.endTime || '?'}</span>
                  )}
                  <AbsenceTypeBadge type={u.type} />
                </p>
                {u.reason && <p style={{ fontSize:12, color:'var(--text2)', marginTop:1 }}>{u.reason}</p>}
              </div>
              <div style={{ display:'flex', gap:6, flexShrink:0 }}>
                <button onClick={() => openEditAbsence(u)}
                  style={{ background:'rgba(79,195,247,0.12)', border:'1px solid rgba(79,195,247,0.3)', color:'var(--blue)', borderRadius:8, padding:'5px 10px', fontSize:12, fontWeight:700 }}>
                  {t('common.edit')}
                </button>
                <button onClick={() => removeUnavailability(u.id)}
                  style={{ background:'rgba(248,113,113,0.12)', border:'1px solid rgba(248,113,113,0.25)', color:'var(--red)', borderRadius:8, padding:'5px 10px', fontSize:12, fontWeight:700 }}>
                  {t('common.remove')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      </div>

      {summaryTask && <TaskSummaryModal block={summaryTask} workers={workers} onClose={() => setSummaryTask(null)} />}
      {summaryEvent && (
        <EventSummaryModal event={summaryEvent} date={selectedDate} blocks={assignmentBlocks} workers={workers} onClose={() => setSummaryEvent(null)} />
      )}

      {/* Modal conferma nuova indisponibilità */}
      {pendingRange && (
        <div className={`modal-overlay${absenceDrag.closing ? ' closing' : ''}`} onClick={absenceDrag.onOverlayClick}>
          <div className={`modal${absenceDrag.jiggling ? ' modal-jiggle' : ''}${absenceDrag.closing ? ' closing' : ''}`} style={{ position:'relative' }} {...absenceDrag.props}>
            <button className="close-btn" onClick={absenceDrag.close} aria-label={t('common.close')}>✕</button>
            <h2>{editingId ? t('workerCalendar.editAbsenceTitle') : t('calendar.absenceModalTitle')}</h2>
            <p style={{ color:'var(--text2)', fontSize:13, marginBottom:16, lineHeight:1.5 }}>{t('calendar.absenceModalDesc')}</p>
            {/* Stesso DateField (e stessa possibilità di correggere le date
                prima di confermare) sia per una nuova assenza sia in
                modifica — identico al flusso admin in Calendar.jsx. */}
            <div className="form-group">
              <label>{t('inventory.availabilityPeriod')}</label>
              <DateRangeField start={pendingRange.start} end={pendingRange.end}
                onChange={(st, en) => setPendingRange(r => ({ ...r, start: st, end: en }))} />
            </div>
            {pendingRange.end === pendingRange.start && (
              <div className="form-group">
                <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
                  <label style={{ marginBottom:0 }}>{t('calendar.absenceHoursLabel')}</label>
                  <button type="button" onClick={() => setAllDayInput(a => !a)} aria-pressed={allDayInput}
                    style={{
                      flexShrink:0, display:'inline-flex', alignItems:'center', gap:6, padding:'7px 12px', borderRadius:20,
                      background: allDayInput ? 'var(--accent)' : 'var(--card2)',
                      color: allDayInput ? '#fff' : 'var(--text2)',
                      border: `1px solid ${allDayInput ? 'var(--accent)' : 'var(--border)'}`,
                      fontSize:13, fontWeight:700, whiteSpace:'nowrap',
                    }}>
                    {t('events.allDayLabel')}
                  </button>
                </div>
                {!allDayInput && (
                  <div style={{ display:'flex', gap:8, marginTop:8 }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <label style={{ fontSize:11, color:'var(--text2)', fontWeight:700, display:'block', marginBottom:4 }}>{t('events.timeStartLabel')}</label>
                      <TimeField value={startTimeInput} onChange={setStartTimeInput} />
                    </div>
                    <div style={{ flex:1, minWidth:0 }}>
                      <label style={{ fontSize:11, color:'var(--text2)', fontWeight:700, display:'block', marginBottom:4 }}>{t('events.timeEndLabel')}</label>
                      <TimeField value={endTimeInput} onChange={setEndTimeInput} clearable />
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="form-group">
              <label>{t('calendar.absenceTypeLabel')}</label>
              <SegmentedControl options={absenceTypeOptions(t)} value={typeInput} onChange={setTypeInput} />
            </div>
            <div className="form-group">
              <label>{t('calendar.reason')} {t('common.optional')}</label>
              <input value={reasonInput} onChange={e => setReasonInput(e.target.value)} placeholder={t('workerCalendar.reasonPlaceholder')} />
            </div>
            <button onClick={confirmUnavailability} className="btn btn-primary btn-full" style={{ marginTop:8, display:'inline-flex', alignItems:'center', justifyContent:'center', gap:7 }}
              disabled={savingUnavail || !pendingRange.start}>
              {savingUnavail ? t('common.saving') : <><Check size={16} /> {editingId ? t('common.save') : t('workerCalendar.confirmAbsence')}</>}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
