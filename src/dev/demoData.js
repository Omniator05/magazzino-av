// SOLO SVILUPPO (npm run dev): dati finti per vedere la home del Freelance in locale, dove le funzioni /api non esistono.
// Si apre da http://localhost:5173/demo/freelance (vedi src/dev/FreelanceDemo.jsx). Le risposte e le spunte funzionano come
// sul server (finestra di date, evento accettato, "caricato" implica "pronto") ma restano solo in memoria: ricaricando
// la pagina si riparte. Non finisce nella versione pubblicata: i punti che lo chiamano sono dietro import.meta.env.DEV.
const ds = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const off = n => { const d = new Date(); d.setDate(d.getDate() + n); return ds(d) }

const items = () => [
  { id: 'i1', name: 'Cassa line array', category: 'Audio', qty: 8, listId: 'main', location: 'Scaffale A', pronto: true, loaded: true },
  { id: 'i2', name: 'Mixer digitale 32ch', category: 'Audio', qty: 1, listId: 'main', pronto: true },
  { id: 'i6', name: 'Radiomicrofono', category: 'Audio', qty: 4, listId: 'main', location: 'Armadio 2' },
  { id: 'i3', name: 'Prolunga 10m', category: 'Corrente', qty: 24, listId: 'main', eventNote: 'Servono anche i 5m' },
  { id: 'i7', name: 'Ciabatta 6 posti', category: 'Corrente', qty: 10, listId: 'main' },
  { id: 'i4', name: 'Americana 2m', category: 'Rigging', qty: 6, listId: 'main', location: 'Corsia 3' },
  { id: 'i8', name: 'Stativo a manovella', category: 'Rigging', qty: 4, listId: 'main' },
  { id: 'i5', name: 'Faro LED RGB', category: 'Luci', qty: 12, listId: 'main', pronto: true, loaded: true, returned: true },
  { id: 'i9', name: 'Macchina del fumo', category: 'Extra', isExtra: true, qty: 1, listId: 'main' },
]
const ev = (id, name, from, to, response, blocks, over = {}) => ({
  id, name, date: off(from), dateEnd: off(to), allDay: false, timeStart: null, timeEnd: null,
  location: 'Parco della Musica, Roma', notes: 'Ingresso carico da via Nord. Chiedere di Marco.', type: 'event', phases: {}, phaseTimes: {},
  lists: [{ id: 'main', name: '' }], items: items(), noShifts: blocks.length === 0, response,
  blocks: blocks.map((b, i) => ({ id: `${id}-b${i}`, date: off(b[0]), startTime: b[1], endTime: b[2], phase: b[3] || null })),
  ...over,
})

let state = null
const fresh = () => ({
  me: { name: 'Giulia Bianchi' },
  team: { name: 'Roadcase Demo' },
  today: off(0),
  events: [
    // Due liste con oggetti ripetuti, per provare la vista "Tutte" che li unisce
    ev('e1', 'Festival Jazz Roma', 0, 0, 'accepted', [[0, '08:00', '13:00', 'montaggio']], {
      lists: [{ id: 'main', name: '' }, { id: 'l2', name: 'Palco' }],
      items: [
        ...items(),
        { id: 'i3__l2', itemRef: 'i3', name: 'Prolunga 10m', category: 'Corrente', qty: 6, listId: 'l2', eventNote: 'Per il fondo palco' },
        { id: 'i6__l2', itemRef: 'i6', name: 'Radiomicrofono', category: 'Audio', qty: 2, listId: 'l2', location: 'Armadio 2' },
      ],
    }),
    ev('e2', 'Convegno Medicina', 1, 1, null, [[1, '10:00', '16:00']]),
    ev('e3', 'Matrimonio Villa Aurora', 1, 1, 'accepted', [[1, '09:00', '12:00', 'montaggio'], [1, '18:00', '23:00', 'smontaggio']]),
    ev('e4', 'Fiera del Libro', 3, 5, 'accepted', [], { allDay: true }),
    ev('e5', 'Concerto in Piazza', 4, 4, 'declined', [[4, '15:00', '23:00', 'smontaggio']]),
    ev('e6', 'Cena aziendale', 8, 8, null, [[8, '17:00', '22:30']]),
    ev('e7', 'Conferenza Stampa', -3, -3, 'accepted', [[-3, '10:00', '12:00']]),
  ],
  tasks: [{ id: 't1', label: 'Ritiro furgone', date: off(2), startTime: '09:00', endTime: '10:30' }],
})
const get = () => (state ||= fresh())
const lastDay = e => (e.dateEnd && e.dateEnd >= e.date ? e.dateEnd : e.date)
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return ds(d) }
const withFlags = e => ({ ...e, canMark: e.response === 'accepted' && off(0) >= addDays(e.date, -1) && off(0) <= lastDay(e) })

const wait = () => new Promise(r => setTimeout(r, 250))

export async function view() {
  await wait()
  const s = get()
  return { data: { ...s, events: s.events.map(withFlags) } }
}

export async function respond(eventId, response) {
  await wait()
  const e = get().events.find(x => x.id === eventId)
  if (!e) return false
  e.response = response
  return true
}

export async function markItem(eventId, itemIds, field, value) {
  await wait()
  const e = get().events.map(withFlags).find(x => x.id === eventId)
  const rows = (get().events.find(x => x.id === eventId)?.items || []).filter(i => itemIds.includes(i.id))
  if (!e || !rows.length) return { ok: false, code: 'error' }
  if (e.response !== 'accepted') return { ok: false, code: 'not_accepted' }
  if (!e.canMark) return { ok: false, code: 'out_of_window' }
  if (rows.some(r => r.returned)) return { ok: false, code: 'returned' }
  if (field === 'pronto' && !value && rows.some(r => r.loaded)) return { ok: false, code: 'loaded' }
  if (field === 'loaded' && value && rows.some(r => r.name === 'Americana 2m')) return { ok: false, code: 'stock' } // per vedere anche l'errore "non disponibile"
  rows.forEach(row => {
    row[field] = value
    if (field === 'loaded' && value) row.pronto = true
  })
  return { ok: true, rows: rows.map(r => ({ id: r.id, pronto: !!r.pronto, loaded: !!r.loaded })) }
}

export const calendarUrl = () => 'http://localhost/demo-calendar.ics'

// Dati di potenza/DMX finti: casse e mixer hanno i watt, i fari anche i canali DMX, il resto è senza dati
const POWER = { 'Cassa line array': { peakPowerW: 900 }, 'Mixer digitale 32ch': { peakPowerW: 120 }, 'Faro LED RGB': { peakPowerW: 180, dmxChannels: 8 }, 'Macchina del fumo': { peakPowerW: 1500, dmxChannels: 1 } }
export async function powerData(eventId, itemIds) {
  await wait()
  const items = (get().events.find(e => e.id === eventId)?.items || []).filter(i => itemIds.includes(i.id))
  return { items, catalog: items.filter(i => POWER[i.name]).map(i => ({ id: i.id, name: i.name, ...POWER[i.name] })) }
}

export async function changePassword(current) {
  await wait()
  return current === 'sbagliata' ? { ok: false, code: 'wrong-password' } : { ok: true } // scrivi "sbagliata" per vedere l'errore
}
