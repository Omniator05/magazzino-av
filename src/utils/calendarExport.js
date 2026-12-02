// "Aggiungi al calendario" per chi vede un evento assegnato (Freelance): link per Google Calendar (l'abbonamento al proprio calendario Roadcase,
// che apre l'app Calendario e si aggiorna da solo, è in utils/freelance.js). La costruzione dei file sta in
// api/_calendarIcs.js (condivisa con il server).
import { eventSlots, slotEnd, compact, hhmm } from '../../api/_calendarIcs.js'

// Link "nuovo evento" di Google Calendar: ne supporta uno alla volta, quindi il primo turno (o l'evento intero).
export function googleCalendarUrl(ev, phaseName = () => '') {
  const s = eventSlots(ev)[0]
  const phase = s.phase ? phaseName(s.phase) : ''
  const dates = s.allDay
    ? `${compact(s.date)}/${compact(slotEnd(s))}`
    : `${compact(s.date)}T${hhmm(s.startTime)}/${compact(slotEnd(s))}T${hhmm(s.endTime)}`
  const q = new URLSearchParams({ action: 'TEMPLATE', text: phase ? `${phase} · ${ev.name}` : ev.name, dates })
  if (ev.location) q.set('location', ev.location)
  if (ev.notes) q.set('details', ev.notes)
  return `https://calendar.google.com/calendar/render?${q.toString()}`
}
