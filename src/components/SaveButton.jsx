import { useState } from 'react'
import { Check } from './Icon'

// Bottone "Crea"/"Salva" con feedback sul bottone stesso invece che un modal
// che sparisce di scatto senza nessuna conferma: durante il salvataggio
// mostra uno spinner, alla riuscita una spunta verde per un attimo — SOLO
// DOPO il chiamante chiude il modal (di solito con l'animazione già esistente
// di useModalDrag, drag.close), così l'utente vede la conferma prima che la
// finestra sparisca invece di un pop-via istantaneo.
//
// Contratto di `onSave`: deve risolvere a `true` se ha davvero scritto
// qualcosa (mostra la spunta e chiude), o a qualunque cosa NON sia `true`
// (false, undefined...) se si è fermato prima — validazione fallita, limite
// del piano gratuito raggiunto, conferma rifiutata — nel qual caso il
// bottone torna semplicemente cliccabile, senza spunta né chiusura né errore
// (il chiamante ha già mostrato il proprio messaggio, es. testo inline).
// Un errore LANCIATO invece è un salvataggio davvero fallito (rete,
// permessi...): il bottone torna cliccabile E, se passato, `onError` scuote
// il modal (jiggle) — a differenza dei rami sopra, qui l'utente non ha
// nessun altro indizio che qualcosa non sia andato a buon fine.
//
// Due opzioni (spente di default, per i bottoni dei modal che si chiudono da soli):
// - `errorFeedback`: con un errore lanciato il bottone diventa ROSSO con una X per un paio di secondi, poi torna
//   cliccabile (invece di tornare subito normale).
// - `autoReset`: per i bottoni che NON chiudono nulla a fine azione: la spunta (o la X) dura un attimo e il bottone
//   torna com'era, invece di restare sulla spunta.
export default function SaveButton({ onSave, onDone, onError, disabled, className = 'btn btn-primary btn-full', style, children, errorFeedback = false, autoReset = false }) {
  const [state, setState] = useState('idle') // idle | saving | success | error

  const handleClick = async () => {
    if (state !== 'idle' || disabled) return
    setState('saving')
    try {
      const ok = await onSave()
      if (ok !== true) { setState('idle'); return }
      setState('success')
      setTimeout(() => { onDone?.(); if (autoReset) setState('idle') }, autoReset ? 1400 : 550)
    } catch (e) {
      onError?.()
      if (errorFeedback) { setState('error'); setTimeout(() => setState('idle'), 2400) }
      else setState('idle')
    }
  }

  return (
    <button
      onClick={handleClick}
      disabled={disabled || state !== 'idle'}
      className={className}
      style={{
        display:'flex', alignItems:'center', justifyContent:'center', gap:7,
        transition:'background-color 0.2s ease',
        ...(state === 'success' ? { backgroundColor:'var(--green)', borderColor:'var(--green)', ...(errorFeedback || autoReset ? { color:'#fff' } : {}) } : {}),
        ...(state === 'error' ? { backgroundColor:'var(--red)', borderColor:'var(--red)', color:'#fff' } : {}),
        // Il disabilitato dell'app è sbiadito: spunta e X di questi bottoni devono restare ben visibili
        ...(state !== 'idle' && (errorFeedback || autoReset) ? { opacity:1 } : {}),
        ...style,
      }}
    >
      {state === 'saving' ? (
        <>
          <span style={{ width:15, height:15, ...(errorFeedback || autoReset ? { border:'2px solid color-mix(in srgb, currentColor 28%, transparent)', borderTopColor:'currentColor' } : { border:'2px solid rgba(255,255,255,0.4)', borderTop:'2px solid var(--c-surface)' }), borderRadius:'50%', animation:'saveBtnSpin 0.7s linear infinite', flexShrink:0 }} />
          <style>{`@keyframes saveBtnSpin { to { transform: rotate(360deg); } }`}</style>
        </>
      ) : state === 'success' ? (
        <span style={{ display:'flex', animation:'saveBtnPop 0.28s cubic-bezier(0.16,1,0.3,1) both' }}>
          <Check size={17} />
          <style>{`@keyframes saveBtnPop { from{opacity:0; transform:scale(0.6)} to{opacity:1; transform:scale(1)} }`}</style>
        </span>
      ) : state === 'error' ? (
        <span role="alert" style={{ display:'flex', animation:'saveBtnPop 0.28s cubic-bezier(0.16,1,0.3,1) both' }}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-label="Errore"><path d="M18 6 6 18M6 6l12 12"/></svg>
          <style>{`@keyframes saveBtnPop { from{opacity:0; transform:scale(0.6)} to{opacity:1; transform:scale(1)} }`}</style>
        </span>
      ) : children}
    </button>
  )
}
