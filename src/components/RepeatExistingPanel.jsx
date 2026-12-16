import { useState, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { collection, addDoc, doc, updateDoc, serverTimestamp } from 'firebase/firestore'
import { db } from '../firebase'
import { useAuth } from '../context/AuthContext'
import Picker from './Picker'
import SaveButton from './SaveButton'
import DateField from './DateField'
import MultiDateField from './MultiDateField'
import { generateDates, shiftedDates } from '../utils/recurrence'
import { freshRowsFromEvent } from '../utils/eventLists'
import { pushEventToGoogle } from '../utils/googleCalendar'
import { formatDate } from '../utils/formatDate'

const OPTIONS = ['daily', 'weekly', 'monthly', 'yearly', 'custom']
const label = { display: 'block', fontSize: 11, fontWeight: 800, letterSpacing: '0.4px', color: 'var(--c-ink2)', textTransform: 'uppercase', marginBottom: 6 }

// "Ripeti questo evento" per un evento già salvato: crea le copie nelle altre date e lega tutto in una serie
// (come quando si sceglie "Ripeti" alla creazione). Le copie hanno le stesse informazioni e la stessa lista di
// carico, ma ripartono da zero: niente pronto/caricato/rientrato e niente personale assegnato.
export default function RepeatExistingPanel({ event, today }) {
  const { t, i18n } = useTranslation()
  const { user, teamId } = useAuth()
  const [recurrence, setRecurrence] = useState('weekly')
  const [endDate, setEndDate] = useState('')
  const [customDates, setCustomDates] = useState([])
  const [result, setResult] = useState(null)   // { done, total, failed } dopo un tentativo
  // Se un tentativo si ferma a metà e si riprova, le copie già create non si rifanno e la serie è sempre la stessa
  const seriesIdRef = useRef(event.seriesId || `${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const markedRef = useRef(!!event.seriesId)
  const createdRef = useRef(new Set())

  const dates = [...new Set(recurrence === 'custom'
    ? customDates.filter(d => d !== event.date)
    : generateDates(event.date, recurrence, endDate))].sort()
  const todo = dates.filter(d => !createdRef.current.has(d))
  const long = d => formatDate(d + 'T12:00:00', { day: 'numeric', month: 'long', year: 'numeric' }, i18n.language)

  // Per SaveButton: true = tutto creato (spunta verde); un errore lanciato = bottone rosso con la X
  const create = async () => {
    if (!todo.length) return false
    setResult(null)
    let done = 0
    try {
      const seriesId = seriesIdRef.current
      // Prima l'originale entra nella serie: se questo fallisce non si crea nessuna copia
      if (!markedRef.current) { await updateDoc(doc(db, 'events', event.id), { seriesId, recurrence, updatedAt: serverTimestamp() }); markedRef.current = true }
      const base = {
        name: event.name || '', location: event.location || '', notes: event.notes || '',
        allDay: event.allDay !== false, timeStart: event.timeStart || null, timeEnd: event.timeEnd || null,
        items: freshRowsFromEvent(event.items), lists: event.lists || [], mainListName: event.mainListName || '',
        phaseTimes: event.phaseTimes || {},
        teamId, createdBy: user.uid, recurrence, seriesId, type: event.type || 'event',
        quoteRef: event.quoteRef || '', eventManager: event.eventManager || { name: '', phone: '', email: '' },
      }
      for (const date of todo) {
        const r = await addDoc(collection(db, 'events'), { ...base, ...shiftedDates(event, date), createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
        createdRef.current.add(date)
        pushEventToGoogle(r.id)
        done++
      }
      setResult({ done, total: todo.length })
      return true
    } catch (e) {
      console.error('Ripeti evento:', e)
      setResult({ done, total: todo.length, failed: true })
      throw e
    }
  }

  const options = OPTIONS.map(value => ({ value, label: t(`events.recurrence${value[0].toUpperCase()}${value.slice(1)}`) }))

  return (
    <>
      <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: 'var(--c-ink2)' }}>{t('events.repeatExistingHint')}</p>
      <Picker value={recurrence} options={options} ariaLabel={t('events.repeatLabel')}
        onChange={v => { setRecurrence(v); setEndDate(''); setCustomDates([]); setResult(null) }} />
      {recurrence === 'custom' ? (
        <div>
          <span style={label}>{t('events.customDatesLabel')}</span>
          <MultiDateField dates={customDates} anchorDate={event.date} onChange={v => { setCustomDates(v); setResult(null) }} />
        </div>
      ) : (
        <div>
          <span style={label}>{t('events.repeatEndLabel')}</span>
          <DateField value={endDate} min={event.date || today} onChange={v => { setEndDate(v); setResult(null) }} />
        </div>
      )}
      {dates.length > 0 && (
        <div style={{ background: 'rgba(79,195,247,0.08)', border: '1px solid rgba(79,195,247,0.2)', borderRadius: 10, padding: '10px 14px' }}>
          <p style={{ margin: 0, color: 'var(--blue)', fontSize: 13, fontWeight: 700 }}>{t('events.repeatExistingCount', { count: dates.length })}</p>
          <p style={{ margin: '3px 0 0', color: 'var(--c-ink2)', fontSize: 12 }}>{t('workerCalendar.dateRange', { start: long(dates[0]), end: long(dates[dates.length - 1]) })}</p>
        </div>
      )}
      {result && (
        <p role={result.failed ? 'alert' : 'status'} style={{ margin: 0, fontSize: 13, fontWeight: 700, color: result.failed ? 'var(--red)' : 'var(--green)' }}>
          {result.failed ? t('events.repeatExistingError', { done: result.done, total: result.total }) : t('events.repeatExistingDone', { count: result.done })}
        </p>
      )}
      <SaveButton onSave={create} onDone={() => { setEndDate(''); setCustomDates([]) }} errorFeedback autoReset disabled={todo.length === 0} className="btn btn-primary btn-full">
        {t('events.repeatExistingCreate', { count: todo.length })}
      </SaveButton>
    </>
  )
}
