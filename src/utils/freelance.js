import { reauthenticateWithCredential, EmailAuthProvider, updatePassword } from 'firebase/auth'
import { auth } from '../firebase'

// Solo in locale: anteprima con dati finti (s../dev/demoData.js, pagina /demo/freelance). In produzione questa riga vale null e il file demo non viene incluso.
const demo = () => (import.meta.env.DEV && typeof window !== 'undefined' && window.__FREELANCE_DEMO__ ? import('../dev/demoData') : null)

// Account Freelance (personale esterno con login, ruolo 'freelance'): vedi api/_freelance.js. Il Freelance non legge Firestore
// dal client: i suoi eventi glieli restituisce il server, controllando chi chiama.

// Eventi e attività assegnati a chi è collegato. `error`: 'plan' (la squadra non è su un piano Pro) | 'error' (rete/server).
export async function fetchFreelanceView() {
  const d = demo(); if (d) return (await d).view()
  try {
    const user = auth.currentUser
    if (!user) return { error: 'error' }
    const idToken = await user.getIdToken()
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ action: 'freelance-view' }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { error: data.code === 'plan' ? 'plan' : 'error' }
    return { data }
  } catch {
    return { error: 'error' }
  }
}

// Accetta o rifiuta un evento assegnato (`response`: 'accepted' | 'declined'). Ritorna true se il server l'ha salvata.
export async function respondToEvent(eventId, response) {
  const d = demo(); if (d) return (await d).respond(eventId, response)
  try {
    const user = auth.currentUser
    if (!user) return false
    const idToken = await user.getIdToken()
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ action: 'freelance-respond', eventId, response }),
    })
    return res.ok
  } catch {
    return false
  }
}

// Indirizzo personale per abbonare il proprio calendario (Apple Calendario, Outlook…) agli eventi assegnati: si aggiorna da solo.
// Ritorna l'indirizzo https (il chiamante lo apre come webcal://) oppure null.
export async function fetchCalendarFeedUrl() {
  const d = demo(); if (d) return (await d).calendarUrl()
  try {
    const user = auth.currentUser
    if (!user) return null
    const idToken = await user.getIdToken()
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ action: 'freelance-feed-url' }),
    })
    const data = await res.json().catch(() => ({}))
    return res.ok ? data.url || null : null
  } catch {
    return null
  }
}

// Spunta "pronto" o "caricato" su una riga della lista di carico (`field`: 'pronto' | 'loaded', `value`: true/false).
// Ritorna { ok: true, pronto, loaded } con lo stato definitivo della riga, oppure { ok: false, code } (es. 'stock' = non disponibile
// in magazzino, 'returned' = già rientrato, 'loaded' = è già caricato, 'not_accepted' / 'out_of_window' = non ancora possibile).
// `itemIds`: una riga, oppure tutte quelle di una riga unita (stesso oggetto in più liste). `rows` = come sono rimaste.
export async function markItem(eventId, itemIds, field, value) {
  const d = demo(); if (d) return (await d).markItem(eventId, itemIds, field, value)
  try {
    const user = auth.currentUser
    if (!user) return { ok: false, code: 'error' }
    const idToken = await user.getIdToken()
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ action: 'freelance-item', eventId, itemId: itemIds[0], itemIds, field, value }),
    })
    const data = await res.json().catch(() => ({}))
    return res.ok ? { ok: true, rows: data.rows || [] } : { ok: false, code: data.code || 'error' }
  } catch {
    return { ok: false, code: 'error' }
  }
}

// Righe scelte e relative schede (watt, canali DMX, kit) per "Potenza e patch DMX". Ritorna { items, catalog } oppure null.
export async function fetchPowerData(eventId, itemIds) {
  const d = demo(); if (d) return (await d).powerData(eventId, itemIds)
  try {
    const user = auth.currentUser
    if (!user) return null
    const idToken = await user.getIdToken()
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ action: 'freelance-power', eventId, itemIds }),
    })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

// Cambia la propria password (serve quella attuale). Ritorna { ok: true } oppure { ok: false, code: 'wrong-password' | 'error' }.
export async function changeOwnPassword(currentPassword, newPassword) {
  const d = demo(); if (d) return (await d).changePassword(currentPassword, newPassword)
  try {
    const user = auth.currentUser
    if (!user?.email) return { ok: false, code: 'error' }
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, currentPassword))
    await updatePassword(user, newPassword)
    try { sessionStorage.setItem('__ap', newPassword) } catch { /* memoria bloccata: va bene lo stesso */ }
    return { ok: true }
  } catch (e) {
    return { ok: false, code: e?.code === 'auth/wrong-password' || e?.code === 'auth/invalid-credential' ? 'wrong-password' : 'error' }
  }
}
