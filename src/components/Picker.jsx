import { useState, useRef, useEffect } from 'react'
import { Check, Search } from './Icon'
import { matchesSearch, foldText } from '../utils/search'

const ChevronDown = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 12 15 18 9"/>
  </svg>
)

// Sostituto leggero del <select> nativo: il campo chiuso ha lo stesso
// ingombro/stile di un input, e la lista si apre ANCORATA subito sotto (come
// farebbe il menu nativo), non in un popup/dialogo a schermo intero — bianca
// e con il font dell'app, non quella del sistema operativo che il browser
// non lascia mai personalizzare per un <select> vero.
//
// `searchable`: aggiunge un campo di ricerca in cima al pannello (lente),
// pensato per liste lunghe dove scorrere non basta — es. la scelta
// dell'evento nel modal Ore di lavoro. Filtra su `label`, case-insensitive. Con la tastiera: si scrive e il
// primo risultato è già evidenziato ("corr" → Corrente; prima chi INIZIA con quanto scritto), ↑/↓ cambiano
// scelta, Invio la conferma, Esc chiude solo l'elenco (non il modulo dietro). Senza `searchable` l'elenco è
// comunque usabile da tastiera: ↑/↓/Invio/Esc e, scrivendo le prime lettere, si salta alla voce che inizia così.
export default function Picker({ value, onChange, options, placeholder, ariaLabel, searchable, searchPlaceholder, noResultsLabel }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef(null)
  const searchRef = useRef(null)
  const selected = options.find(o => o.value === value)
  const [active, setActive] = useState(0)     // riga evidenziata da tastiera
  const [kbd, setKbd] = useState(false)        // senza `searchable` la riga evidenziata si vede solo dopo aver usato la tastiera
  const listRef = useRef(null)
  const btnRef = useRef(null)
  const typed = useRef({ text: '', at: 0 })
  const visibleOptions = searchable && query.trim()
    ? options.filter(o => matchesSearch(query, o.label))
        // chi inizia con quanto scritto sta in cima ("corr" → "Corrente" prima di "Cavi e corrente")
        .map((o, i) => ({ o, i, r: foldText(o.label).startsWith(foldText(query)) ? 0 : 1 }))
        .sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.o)
    : options

  // Senza ricerca si parte dalla scelta attuale, scrivendo dal primo risultato
  useEffect(() => {
    if (!open) return
    setKbd(false)
    const at = query.trim() ? 0 : visibleOptions.findIndex(o => o.value === value)
    setActive(Math.max(0, at))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query])
  useEffect(() => {
    if (open) listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active])

  const close = (refocus) => { setOpen(false); if (refocus) btnRef.current?.focus() }
  // Tastiera dell'elenco aperto (campo di ricerca oppure l'elenco stesso)
  const onListKey = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); setKbd(true)
      if (visibleOptions.length) setActive(a => (a + (e.key === 'ArrowDown' ? 1 : -1) + visibleOptions.length) % visibleOptions.length)
    } else if (e.key === 'Enter') {
      // niente invio del modulo né "conferma" del modal dietro: qui Invio sceglie solo la riga evidenziata
      e.preventDefault(); e.stopPropagation()
      const o = visibleOptions[active]
      if (o) onChange(o.value)
      close(true)
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation()
      close(true)
    } else if (!searchable && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
      // "corr" → salta a Corrente: le lettere si sommano finché non passa un attimo
      e.preventDefault()
      const now = Date.now()
      const text = (now - typed.current.at > 900 ? '' : typed.current.text) + e.key
      typed.current = { text, at: now }
      const f = foldText(text)
      const at = options.findIndex(o => foldText(o.label).startsWith(f))
      const any = at >= 0 ? at : options.findIndex(o => foldText(o.label).includes(f))
      if (any >= 0) { setKbd(true); setActive(any) }
    }
  }

  useEffect(() => {
    if (!open) return
    setQuery('')
    if (searchable) searchRef.current?.focus()
    else listRef.current?.focus({ preventScroll: true })
    const onOutside = e => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false) }
    const onKey = e => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('touchstart', onOutside)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onOutside)
      document.removeEventListener('touchstart', onOutside)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, searchable])

  return (
    <div ref={rootRef} style={{ position:'relative' }}>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        className="btn-no-anim"
        style={{
          display:'flex', alignItems:'center', gap:8, width:'100%',
          border:'1px solid var(--border2)', background:'var(--card)', color: selected ? 'var(--text)' : 'var(--text3)',
          borderRadius:'var(--radius-sm)', padding:'12px 14px', fontSize:15, fontFamily:'inherit', textAlign:'start',
        }}
      >
        {selected?.icon && <span style={{ fontSize:17, flexShrink:0, display:'flex' }}>{selected.icon}</span>}
        <span style={{ flex:1, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {selected ? selected.label : (placeholder || '')}
        </span>
        <span style={{ color:'var(--text2)', flexShrink:0, display:'flex', transition:'transform 0.15s ease', transform: open ? 'rotate(180deg)' : 'none' }}>
          <ChevronDown />
        </span>
      </button>

      {open && (
        <div
          style={{
            position:'absolute', top:'calc(100% + 6px)', left:0, right:0, zIndex:50,
            background:'var(--card)', border:'1px solid var(--border2)', borderRadius:'var(--radius-sm)',
            boxShadow:'0 12px 32px rgba(0,0,0,0.16)', overflow:'hidden',
          }}
        >
          {searchable && (
            <div style={{ display:'flex', alignItems:'center', gap:8, padding:'9px 12px', borderBottom:'1px solid var(--border)' }}>
              <span style={{ color:'var(--text3)', flexShrink:0, display:'flex' }}><Search size={15} /></span>
              <input
                ref={searchRef}
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={onListKey}
                placeholder={searchPlaceholder}
                style={{ flex:1, minWidth:0, border:'none', background:'transparent', fontSize:14, fontFamily:'inherit', padding:0 }}
              />
            </div>
          )}
          <div ref={listRef} role="listbox" tabIndex={-1} onKeyDown={searchable ? undefined : onListKey} style={{ maxHeight:230, overflowY:'auto', padding:6, outline:'none' }}>
            {visibleOptions.length === 0 && noResultsLabel && (
              <p style={{ padding:'14px 10px', fontSize:13, color:'var(--text3)', textAlign:'center' }}>
                {noResultsLabel}
              </p>
            )}
            {visibleOptions.map((o, idx) => {
              const isSelected = o.value === value
              const isActive = (searchable || kbd) && idx === active
              return (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-active={isActive || undefined}
                  onMouseMove={idx !== active ? () => { setActive(idx); if (!searchable) setKbd(true) } : undefined}
                  onClick={() => { onChange(o.value); setOpen(false); btnRef.current?.focus({ preventScroll: true }) }}
                  className="btn-no-anim picker-option"
                  style={{
                    display:'flex', alignItems:'center', gap:10, width:'100%', textAlign:'start',
                    padding:'10px', borderRadius:8, fontFamily:'inherit',
                    background: isSelected ? 'rgba(230,57,70,0.08)' : (isActive ? 'var(--card2)' : undefined),
                    color: isSelected ? 'var(--accent)' : 'var(--text)',
                    fontWeight: isSelected ? 700 : 500, fontSize:14,
                  }}
                >
                  {o.icon && <span style={{ fontSize:17, flexShrink:0, display:'flex' }}>{o.icon}</span>}
                  <span style={{ flex:1, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{o.label}</span>
                  {isSelected && <span style={{ flexShrink:0, display:'flex' }}><Check size={15} /></span>}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {/* L'hover di default dei bottoni (ombra+luce) sull'intera riga era
          eccessivo per una lista di opzioni — solo uno sfondo leggero. */}
      <style>{`
        .picker-option { background: transparent; }
        @media (hover: hover) and (pointer: fine) {
          .picker-option:hover { background: var(--card2); }
        }
      `}</style>
    </div>
  )
}
