import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDate, capitalize } from '../utils/formatDate'
import { googleCalendarUrl } from '../utils/calendarExport'
import { fetchCalendarFeedUrl } from '../utils/freelance'
import { mergeEqualRows, lineProgress } from '../utils/mergeRows'

// Card di un evento assegnato a una persona esterna (Freelance con account): titolo,
// date e luogo, note e un'anteprima in sola lettura della lista di carico. Usata da FreelanceHome e FreelanceDesktop.
// `shifts` (facoltativo): i turni di quel giorno (orario + fase), mostrati in testa alla card.
// `calendarButtons` (solo Freelance): "Aggiungi al calendario" (abbonamento che apre l'app Calendario e si aggiorna da solo),
// e Google Calendar.
// `hideList`: solo i dettagli, senza lista (pagina della lista di carico). `onOpenList(eventId)`: pulsante che apre quella pagina.
// Un turno con `dateLabel` mostra anche il giorno.
const PREVIEW_ROWS = 4
const PHASE_COLOR = { montaggio: '#2563eb', smontaggio: '#ea580c' }
const PHASE_KEY = { montaggio: 'calendar.legendAssembly', smontaggio: 'calendar.legendDisassembly' }
export const RESPONSE_COLOR = { pending: '#d97706', accepted: '#16a34a', declined: '#dc2626' }
const label = { margin: 0, fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--c-ink3)' }
const card = { background: 'var(--c-surface)', border: '1px solid var(--c-line)', borderRadius: 16, overflow: 'hidden' }

