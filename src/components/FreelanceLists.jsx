import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import AssignedEventCard, { RESPONSE_COLOR } from './AssignedEventCard'
import EventPowerPatch from './EventPowerPatch'
import { fetchPowerData } from '../utils/freelance'
import { Check, Truck } from './Icon'
import { formatDate, capitalize } from '../utils/formatDate'
import { resolveCategories, iconFor } from '../utils/categories'
import { matchesSearch } from '../utils/search'
import { mergeEqualRows, memberIds, lineProgress, mergedLabels } from '../utils/mergeRows'

// Liste di carico del Freelance: l'elenco dei suoi eventi in arrivo (con quanto è già pronto / caricato) e la pagina di
// una lista, fatta come quella dei magazzinieri (WorkerScanner.jsx): selettore delle fasi, riquadro di quanti ne mancano,
// categorie con le icone della squadra e righe con i pulsanti "Pronto" e "Carico" (senza rientro, selezione, mancanti o
// extra). Accanto ci sono i dettagli dell'evento. Le spunte sono possibili solo quando il server lo consente (`ev.canMark`:
// evento accettato, dal giorno prima alla fine); altrimenti la lista si legge e un avviso dice perché.
const PHASES = [
  { field: 'pronto', color: '#059669', progress: 'freelance.progressReady' },
  { field: 'loaded', color: '#d97706', progress: 'freelance.progressLoaded' },
]
const ALL_LISTS = '__all__'
const lastDayOf = ev => (ev.dateEnd && ev.dateEnd >= ev.date ? ev.dateEnd : ev.date)
const label = { margin: 0, fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--c-ink3)' }
const panel = { background: 'var(--c-surface)', border: '1px solid var(--c-line)', borderRadius: 16, overflow: 'hidden' }

export function FreelanceTabs({ tab, onChange, stretch = false }) {
  const { t } = useTranslation()
  return (
    <div role="tablist" style={{ display: 'flex', gap: 4, background: 'var(--c-fill)', borderRadius: 10, padding: 3, width: stretch ? '100%' : 'fit-content' }}>
      {[['calendar', 'freelance.tabCalendar'], ['lists', 'freelance.tabLists'], ['settings', 'freelance.tabSettings']].map(([key, text]) => (
        <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => onChange(key)} className="btn-no-anim"
          style={{ flex: stretch ? '1 1 auto' : 'none', minHeight: stretch ? 40 : 32, padding: stretch ? '6px 8px' : '6px 16px', borderRadius: 8, fontSize: stretch ? 13.5 : 12.5, fontWeight: 700, whiteSpace: 'nowrap', background: tab === key ? '#e63946' : 'transparent', color: tab === key ? '#fff' : 'var(--c-ink2)' }}>
          {t(text)}
        </button>
      ))}
    </div>
  )
}

const useFmt = () => {
  const { i18n } = useTranslation()
  return (d, o) => capitalize(formatDate(`${d}T12:00:00`, o, i18n.language))
}
const rangeText = (fmt, ev) => (lastDayOf(ev) > ev.date
  ? `${fmt(ev.date, { day: 'numeric', month: 'long' })} → ${fmt(lastDayOf(ev), { day: 'numeric', month: 'long' })}`
  : fmt(ev.date, { weekday: 'long', day: 'numeric', month: 'long' }))

