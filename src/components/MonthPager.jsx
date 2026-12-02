import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// Mese di calendario che si TRASCINA col dito, come nelle app native: la griglia segue il dito mentre si muove, il mese
// precedente / successivo entra insieme, e al rilascio si scatta al mese vicino (oltre un quarto di larghezza o con un
// colpo veloce) oppure si torna al proprio posto. Lo scorrimento verticale della pagina resta libero: il gesto viene preso
// solo quando parte in orizzontale. Vale per dito e penna, non per il mouse (sul computer ci sono le frecce).
//   monthKey: identifica il mese mostrato (cambia → la griglia torna al centro)
//   renderPage(offset): la griglia del mese a `offset` mesi da quello mostrato (-1, 0, 1); i vicini si disegnano solo
//   mentre si trascina.
const LOCK_PX = 8           // quanto si deve muovere il dito prima di decidere se è un trascinamento o uno scorrimento
const DISTANCE = 0.25       // frazione di larghezza oltre cui si cambia mese
const FLING = 0.4           // px/ms: un colpo veloce cambia mese anche se corto
const SNAP_MS = 260

export default function MonthPager({ monthKey, onPrev, onNext, renderPage }) {
  const boxRef = useRef(null)
  const trackRef = useRef(null)
  const gesture = useRef(null)
  const snapping = useRef(false)
  const dragged = useRef(false)
  const timer = useRef(null)
  const [active, setActive] = useState(false) // true mentre si trascina o si sta assestando

  // La posizione si scrive direttamente sull'elemento: nessun ridisegno di React a ogni movimento del dito
  const place = (x, animate) => {
    const el = trackRef.current
    if (!el) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.style.transition = animate && !reduce ? `transform ${SNAP_MS}ms cubic-bezier(0.22, 0.61, 0.36, 1)` : 'none'
    el.style.transform = x ? `translate3d(${x}px, 0, 0)` : ''
  }

  const reset = () => { snapping.current = false; place(0, false); setActive(false) }

  // Mese cambiato (dal trascinamento o dalle frecce): nello stesso fotogramma la griglia nuova è al centro
  useLayoutEffect(() => { clearTimeout(timer.current); reset() }, [monthKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(timer.current), [])

  // I mesi vicini possono avere una settimana in più: mentre si trascina il riquadro è alto quanto il più alto, così non si tagliano
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    box.style.minHeight = active ? `${Math.max(...[...trackRef.current.children].map(c => c.offsetHeight))}px` : ''
  }, [active])

  const snap = (x, delta) => {
    snapping.current = true
    place(x, true)
    timer.current = setTimeout(() => {
      if (delta > 0) onNext()
      else if (delta < 0) onPrev()
      else reset()
    }, SNAP_MS + 20)
  }

  const onPointerDown = e => {
    dragged.current = false
    if (e.pointerType === 'mouse' || !e.isPrimary || snapping.current) return
    gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, locked: false, lastX: e.clientX, lastT: e.timeStamp, speed: 0 }
  }
  const onPointerMove = e => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id) return
    const dx = e.clientX - g.x, dy = e.clientY - g.y
    if (!g.locked) {
      if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return
      if (Math.abs(dy) >= Math.abs(dx)) { gesture.current = null; return } // scorrimento verticale: lo gestisce la pagina
      g.locked = true
      dragged.current = true
      setActive(true)
      try { boxRef.current.setPointerCapture(e.pointerId) } catch { /* il dito è già andato via */ }
    }
    const dt = e.timeStamp - g.lastT
    if (dt > 0) g.speed = (e.clientX - g.lastX) / dt
    g.lastX = e.clientX
    g.lastT = e.timeStamp
    place(dx, false)
  }
  const onPointerUp = e => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id) return
    gesture.current = null
    if (!g.locked) return
    const dx = e.clientX - g.x
    const width = boxRef.current.offsetWidth
    // Il colpo veloce vale solo se il dito si muoveva ancora quando si è alzato, nello stesso verso del trascinamento
    const flung = Math.abs(g.speed) > FLING && Math.sign(g.speed) === Math.sign(dx) && e.timeStamp - g.lastT < 100
    if (Math.abs(dx) < width * DISTANCE && !flung) { snap(0, 0); return }
    const rtl = getComputedStyle(boxRef.current).direction === 'rtl'
    snap(Math.sign(dx) * width, (dx < 0 ? 1 : -1) * (rtl ? -1 : 1))
  }
  const onPointerCancel = e => {
    const g = gesture.current
    if (!g || e.pointerId !== g.id) return
    gesture.current = null
    if (g.locked) snap(0, 0)
  }
  // Dopo un trascinamento il rilascio non deve "toccare" il giorno sotto il dito
  const onClickCapture = e => {
    if (!dragged.current) return
    dragged.current = false
    e.preventDefault()
    e.stopPropagation()
  }

  const side = { position: 'absolute', top: 0, width: '100%', pointerEvents: 'none' }
  return (
    <div ref={boxRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onClickCapture={onClickCapture}
      style={{ overflow: 'hidden', touchAction: 'pan-y' }}>
      <div ref={trackRef} style={{ position: 'relative', willChange: active ? 'transform' : undefined }}>
        {active && <div aria-hidden="true" style={{ ...side, insetInlineEnd: '100%' }}>{renderPage(-1)}</div>}
        <div>{renderPage(0)}</div>
        {active && <div aria-hidden="true" style={{ ...side, insetInlineStart: '100%' }}>{renderPage(1)}</div>}
      </div>
    </div>
  )
}
