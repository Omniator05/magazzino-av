import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import LogoutButton from './LogoutButton'
import AssignedEventCard, { RESPONSE_COLOR } from './AssignedEventCard'
import { FreelanceTabs } from './FreelanceLists'
import { formatDate, capitalize, monthNames } from '../utils/formatDate'

// Home del Freelance su schermi larghi: la stessa impostazione del Calendario dell'admin. Intestazione bianca col titolo,
// il mese a griglia unita (righe sottili, barrette colorate per evento, oggi con un filo rosso, giorno scelto con un
// anello blu) e, a destra, la colonna bianca con gli eventi del giorno selezionato (risposta, orari, note, lista di carico).
// I colori delle barrette dicono la risposta: da confermare, accettato, rifiutato. I dati e le azioni arrivano da FreelanceHome.
const dateStr = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const TASK_COLOR = '#0066cc'
const MAX_ROWS = 3
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return dateStr(d) }

// Barrette di una settimana. Un evento presente in giorni consecutivi diventa UNA barra lunga (come nel Calendario dell'admin);
// se prosegue nella settimana accanto la barra porta una freccina. Ogni barra prende la prima corsia libera in tutte le sue
// colonne (prima quelle su più giorni); oltre MAX_ROWS corsie il giorno mostra "+N".
function weekBars(week, byDay, taskLabel) {
  const bars = []
  const has = (date, id) => !!byDay[date]?.events.some(x => x.ev.id === id)
  const ids = [...new Set(week.flatMap(c => (byDay[c.date]?.events || []).map(x => x.ev.id)))]
  ids.forEach(id => {
    for (let col = 0; col < 7; col++) {
      if (!has(week[col].date, id)) continue
      let end = col
      while (end < 6 && has(week[end + 1].date, id)) end++
      const { ev, shifts } = byDay[week[col].date].events.find(x => x.ev.id === id)
      const time = shifts.find(sh => sh.time)?.time?.split('–')[0] || ''
      const contL = col === 0 && has(addDays(week[0].date, -1), id)
      const contR = end === 6 && has(addDays(week[6].date, 1), id)
      const span = end - col + 1
      const name = span > 1 || contL || contR || !time ? ev.name : `${time} ${ev.name}`
      bars.push({ key: `${id}-${col}`, col, span, contL, contR, time, state: ev.response || 'pending', text: `${contL ? '‹ ' : ''}${name}${contR ? ' ›' : ''}` })
      col = end
    }
  })
  week.forEach((c, col) => (byDay[c.date]?.tasks || []).forEach(tk => bars.push({ key: tk.id, col, span: 1, contL: false, contR: false, time: tk.startTime || '', state: 'task', text: `${tk.startTime ? `${tk.startTime} ` : ''}${tk.label || taskLabel}` })))
  bars.sort((a, b) => (b.span > 1) - (a.span > 1) || a.col - b.col || b.span - a.span || a.time.localeCompare(b.time))
  const taken = []
  const hidden = Array(7).fill(0)
  bars.forEach(bar => {
    const cols = Array.from({ length: bar.span }, (_, i) => bar.col + i)
    let lane = 0
    while (cols.some(c => taken[lane]?.[c])) lane++
    taken[lane] ||= []
    cols.forEach(c => { taken[lane][c] = true })
    bar.lane = lane
    if (lane >= MAX_ROWS) cols.forEach(c => { hidden[c]++ })
  })
  return { bars: bars.filter(b => b.lane < MAX_ROWS), hidden }
}
const PHASE_KEY = { montaggio: 'calendar.legendAssembly', smontaggio: 'calendar.legendDisassembly' }
const lastDayOf = ev => (ev.dateEnd && ev.dateEnd >= ev.date ? ev.dateEnd : ev.date)
const label = { margin: 0, fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--c-ink3)' }

const CSS = `
.fl-d-cell { transition: background .1s ease, box-shadow .1s ease; }
.fl-d-cell:hover { background: var(--c-alt) !important; }
.fl-d-cell:focus-visible, .fl-d-btn:focus-visible { outline: 2px solid #0066cc; outline-offset: -2px; }
.fl-d-col { scrollbar-width: none; -ms-overflow-style: none; }
.fl-d-col::-webkit-scrollbar { display: none; width: 0; height: 0; }
`