export function FreelanceListIndex({ events, today, onOpen }) {
  const { t } = useTranslation()
  const fmt = useFmt()
  const upcoming = events.filter(ev => lastDayOf(ev) >= today)
  if (upcoming.length === 0) return <p style={{ ...panel, padding: 22, fontSize: 14, color: 'var(--c-ink2)', textAlign: 'center', lineHeight: 1.55 }}>{t('freelance.noLists')}</p>
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 12 }}>
      {upcoming.map(ev => {
        // Stessi numeri della pagina della lista: con più liste un oggetto ripetuto conta una volta
        const count = field => (ev.lists.length > 1 ? lineProgress(ev.items, field) : { total: ev.items.length, done: ev.items.filter(i => i[field]).length })
        const { total, done: ready } = count('pronto')
        const loaded = count('loaded').done
        const state = ev.response || 'pending'
        const stateKey = { pending: 'freelance.legendPending', accepted: 'freelance.legendAccepted', declined: 'freelance.legendDeclined' }[state]
        return (
          <button key={ev.id} type="button" onClick={() => onOpen(ev.id)} className="btn-no-anim"
            style={{ ...panel, textAlign: 'left', padding: '14px 16px', color: 'var(--c-ink)', opacity: state === 'declined' ? 0.6 : 1, display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'stretch' }}>
            <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={label}>{ev.date === today ? t('guest.today') : rangeText(fmt, ev)}</span>
              <span style={{ fontSize: 10.5, fontWeight: 800, color: RESPONSE_COLOR[state], background: `${RESPONSE_COLOR[state]}1f`, borderRadius: 6, padding: '2px 8px', whiteSpace: 'nowrap' }}>{t(stateKey)}</span>
            </span>
            <span style={{ fontSize: 17, fontWeight: 800, overflowWrap: 'anywhere' }}>{ev.name}</span>
            {ev.location && <span style={{ fontSize: 12.5, color: 'var(--c-ink2)' }}>{ev.location}</span>}
            {total === 0 ? <span style={{ fontSize: 12.5, color: 'var(--c-ink3)' }}>{t('guest.noItems')}</span> : (
              <span style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 }}>
                {[[PHASES[0], ready], [PHASES[1], loaded]].map(([p, done]) => (
                  <span key={p.field} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ flex: 1, height: 6, borderRadius: 3, background: 'var(--c-fill)', overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${(done / total) * 100}%`, background: p.color }} /></span>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--c-ink2)', fontVariantNumeric: 'tabular-nums', minWidth: 112, textAlign: 'end' }}>{t(p.progress, { done, total })}</span>
                  </span>
                ))}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

// Stesso selettore delle fasi dei magazzinieri (cursore che scorre), con due fasi invece di tre
const STEPPER_CSS = `
.fl-stepper { position: relative; display: grid; grid-template-columns: 1fr 1fr; padding: 4px; border-radius: 14px; background: var(--card2); border: 1px solid var(--border); }
.fl-stepper-thumb { position: absolute; top: 4px; bottom: 4px; inset-inline-start: 4px; width: calc((100% - 8px) / 2); border-radius: 10px; transition: transform .35s cubic-bezier(.65,0,.35,1), background .25s ease; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
[dir="rtl"] .fl-stepper-thumb { scale: -1 1; }
.fl-stepper-btn { position: relative; z-index: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 10px 4px; min-height: 44px; border-radius: 10px; background: transparent; color: var(--text2); font-size: 13px; font-weight: 700; transition: color .25s ease; -webkit-tap-highlight-color: transparent; }
.fl-stepper-btn.active { color: #fff; }
@media (prefers-reduced-motion: reduce) { .fl-stepper-thumb { transition: none; } }
`
const rowButton = { minHeight: 44, padding: '7px 10px', borderRadius: 8, fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', WebkitTapHighlightColor: 'transparent' }
const badge = (bg, color, border) => ({ background: bg, color, border: `1px solid ${border}`, borderRadius: 6, padding: '1px 6px', fontSize: 10, fontWeight: 800, flexShrink: 0 })

// Casella di selezione (come in selezione multipla dei magazzinieri): `some` = solo alcune delle righe sotto
const checkbox = (on, some = false, size = 22) => ({ width: size, height: size, borderRadius: 6, flexShrink: 0, border: `2px solid ${on || some ? 'var(--accent)' : 'var(--border)'}`, background: on || some ? 'var(--accent)' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 13, fontWeight: 900, lineHeight: 1 })

function ItemRow({ ev, item, phase, iconOf, onToggleItem, markBusy, selecting, selected, onSelect }) {
  const { t } = useTranslation()
  const done = !!item[phase]
  const locked = !ev.canMark || !!markBusy
  const busy = field => markBusy === `${item.id}:${field}`
  const toggle = field => onToggleItem(ev.id, memberIds(item), field, !item[field])
  return (
    <div style={{ borderBottom: '1px solid var(--border)', background: selecting && selected ? 'rgba(216,56,63,0.06)' : 'transparent' }}>
      <div role={selecting ? 'checkbox' : undefined} aria-checked={selecting ? selected : undefined} tabIndex={selecting ? 0 : undefined}
        onClick={selecting ? () => onSelect(memberIds(item)) : undefined}
        onKeyDown={selecting ? e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onSelect(memberIds(item)) } } : undefined}
        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', cursor: selecting ? 'pointer' : 'default' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, opacity: done && !selecting ? 0.45 : 1, transition: 'opacity 0.3s' }}>
          {selecting && <span aria-hidden="true" style={checkbox(selected)}>{selected ? '✓' : ''}</span>}
          <span aria-hidden="true" style={{ fontSize: 20, flexShrink: 0 }}>{iconOf(item.isExtra ? 'Extra' : item.category)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <p style={{ margin: 0, fontWeight: 700, fontSize: 14, overflowWrap: 'anywhere', color: item.returned ? 'var(--text2)' : 'var(--text)', textDecoration: item.returned ? 'line-through' : 'none' }}>{item.name}</p>
              {item.isExtra && <span style={badge('rgba(245,166,35,0.15)', 'var(--accent2)', 'rgba(245,166,35,0.35)')}>EXTRA</span>}
              {item.pronto && !item.loaded && <span style={badge('rgba(5,150,105,0.12)', '#059669', 'rgba(5,150,105,0.3)')}>✓ {t('freelance.phaseReady').toUpperCase()}</span>}
              {item.location && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(79,195,247,0.12)', border: '1px solid rgba(79,195,247,0.25)', borderRadius: 8, padding: '3px 10px', color: 'var(--blue)', fontSize: 13, fontWeight: 800 }}>
                  <span aria-hidden="true">📍</span>{item.location}
                </span>
              )}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4, marginTop: 4 }}>
              <span style={{ fontWeight: 900, fontSize: 20, color: 'var(--text)', lineHeight: 1 }}>{item.qty || 1}</span>
              <span style={{ fontSize: 12, color: 'var(--text2)', fontWeight: 500 }}>{t('workerScanner.piecesUnit')}</span>
            </div>
            {item._breakdown && <p style={{ color: 'var(--text2)', fontSize: 11.5, fontWeight: 600, margin: '2px 0 0', lineHeight: 1.4 }}>{item._breakdown}</p>}
          </div>
        </div>
        {selecting ? null : item.returned ? (
          <span style={{ ...rowButton, minWidth: 80, background: 'rgba(52,211,153,0.15)', color: 'var(--green)' }}>{t('guest.statusReturned')}</span>
        ) : !item.loaded ? (
          <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
            <button type="button" className="rc-action-btn" disabled={locked} aria-pressed={!!item.pronto} onClick={() => toggle('pronto')}
              style={{ ...rowButton, background: item.pronto ? 'rgba(5,150,105,0.15)' : 'var(--card2)', color: item.pronto ? '#059669' : 'var(--text3)', border: item.pronto ? '1.5px solid rgba(5,150,105,0.35)' : '1.5px solid transparent', opacity: busy('pronto') || !ev.canMark ? 0.5 : 1 }}>
              {item.pronto ? t('eventDetail.readyDone') : t('eventDetail.ready')}
            </button>
            <button type="button" className="rc-action-btn" disabled={locked} aria-pressed={false} onClick={() => toggle('loaded')}
              style={{ ...rowButton, minWidth: 70, background: 'var(--card2)', color: 'var(--text)', border: '1.5px solid var(--border)', opacity: busy('loaded') || !ev.canMark ? 0.5 : 1 }}>
              {t('workerScanner.toLoadShort')}
            </button>
          </div>
        ) : (
          <button type="button" className="rc-action-btn" disabled={locked} aria-pressed onClick={() => toggle('loaded')}
            style={{ ...rowButton, minWidth: 80, flexShrink: 0, border: 'none', background: 'rgba(245,166,35,0.18)', color: 'var(--accent2)', opacity: busy('loaded') || !ev.canMark ? 0.5 : 1 }}>
            {t('workerScanner.loadedShort')}
          </button>
        )}
      </div>
      {/* Come ai magazzinieri: la nota resta in vista finché la riga non è fatta per la fase in corso */}
      {item.eventNote && !done && (
        <div style={{ padding: '9px 16px 11px', background: 'rgba(245,166,35,0.13)', borderInlineStart: '3px solid #f5a623' }}>
          <p style={{ margin: '0 0 2px', fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.5px', color: '#b7791f' }}>{t('workerScanner.noteLabelEvent')}</p>
          <p style={{ margin: 0, color: 'var(--text)', fontSize: 13.5, fontWeight: 600, lineHeight: 1.5 }}>{item.eventNote}</p>
        </div>
      )}
    </div>
  )
}

function PhaseStepper({ phase, onChange }) {
  const { t } = useTranslation()
  return (
    <div className="fl-stepper" role="tablist" aria-label={t('guest.loadList')}>
      <style>{STEPPER_CSS}</style>
      <div className="fl-stepper-thumb" style={{ transform: `translateX(${phase === 'loaded' ? 100 : 0}%)`, background: phase === 'loaded' ? 'var(--accent2)' : 'var(--blue)' }} />
      {[{ key: 'pronto', label: t('workerScanner.phasePronto'), Icon: Check }, { key: 'loaded', label: t('workerScanner.phaseLoad'), Icon: Truck }].map(p => (
        <button key={p.key} type="button" role="tab" aria-selected={phase === p.key} className={`fl-stepper-btn btn-no-anim${phase === p.key ? ' active' : ''}`} onClick={() => onChange(p.key)}>
          <p.Icon size={15} />
          {p.label}
        </button>
      ))}
    </div>
  )
}

function LoadList({ ev, phase, team, today, onToggleItem, markBusy, markError }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  // Selezione per "Potenza e patch DMX": si può fare anche quando le spunte sono bloccate (è solo un calcolo)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [power, setPower] = useState(null)        // { items, catalog } = finestra aperta
  const [powerBusy, setPowerBusy] = useState(false)
  const [powerError, setPowerError] = useState(false)
  const stopSelecting = () => { setSelecting(false); setSelectedIds(new Set()); setPowerError(false) }
  const toggleIds = (ids, force) => setSelectedIds(prev => {
    const next = new Set(prev)
    const add = force ?? !ids.every(id => next.has(id))
    ids.forEach(id => (add ? next.add(id) : next.delete(id)))
    return next
  })
  const openPower = async () => {
    setPowerBusy(true); setPowerError(false)
    const data = await fetchPowerData(ev.id, [...selectedIds])
    setPowerBusy(false)
    if (data) setPower(data)
    else setPowerError(true)
  }
  const categories = resolveCategories(team)
  const iconOf = name => iconFor(categories, name)
  // Stesso ordine dei magazzinieri: Kit, poi le categorie della squadra, Extra e infine Altro (dove finisce anche chi non ha più la sua)
  const order = ['Kit', ...categories.map(c => c.name).filter(n => n !== 'Altro'), 'Extra', 'Altro']
  const categoryOf = i => { const raw = i.isExtra ? 'Extra' : (i.category || 'Altro'); return order.includes(raw) ? raw : 'Altro' }
  const listName = l => l.name || (l.id === 'main' ? t('eventDetail.mainListName') : t('eventDetail.listUnnamed'))
  // Più liste: come i magazzinieri si parte da "Tutte", con lo stesso oggetto unito in una riga (quantità sommate)
  const [activeList, setActiveList] = useState(ALL_LISTS)
  const multiList = ev.lists.length > 1
  const merged = multiList && activeList === ALL_LISTS
  const inView = merged || !multiList ? ev.items : ev.items.filter(i => i.listId === activeList)
  const { total, done } = merged ? lineProgress(inView, phase) : { total: inView.length, done: inView.filter(i => i[phase]).length }
  const asLines = rows => (merged
    ? mergeEqualRows(rows).map(l => (l._members ? { ...l, ...mergedLabels(l._members, ev.lists, m => m.listId, listName) } : l))
    : rows)
  const visible = asLines(inView.filter(i => matchesSearch(query, i.name)))
  const visibleIds = visible.flatMap(memberIds)
  const selectedLines = asLines(inView).filter(l => memberIds(l).some(id => selectedIds.has(id))).length
  const showList = id => { setActiveList(id); setQuery(''); setSelectedIds(new Set()) }

  const lockedKey = ev.canMark ? null
    : ev.response === 'declined' ? 'freelance.listLockedDeclined'
    : lastDayOf(ev) < today ? 'freelance.listLockedPast'
    : ev.response !== 'accepted' ? 'freelance.listLockedPending'
    : 'freelance.listLockedWindow'

  if (ev.items.length === 0) return <p style={{ ...panel, padding: 22, fontSize: 14, color: 'var(--c-ink2)', textAlign: 'center' }}>{t('guest.noItems')}</p>

  const missing = phase === 'pronto' ? t('workerScanner.itemsMissingPrep', { count: total - done }) : t('workerScanner.itemsMissing', { count: total - done })
  const allDone = phase === 'pronto' ? t('workerScanner.allPrepared') : t('workerScanner.allLoaded')
  const ofTotal = phase === 'pronto' ? t('workerScanner.preparedOfTotal', { prepared: done, total }) : t('workerScanner.loadedOfTotal', { loaded: done, total })
  const complete = total > 0 && done === total

  return (
    <div>
      {multiList && (
        <div role="tablist" aria-label={t('guest.loadList')} style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 10 }}>
          {[{ id: ALL_LISTS }, ...ev.lists].map(l => {
            const all = l.id === ALL_LISTS
            const rows = all ? ev.items : ev.items.filter(i => i.listId === l.id)
            const count = all ? lineProgress(rows, phase) : { total: rows.length, done: rows.filter(i => i[phase]).length }
            const on = l.id === activeList
            const color = phase === 'loaded' ? 'var(--accent2)' : 'var(--blue)'
            return (
              <button key={l.id} type="button" role="tab" aria-selected={on} onClick={() => showList(l.id)} className="btn-no-anim"
                style={{ flexShrink: 0, minHeight: 36, padding: '7px 12px', borderRadius: 20, fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', background: on ? color : 'var(--card2)', color: on ? '#fff' : 'var(--text2)', border: `1px solid ${on ? color : 'var(--border)'}` }}>
                {all ? t('workerScanner.allLists') : listName(l)} · {count.done}/{count.total}
              </button>
            )
          })}
        </div>
      )}
      {/* Quanti ne mancano per la fase in corso */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 12, marginBottom: 8, background: complete ? 'rgba(52,211,153,0.10)' : 'rgba(216,56,63,0.07)', border: `1px solid ${complete ? 'rgba(52,211,153,0.30)' : 'rgba(216,56,63,0.20)'}` }}>
        <div style={{ width: 36, height: 36, borderRadius: 10, flexShrink: 0, background: complete ? 'rgba(52,211,153,0.22)' : 'var(--accent)', color: complete ? 'var(--green)' : '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: complete ? 20 : 17 }}>
          {complete ? '✓' : total - done}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 13, color: 'var(--text)' }}>{complete ? allDone : missing}</p>
          <div style={{ marginTop: 5, height: 4, borderRadius: 4, background: 'var(--border)', overflow: 'hidden' }}>
            <div style={{ height: '100%', width: `${total ? (done / total) * 100 : 0}%`, borderRadius: 4, transition: 'width 0.4s ease', background: complete ? 'var(--green)' : 'var(--accent)' }} />
          </div>
          <p style={{ margin: '3px 0 0', fontSize: 11, color: 'var(--text2)' }}>{ofTotal}</p>
        </div>
      </div>

      {lockedKey && <p style={{ margin: '0 0 8px', padding: '11px 14px', borderRadius: 12, background: 'var(--c-fill)', fontSize: 13, fontWeight: 700, color: 'var(--c-ink2)', lineHeight: 1.45 }}>{t(lockedKey)}</p>}
      {ev.canMark && markError && <p role="alert" style={{ margin: '0 0 8px', padding: '11px 14px', borderRadius: 12, background: `${RESPONSE_COLOR.declined}14`, fontSize: 13, fontWeight: 700, color: RESPONSE_COLOR.declined, lineHeight: 1.45 }}>{t(`freelance.markError_${markError}`, { defaultValue: t('freelance.markError_error') })}</p>}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, marginBottom: 12 }}>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flex: 1, minWidth: 0 }}>
        <svg aria-hidden="true" style={{ position: 'absolute', insetInlineStart: 10, pointerEvents: 'none' }} viewBox="0 0 24 24" fill="var(--text3)" width="14" height="14"><path d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z" /></svg>
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('workerScanner.searchItemsPlaceholder')} aria-label={t('workerScanner.searchItemsPlaceholder')}
          style={{ width: '100%', paddingBlock: 9, paddingInline: '32px 10px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--card2)', color: 'var(--text)', fontSize: 13 }} />
      </div>
      <button type="button" className="btn-no-anim" aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
        style={{ background: selecting ? 'var(--card2)' : 'var(--card)', border: '1px solid var(--border)', color: 'var(--text2)', borderRadius: 10, padding: '9px 14px', fontSize: 13, fontWeight: 700, flexShrink: 0, whiteSpace: 'nowrap' }}>
        {selecting ? t('common.cancel') : t('workerScanner.selectButton')}
      </button>
      </div>
      {selecting && visible.length > 0 && (
        <button type="button" className="btn-no-anim" onClick={() => toggleIds(visibleIds)}
          style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'transparent', color: 'var(--text2)', fontSize: 13, fontWeight: 700, padding: '0 2px 10px' }}>
          <span aria-hidden="true" style={checkbox(visibleIds.every(id => selectedIds.has(id)), visibleIds.some(id => selectedIds.has(id)))}>{visibleIds.every(id => selectedIds.has(id)) ? '✓' : visibleIds.some(id => selectedIds.has(id)) ? '–' : ''}</span>
          {t('freelance.selectAll')}
        </button>
      )}

      {visible.length === 0 ? (
        <p style={{ padding: 20, color: 'var(--text2)', textAlign: 'center', fontSize: 14 }}>{query ? t('workerScanner.noItemsMatchSearch', { query }) : t('guest.noItems')}</p>
      ) : (
        <div style={{ ...panel, background: 'var(--card)' }}>
          {order.filter(c => visible.some(i => categoryOf(i) === c)).map((cat, _, cats) => {
            // Da fare prima, fatti in fondo
            const group = visible.filter(i => categoryOf(i) === cat).sort((a, b) => (a[phase] ? 1 : 0) - (b[phase] ? 1 : 0))
            return (
              <div key={cat}>
                {cats.length > 1 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 14px 3px', background: 'var(--bg2)' }}>
                    {selecting && (() => {
                      const ids = group.flatMap(memberIds)
                      const n = ids.filter(id => selectedIds.has(id)).length
                      return (
                        <button type="button" className="btn-no-anim" role="checkbox" aria-checked={n === ids.length ? true : n > 0 ? 'mixed' : false}
                          aria-label={t('workerScanner.selectAllCategoryAria', { name: cat })} onClick={() => toggleIds(ids)} style={{ ...checkbox(n === ids.length, n > 0, 20), padding: 0 }}>
                          {n === ids.length ? '✓' : n > 0 ? '–' : ''}
                        </button>
                      )
                    })()}
                    <span aria-hidden="true" style={{ fontSize: 11 }}>{iconOf(cat)}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text2)', textTransform: 'uppercase', letterSpacing: '0.8px' }}>{cat}</span>
                    <div style={{ flex: 1, height: 1, background: 'var(--border)' }} />
                    <span style={{ fontSize: 10, color: 'var(--text3)' }}>{group.length}</span>
                  </div>
                )}
                {group.map(i => <ItemRow key={i.id} ev={ev} item={i} phase={phase} iconOf={iconOf} onToggleItem={onToggleItem} markBusy={markBusy}
                  selecting={selecting} selected={memberIds(i).every(id => selectedIds.has(id))} onSelect={toggleIds} />)}
              </div>
            )
          })}
        </div>
      )}

      {selecting && (
        <div role="toolbar" aria-label={t('workerScanner.selectToolbarAria')} style={{ position: 'sticky', bottom: 'calc(env(safe-area-inset-bottom) + 12px)', zIndex: 20, marginTop: 12, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: '10px 12px', boxShadow: '0 6px 22px rgba(0,0,0,0.18)' }}>
          {powerError && <p role="alert" style={{ margin: '0 0 8px', fontSize: 12.5, fontWeight: 700, color: RESPONSE_COLOR.declined }}>{t('freelance.powerError')}</p>}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text2)' }}>{t('workerScanner.selectedCount', { count: selectedLines })}</span>
            <button type="button" disabled={selectedIds.size === 0 || powerBusy} onClick={openPower} className="btn-no-anim"
              style={{ minHeight: 44, padding: '0 16px', borderRadius: 22, fontSize: 13.5, fontWeight: 800, background: 'var(--accent)', color: '#fff', opacity: selectedIds.size === 0 || powerBusy ? 0.5 : 1 }}>
              {t('powerPatch.chip')}
            </button>
          </div>
        </div>
      )}
      <EventPowerPatch open={!!power} onClose={() => setPower(null)} scopeLabel={t('powerPatch.scopeSelected', { count: selectedLines })}
        eventItems={power?.items || []} catalog={power?.catalog || []} eventName={ev.name} />
    </div>
  )
}

// Pagina di una lista, con l'intestazione dei magazzinieri (indietro, fasi, nome dell'evento). `wide` (computer): i dettagli
// stanno sempre nella colonna di destra; sul telefono si aprono con il tasto "i" accanto al nome (aperti da soli finché
// l'evento non è accettato, perché lì ci sono "Accetto" e "Non posso").
export function FreelanceListDetail({ ev, team, today, wide, onBack, onRespond, busyId, respondError, onToggleItem, markBusy, markError }) {
  const { t } = useTranslation()
  const fmt = useFmt()
  // Si parte dalla fase da fare: se è già tutto pronto, dal carico
  const [phase, setPhase] = useState(() => (ev.items.length > 0 && ev.items.every(i => i.pronto) ? 'loaded' : 'pronto'))
  const [showDetails, setShowDetails] = useState(() => ev.response !== 'accepted')
  // Tutti i turni dell'evento, ciascuno col suo giorno
  const shifts = ev.blocks.map(b => ({ key: b.id, dateLabel: fmt(b.date, { weekday: 'short', day: 'numeric', month: 'short' }), time: b.startTime && b.endTime ? `${b.startTime}–${b.endTime}` : null, phase: b.phase }))

  const header = (
    <div style={{ background: 'var(--bg2)', borderBottom: '1px solid var(--border)', padding: wide ? '16px 24px 12px' : 'calc(16px + env(safe-area-inset-top)) 16px 12px', flexShrink: 0 }}>
      <div style={wide ? { maxWidth: 780, margin: '0 auto' } : undefined}>
        <button type="button" onClick={onBack} style={{ background: 'var(--card2)', border: '1px solid var(--border)', color: 'var(--text2)', borderRadius: 10, padding: '8px 14px', fontSize: 14, fontWeight: 600, marginBottom: 12 }}>
          ← {t('common.back')}
        </button>
        <PhaseStepper phase={phase} onChange={setPhase} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.name}</h1>
            <p style={{ margin: '1px 0 0', fontSize: 12.5, color: 'var(--text2)' }}>{rangeText(fmt, ev)}</p>
          </div>
          {!wide && (
            <button type="button" onClick={() => setShowDetails(v => !v)} aria-label={t('freelance.eventDetails')} aria-pressed={showDetails}
              style={{ flexShrink: 0, width: 40, height: 40, borderRadius: '50%', background: showDetails ? 'var(--blue)' : 'rgba(79,195,247,0.15)', border: '1px solid rgba(79,195,247,0.35)', color: showDetails ? '#fff' : 'var(--blue)', fontWeight: 900, fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {showDetails ? '✕' : 'i'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
  const details = (
    <>
      {respondError && <p role="alert" style={{ margin: '0 0 12px', fontSize: 13.5, fontWeight: 700, color: RESPONSE_COLOR.declined }}>{t('freelance.respondError')}</p>}
      <AssignedEventCard ev={ev} shifts={shifts} response={ev.response} busy={busyId === ev.id} canRespond={lastDayOf(ev) >= today} onRespond={onRespond} calendarButtons hideList />
      {ev.location && (
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.location)}`} target="_blank" rel="noopener noreferrer"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 46, borderRadius: 12, background: 'var(--c-fill)', color: 'var(--c-ink)', fontSize: 13.5, fontWeight: 800, textDecoration: 'none', marginBottom: 14 }}>
          {t('freelance.openMaps')}
        </a>
      )}
    </>
  )
  const list = <LoadList key={ev.id} ev={ev} phase={phase} team={team} today={today} onToggleItem={onToggleItem} markBusy={markBusy} markError={markError} />

  if (!wide) {
    return (
      <div style={{ minHeight: '100dvh', background: 'var(--bg)', color: 'var(--text)' }}>
        <div style={{ maxWidth: 760, margin: '0 auto' }}>
          {header}
          <div style={{ padding: '10px 12px calc(32px + env(safe-area-inset-bottom))' }}>
            {showDetails && details}
            {list}
          </div>
        </div>
      </div>
    )
  }
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {header}
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', padding: '12px 24px 48px' }}>
          <div style={{ maxWidth: 780, margin: '0 auto' }}>{list}</div>
        </div>
      </div>
      <aside style={{ width: 'clamp(380px, 32vw, 460px)', flexShrink: 0, background: 'var(--c-surface)', borderLeft: '1px solid var(--c-line)', padding: '20px 28px', overflowY: 'auto', overscrollBehavior: 'contain' }}>
        {details}
      </aside>
    </div>
  )
}
