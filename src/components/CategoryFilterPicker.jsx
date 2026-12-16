import { useState, useRef, useEffect } from 'react'
import { matchesSearch, foldText } from '../utils/search'

// Filtro per categoria del pannello Filtri (Inventario): campo compatto che al tap si espande in una griglia di
// pulsanti. Dentro c'è un campo di ricerca già attivo: si scrive "corr", la prima voce che combacia (prima chi
// INIZIA così) è già evidenziata e Invio la sceglie; ↑/↓ cambiano voce, Esc richiude solo la griglia.
//
// `onChange('')` = "tutte le categorie"; altrimenti il nome della categoria scelta. Il chiamante decide se
// riscegliere la stessa la toglie (qui non si sa quale è attiva oltre a `value`).
export default function CategoryFilterPicker({ value, onChange, categories, allLabel, placeholder, noResultsLabel, label }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef(null)
  const btnRef = useRef(null)
  const gridRef = useRef(null)

  const all = [{ value: '', label: allLabel }, ...categories.map(c => ({ value: c, label: c }))]
  const q = query.trim()
  const shown = q
    ? all.filter(o => matchesSearch(q, o.label))
        .map((o, i) => ({ o, i, r: foldText(o.label).startsWith(foldText(q)) ? 0 : 1 }))
        .sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.o)
    : all

  useEffect(() => { if (open) { setQuery(''); inputRef.current?.focus() } }, [open])
  useEffect(() => { setActive(0) }, [query, open])
  useEffect(() => {
    if (open) gridRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, active, query])

  const choose = (v) => { onChange(v); setOpen(false); btnRef.current?.focus({ preventScroll: true }) }
  const onKey = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (shown.length) setActive(a => (a + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length)
    } else if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation()
      const o = shown[active]
      if (o) choose(o.value)
    } else if (e.key === 'Escape') {
      // chiude solo la griglia, non il pannello dietro
      e.preventDefault(); e.stopPropagation()
      setOpen(false); btnRef.current?.focus({ preventScroll: true })
    }
  }

  return (
    <>
      <button
        ref={btnRef}
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="btn-no-anim"
        style={{
          width:'100%', display:'flex', alignItems:'center', justifyContent:'space-between',
          padding:'9px 10px', borderRadius:8, fontSize:13, fontWeight:600, marginBottom: open ? 6 : 14,
          background:'var(--card2)', border:'1px solid var(--border)',
          color: value ? 'var(--text)' : 'var(--text2)',
        }}
      >
        <span style={{ display:'flex', alignItems:'center', gap:6, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
          {value || allLabel}
        </span>
        <span style={{ flexShrink:0, fontSize:10, color:'var(--text2)', transition:'transform 0.15s', transform: open ? 'rotate(180deg)' : 'none' }}>▼</span>
      </button>
      {open && (
        <div style={{ marginBottom:14 }}>
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={onKey}
            placeholder={placeholder}
            aria-label={label || placeholder}
            style={{ fontSize:13, marginBottom:6 }}
          />
          <div ref={gridRef} style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:6 }}>
            {shown.length === 0 && noResultsLabel && (
              <p style={{ gridColumn:'1 / -1', padding:'10px', fontSize:12, color:'var(--text3)', textAlign:'center' }}>{noResultsLabel}</p>
            )}
            {shown.map((o, idx) => {
              const on = o.value === value
              const isActive = idx === active
              return (
                <button
                  key={o.value || '__all'}
                  onClick={() => choose(o.value)}
                  onMouseMove={isActive ? undefined : () => setActive(idx)}
                  aria-pressed={on}
                  data-active={isActive || undefined}
                  className="btn-no-anim"
                  style={{
                    padding:'7px 8px', borderRadius:8, fontSize:11.5, fontWeight:700, textAlign:'left',
                    overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap',
                    background: on ? 'var(--accent)' : 'var(--card2)',
                    color: on ? '#fff' : 'var(--text2)',
                    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                    // la voce che Invio sceglierebbe: bordo e leggero alone nel colore dell'app
                    ...(isActive ? { borderColor:'var(--accent)', boxShadow:'0 0 0 2px rgba(230,57,70,0.22)' } : {}),
                  }}
                >
                  {o.label}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}