export default function FreelanceDesktop({ data, byDay, respond, busyId, respondError, tab = 'calendar', onTab, onOpenList, day: keptDay = null, onDayChange, children }) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const { me, team, today } = data
  const events = data.events
  const fmt = (d, o) => capitalize(formatDate(`${d}T12:00:00`, o, lang))
  const names = monthNames(lang)

  // Giorno scelto all'apertura: il primo da oggi in poi con qualcosa in programma, altrimenti oggi
  const firstUpcoming = useMemo(() => Object.keys(byDay).sort().find(d => d >= today) || today, [byDay, today])
  const [selected, setSelectedState] = useState(keptDay || firstUpcoming)
  const setSelected = d => { setSelectedState(d); onDayChange?.(d) }
  const [cursor, setCursor] = useState(() => { const d = keptDay || firstUpcoming; return { year: Number(d.slice(0, 4)), month: Number(d.slice(5, 7)) - 1 } })

  const go = delta => setCursor(c => { const d = new Date(c.year, c.month + delta, 1); return { year: d.getFullYear(), month: d.getMonth() } })
  const goToday = () => { setCursor({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 }); setSelected(today) }
  const isCurrentMonth = cursor.year === Number(today.slice(0, 4)) && cursor.month === Number(today.slice(5, 7)) - 1

  // Settimane intere da lunedì: i giorni dei mesi vicini restano sfumati, come nel Calendario dell'admin
  const cells = useMemo(() => {
    const first = new Date(cursor.year, cursor.month, 1, 12)
    const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7))
    const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate()
    const rows = Math.ceil((((first.getDay() + 6) % 7) + daysInMonth) / 7)
    return Array.from({ length: rows * 7 }, (_, i) => {
      const d = new Date(start); d.setDate(start.getDate() + i)
      return { date: dateStr(d), day: d.getDate(), current: d.getMonth() === cursor.month }
    })
  }, [cursor])
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => capitalize(new Date(2024, 0, 1 + i, 12).toLocaleDateString(lang, { weekday: 'short' }))), [lang])

  const colorOf = state => (state === 'task' ? TASK_COLOR : RESPONSE_COLOR[state])
  const pending = events.filter(ev => !ev.response && lastDayOf(ev) >= today)
  const goPending = () => {
    const d = Object.keys(byDay).sort().find(x => x >= today && byDay[x].events.some(({ ev }) => !ev.response))
    if (!d) return
    setSelected(d)
    setCursor({ year: Number(d.slice(0, 4)), month: Number(d.slice(5, 7)) - 1 })
  }

  const day = byDay[selected]
  const anyEvent = Object.keys(byDay).length > 0
  const dayCount = day ? day.events.length + day.tasks.length : 0

  return (
    <div style={{ height: '100dvh', display: 'flex', flexDirection: 'column', background: 'var(--bg)', color: 'var(--c-ink)', overflow: 'hidden' }}>
      <style>{CSS}</style>

      {/* Intestazione bianca, come nel Calendario dell'admin */}
      <header style={{ position: 'relative', background: 'var(--c-surface)', borderBottom: '1px solid var(--c-line)', padding: '18px 32px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: '-0.5px', whiteSpace: 'nowrap' }}>{t(tab === 'lists' ? 'freelance.tabLists' : tab === 'settings' ? 'freelance.tabSettings' : 'calendar.title')}</h1>
          <span style={{ fontSize: 13, color: 'var(--c-ink3)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{team.name}</span>
        </div>
        <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}><FreelanceTabs tab={tab} onChange={onTab} /></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
          <span style={{ fontSize: 14, fontWeight: 700 }}>{t('guest.hello', { name: me.name })}</span>
          <LogoutButton name={me.name} className="btn btn-secondary" style={{ padding: '8px 16px', fontSize: 13 }} />
        </div>
      </header>

      {tab !== 'calendar' ? children : <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 16, padding: '0 0 0 16px' }}>
        {/* Colonna del mese */}
        <div className="fl-d-col" style={{ flex: 1, minWidth: 0, overflowY: 'auto', overscrollBehavior: 'contain', paddingBottom: 48, paddingInlineEnd: 0 }}>
          {pending.length > 0 && (
            <button type="button" className="btn-no-anim fl-d-btn" onClick={goPending}
              style={{ width: '100%', marginTop: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, textAlign: 'left', padding: '12px 14px', borderRadius: 12, background: `${RESPONSE_COLOR.pending}18`, border: `1.5px solid ${RESPONSE_COLOR.pending}`, color: 'var(--c-ink)' }}>
              <span style={{ fontSize: 14, fontWeight: 800 }}>{t('freelance.toConfirm', { count: pending.length })}</span>
              <span style={{ fontSize: 13, fontWeight: 800, color: RESPONSE_COLOR.pending, whiteSpace: 'nowrap' }}>{t('freelance.toConfirmGo')} ›</span>
            </button>
          )}

          {/* Navigazione mese, centrata */}
          <div style={{ display: 'flex', justifyContent: 'center', padding: '20px 0 10px', minHeight: 36 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <button type="button" onClick={() => go(-1)} aria-label={t('freelance.prevMonth')} className="btn-no-anim fl-d-btn"
                style={{ width: 22, height: 22, borderRadius: 6, background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, color: 'var(--c-ink3)' }}>‹</button>
              <button type="button" onClick={goToday} className="btn-no-anim rc-cal-today-btn fl-d-btn"
                style={{ textAlign: 'center', background: 'none', border: 'none', padding: '2px 10px', borderRadius: 9 }}>
                <div style={{ fontSize: 15, fontWeight: 800, whiteSpace: 'nowrap', color: 'var(--c-ink)' }}>{names[cursor.month]} {cursor.year}</div>
                <div className="rc-cal-today-label" style={{ fontSize: 11, fontWeight: 800, marginTop: 1, color: isCurrentMonth ? '#e63946' : 'var(--c-ink2)' }}>{t('guest.today')}</div>
              </button>
              <button type="button" onClick={() => go(1)} aria-label={t('freelance.nextMonth')} className="btn-no-anim fl-d-btn"
                style={{ width: 22, height: 22, borderRadius: 6, background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, color: 'var(--c-ink3)' }}>›</button>
            </div>
          </div>

          {/* Griglia unita in un contenitore con bordo, separata solo da righe sottili */}
          <div style={{ background: 'var(--c-surface)', border: '1px solid var(--c-line)', borderRadius: 16, overflow: 'hidden' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', borderBottom: '1px solid var(--c-line)' }}>
              {weekdays.map((w, i) => (
                <div key={i} style={{ textAlign: 'center', fontSize: 11.5, fontWeight: 700, color: 'var(--c-ink3)', textTransform: 'uppercase', letterSpacing: '0.4px', padding: '9px 0' }}>{w}</div>
              ))}
            </div>
            {Array.from({ length: cells.length / 7 }, (_, w) => {
              const week = cells.slice(w * 7, w * 7 + 7)
              const isLastRow = w === cells.length / 7 - 1
              const { bars, hidden } = weekBars(week, byDay, t('guest.task'))
              return (
                <div key={week[0].date} style={{ position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))' }}>
                  {week.map((cell, col) => {
                    const info = byDay[cell.date]
                    const isToday = cell.date === today, isPast = cell.date < today, isSel = cell.date === selected
                    const names = [...(info?.events || []).map(x => x.ev.name), ...(info?.tasks || []).map(tk => tk.label || t('guest.task'))]
                    return (
                      <button key={cell.date} type="button" className="fl-d-cell btn-no-anim" onClick={() => { setSelected(cell.date); if (!cell.current) setCursor({ year: Number(cell.date.slice(0, 4)), month: Number(cell.date.slice(5, 7)) - 1 }) }}
                        aria-pressed={isSel} aria-current={isToday ? 'date' : undefined}
                        aria-label={`${fmt(cell.date, { weekday: 'long', day: 'numeric', month: 'long' })}${names.length ? ` · ${names.join(', ')}` : ''}`}
                        style={{
                          position: 'relative', minHeight: 118, borderRadius: 0, padding: '8px 6px 6px', minWidth: 0,
                          borderRight: col === 6 ? 'none' : '1px solid var(--c-line)', borderBottom: isLastRow ? 'none' : '1px solid var(--c-line)',
                          background: isSel ? 'rgba(0,102,204,0.08)' : isToday ? 'rgba(230,57,70,0.045)' : cell.current ? 'var(--c-surface)' : 'transparent',
                          boxShadow: isSel ? 'inset 0 0 0 1.5px #0066cc' : isToday ? 'inset 0 2px 0 #e63946' : 'none',
                          opacity: cell.current ? (isPast ? 0.5 : 1) : 0.3,
                          display: 'flex', flexDirection: 'column', alignItems: 'center', cursor: 'pointer',
                        }}>
                        <span style={{ fontSize: 14, lineHeight: '18px', fontWeight: isToday ? 800 : 600, color: isToday ? 'var(--accent)' : (cell.current ? 'var(--text)' : 'var(--text3)') }}>{cell.day}</span>
                        {hidden[col] > 0 && <span aria-hidden="true" style={{ marginTop: 'auto', fontSize: 9.5, fontWeight: 800, color: 'var(--text3)' }}>+{hidden[col]}</span>}
                      </button>
                    )
                  })}
                  {/* Le barre stanno sopra le celle e non intercettano il tocco: si tocca sempre il giorno */}
                  <div aria-hidden="true" style={{ position: 'absolute', insetInline: 0, top: 31, display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gridAutoRows: 16, rowGap: 3, pointerEvents: 'none' }}>
                    {bars.map(bar => {
                      const c = colorOf(bar.state), declined = bar.state === 'declined'
                      const covered = week.slice(bar.col, bar.col + bar.span)
                      const opacity = covered.every(x => !x.current) ? 0.3 : covered.every(x => x.date < today) ? 0.5 : 1
                      return (
                        <span key={bar.key} style={{
                          gridColumn: `${bar.col + 1} / span ${bar.span}`, gridRow: bar.lane + 1, minWidth: 0, opacity,
                          marginInlineStart: bar.contL ? 0 : 6, marginInlineEnd: bar.contR ? 0 : 6,
                          fontSize: 9.5, fontWeight: 700, lineHeight: '16px', padding: '0 5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'center',
                          borderStartStartRadius: bar.contL ? 0 : 4, borderEndStartRadius: bar.contL ? 0 : 4, borderStartEndRadius: bar.contR ? 0 : 4, borderEndEndRadius: bar.contR ? 0 : 4,
                          background: declined ? 'var(--c-surface)' : c, color: declined ? c : '#fff', boxShadow: declined ? `inset 0 0 0 1px ${c}` : 'none', textDecoration: declined ? 'line-through' : 'none',
                        }}>{bar.text}</span>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Legenda */}
          <div style={{ display: 'flex', gap: 12, marginTop: 14, padding: '0 0 0 4px', flexWrap: 'wrap' }}>
            {[['pending', 'freelance.legendPending'], ['accepted', 'freelance.legendAccepted'], ['declined', 'freelance.legendDeclined'], ['task', 'freelance.legendTask']].map(([k, key]) => (
              <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: colorOf(k), display: 'inline-block' }} />
                <span style={{ fontSize: 12, color: 'var(--text2)' }}>{t(key)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Colonna bianca a destra: il giorno selezionato */}
        <aside className="fl-d-col" style={{ width: 'clamp(380px, 32vw, 460px)', flexShrink: 0, background: 'var(--c-surface)', borderLeft: '1px solid var(--c-line)', padding: '20px 28px', overflowY: 'auto', overscrollBehavior: 'contain' }}>
          <p style={{ ...label, marginBottom: 4 }}>{selected === today ? t('guest.today') : fmt(selected, { weekday: 'long' })}</p>
          <h2 style={{ margin: '0 0 16px', fontSize: 22, fontWeight: 800, letterSpacing: '-0.4px' }}>{fmt(selected, { day: 'numeric', month: 'long', year: 'numeric' })}</h2>
          {respondError && <p role="alert" style={{ margin: '0 0 12px', fontSize: 13.5, fontWeight: 700, color: RESPONSE_COLOR.declined }}>{t('freelance.respondError')}</p>}
          {dayCount === 0 ? (
            <p style={{ margin: '24px 0 0', fontSize: 14, color: 'var(--c-ink2)', lineHeight: 1.55, textAlign: 'center' }}>{anyEvent ? t('freelance.dayEmpty') : t('freelance.nothingYet')}</p>
          ) : (
            <>
              {day.events.map(({ ev, shifts }) => (
                <AssignedEventCard key={`${ev.id}-${selected}`} ev={ev} shifts={shifts} response={ev.response} busy={busyId === ev.id}
                  canRespond={lastDayOf(ev) >= today} onRespond={respond} calendarButtons onOpenList={onOpenList} />
              ))}
              {day.tasks.map(tk => (
                <div key={tk.id} style={{ border: '1px solid var(--c-line)', borderRadius: 16, padding: '12px 14px', marginBottom: 14, background: 'var(--c-surface)' }}>
                  <span style={{ fontSize: 17, fontWeight: 800, fontVariantNumeric: 'tabular-nums' }}>{tk.startTime && tk.endTime ? `${tk.startTime}–${tk.endTime}` : t('guest.allDay')}</span>
                  <p style={{ margin: '3px 0 0', fontSize: 14, fontWeight: 600 }}>{tk.label || t('guest.task')}</p>
                </div>
              ))}
            </>
          )}
        </aside>
      </div>}
    </div>
  )
}