export default function AssignedEventCard({ ev, shifts = [], response = null, onRespond = null, canRespond = true, busy = false, calendarButtons = false, hideList = false, onOpenList = null }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const fmt = (d, o) => capitalize(formatDate(`${d}T12:00:00`, o, lang))
  // Con più liste, anteprima e contatori uniscono gli oggetti ripetuti, come la pagina della lista
  const multiList = (ev.lists?.length || 0) > 1
  const rows = multiList ? mergeEqualRows(ev.items || []) : ev.items
  const progress = field => (multiList ? lineProgress(ev.items, field) : { done: rows.filter(i => i[field]).length, total: rows.length })
  const range = ev.dateEnd && ev.dateEnd > ev.date
    ? `${fmt(ev.date, { day: 'numeric', month: 'long' })} → ${fmt(ev.dateEnd, { day: 'numeric', month: 'long' })}`
    : fmt(ev.date, { weekday: 'long', day: 'numeric', month: 'long' })
  const [calBusy, setCalBusy] = useState(false)
  const [calError, setCalError] = useState(false)
  // Abbonamento: webcal:// apre direttamente l'app Calendario (iPhone, Mac, Outlook); da lì in poi gli eventi si aggiornano da soli
  const subscribeCalendar = async () => {
    setCalBusy(true); setCalError(false)
    const url = await fetchCalendarFeedUrl()
    setCalBusy(false)
    if (!url) { setCalError(true); return }
    window.location.href = url.replace(/^https?:/, 'webcal:')
  }
  const phaseName = ph => (PHASE_KEY[ph] ? t(PHASE_KEY[ph]) : '')
  const state = response || 'pending'
  const color = RESPONSE_COLOR[state]
  return (
    <div style={{ ...card, marginBottom: 14, position: 'relative' }}>
      {onRespond && <span aria-hidden="true" style={{ display: 'block', height: 5, background: color }} />}
      {shifts.length > 0 && (
        <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--c-line)', background: 'var(--c-alt)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {shifts.map(sh => (
            <div key={sh.key} style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
              {sh.dateLabel && <span style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--c-ink2)', minWidth: 86 }}>{sh.dateLabel}</span>}
              <span style={{ fontSize: 17, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{sh.time || t('guest.allDay')}</span>
              {sh.phase && PHASE_KEY[sh.phase] && (
                <span style={{ fontSize: 11, fontWeight: 800, color: PHASE_COLOR[sh.phase], background: `${PHASE_COLOR[sh.phase]}18`, borderRadius: 6, padding: '2px 8px' }}>{t(PHASE_KEY[sh.phase])}</span>
              )}
            </div>
          ))}
        </div>
      )}
      <div style={{ padding: '14px 14px 12px' }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>{ev.name}</h2>
        <p style={{ margin: '3px 0 0', fontSize: 13, color: 'var(--c-ink2)' }}>
          {range}{ev.location ? ` · ${ev.location}` : ''}
        </p>
        {ev.notes && <p style={{ margin: '10px 0 0', fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{ev.notes}</p>}
      </div>
      {onRespond && (
        <div style={{ padding: '12px 14px 14px', borderTop: '1px solid var(--c-line)', background: `${color}12` }}>
          {state === 'pending' && canRespond && (
            <>
              <p style={{ margin: '0 0 10px', fontSize: 13.5, fontWeight: 800, color }}>{t('freelance.respondQuestion')}</p>
              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" disabled={busy} onClick={() => onRespond(ev.id, 'accepted')} className="btn-no-anim"
                  style={{ flex: 1, minHeight: 50, borderRadius: 14, background: RESPONSE_COLOR.accepted, color: '#fff', fontSize: 15, fontWeight: 800, opacity: busy ? 0.6 : 1 }}>
                  {t('freelance.accept')}
                </button>
                <button type="button" disabled={busy} onClick={() => onRespond(ev.id, 'declined')} className="btn-no-anim"
                  style={{ flex: 1, minHeight: 50, borderRadius: 14, background: 'transparent', color: RESPONSE_COLOR.declined, border: `2px solid ${RESPONSE_COLOR.declined}`, fontSize: 15, fontWeight: 800, opacity: busy ? 0.6 : 1 }}>
                  {t('freelance.decline')}
                </button>
              </div>
            </>
          )}
          {state === 'pending' && !canRespond && <p style={{ margin: 0, fontSize: 13.5, fontWeight: 800, color: 'var(--c-ink3)' }}>{t('freelance.noAnswer')}</p>}
          {state !== 'pending' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 14.5, fontWeight: 800, color }}>{state === 'accepted' ? '✓ ' : '✕ '}{t(state === 'accepted' ? 'freelance.youAccepted' : 'freelance.youDeclined')}</span>
              {canRespond && (
                <button type="button" disabled={busy} onClick={() => onRespond(ev.id, state === 'accepted' ? 'declined' : 'accepted')} className="btn-no-anim"
                  style={{ background: 'transparent', color: 'var(--c-ink2)', fontSize: 13, fontWeight: 700, textDecoration: 'underline', padding: '8px 0' }}>
                  {t(state === 'accepted' ? 'freelance.changeToDecline' : 'freelance.changeToAccept')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {calendarButtons && state !== 'declined' && canRespond && (
        <div style={{ padding: '10px 14px 12px', borderTop: '1px solid var(--c-line)' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" disabled={calBusy} className="btn-no-anim" onClick={subscribeCalendar}
              style={{ flex: 1, minHeight: 44, borderRadius: 12, background: 'var(--c-fill)', color: 'var(--c-ink)', fontSize: 13.5, fontWeight: 800, opacity: calBusy ? 0.6 : 1 }}>
              {t('freelance.addToCalendar')}
            </button>
            <a href={googleCalendarUrl(ev, phaseName)} target="_blank" rel="noopener noreferrer"
              style={{ flex: 1, minHeight: 44, borderRadius: 12, background: 'var(--c-fill)', color: 'var(--c-ink)', fontSize: 13.5, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }}>
              {t('freelance.addToGoogle')}
            </a>
          </div>
          {calError && <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.45, color: RESPONSE_COLOR.declined }}>{t('freelance.calendarError')}</p>}
        </div>
      )}
      {/* Anteprima della lista, in sola lettura: per spuntare si apre la pagina della lista */}
      {!hideList && (
        <div style={{ borderTop: '1px solid var(--c-line)' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, padding: '12px 14px 8px' }}>
            <span style={{ fontSize: 13.5, fontWeight: 800 }}>{t('guest.loadList')}</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--c-ink2)' }}>{t('guest.itemsCount', { count: rows.length })}</span>
          </div>
          {rows.length === 0 ? (
            <p style={{ margin: 0, padding: '0 14px 12px', fontSize: 13, color: 'var(--c-ink3)' }}>{t('guest.noItems')}</p>
          ) : (
            <>
              <p style={{ margin: 0, padding: '0 14px 8px', fontSize: 12, fontWeight: 700, color: 'var(--c-ink2)' }}>
                <span style={{ color: '#059669' }}>{t('freelance.progressReady', progress('pronto'))}</span>
                {' · '}
                <span style={{ color: '#d97706' }}>{t('freelance.progressLoaded', progress('loaded'))}</span>
              </p>
              {rows.slice(0, PREVIEW_ROWS).map(i => (
                <div key={i.id} style={{ display: 'flex', alignItems: 'baseline', gap: 10, padding: '7px 14px', borderTop: '1px solid var(--c-line)' }}>
                  <span style={{ fontSize: 13, fontWeight: 800, minWidth: 28, fontVariantNumeric: 'tabular-nums', color: 'var(--c-ink2)' }}>×{i.qty}</span>
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</span>
                  <span style={{ fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap', color: i.returned ? 'var(--c-green)' : i.loaded ? '#d97706' : i.pronto ? '#059669' : 'var(--c-ink3)' }}>
                    {i.returned ? t('guest.statusReturned') : i.loaded ? t('guest.statusLoaded') : i.pronto ? t('guest.statusReady') : ''}
                  </span>
                </div>
              ))}
              {rows.length > PREVIEW_ROWS && <p style={{ margin: 0, padding: '7px 14px', borderTop: '1px solid var(--c-line)', fontSize: 12, fontWeight: 700, color: 'var(--c-ink3)' }}>{t('freelance.moreItems', { count: rows.length - PREVIEW_ROWS })}</p>}
            </>
          )}
          {onOpenList && rows.length > 0 && (
            <div style={{ padding: '10px 14px 14px', borderTop: '1px solid var(--c-line)' }}>
              <button type="button" className="btn-no-anim" onClick={() => onOpenList(ev.id)}
                style={{ width: '100%', minHeight: 46, borderRadius: 12, background: '#e63946', color: '#fff', fontSize: 14, fontWeight: 800 }}>
                {t('freelance.openList')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
