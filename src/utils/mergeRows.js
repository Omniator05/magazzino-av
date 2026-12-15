// Vista "Tutte le liste" dei magazzinieri: lo stesso oggetto presente in più liste si mostra come UNA riga
// con le quantità sommate (5 + 5 = 10). È solo un modo di disegnarle: su Firestore restano righe separate,
// ognuna nella sua lista, e ogni azione sulla riga unita le tocca tutte.
import { foldText } from './search'

// Stesso oggetto: stesso articolo di magazzino; per gli Extra (scritti a mano) lo stesso nome.
const objectKey = row => row.isExtra ? `x:${foldText(row.name)}` : `c:${row.itemRef || row.id}`

// Kit, bauli numerati e righe con scansioni a metà restano separate: ognuna ha il suo conteggio pezzo per pezzo.
const hasOwnCounting = row => !!row.isBundle || (row.instanceNumbers || []).length > 0 ||
  [['pronto', 'pronto'], ['load', 'loaded'], ['return', 'returned']].some(([phase, field]) =>
    !row[field] && ((row.scannedInstances?.[phase] || []).length > 0 || (row.scannedCount?.[phase] || 0) > 0))

// Si uniscono solo righe nello STESSO stato (e sullo stesso furgone): se una lista è già caricata e l'altra no,
// restano due righe, una fatta e una da fare. null = questa riga non si unisce mai.
export const mergeKey = row => hasOwnCounting(row) ? null : [
  objectKey(row), row.vehicleId || '',
  !!row.pronto, !!row.loaded, !!row.returned, !!row.mancante, !!row.returnedConsumed, !!row.returnedBroken,
].join('|')

export const membersOf = row => row._members || [row]
export const memberIds = row => membersOf(row).map(m => m.id)

// Righe da disegnare. La riga unita ha l'id della prima, la qty sommata e `_members` con le righe vere.
export const mergeEqualRows = rows => {
  const groups = new Map()
  rows.forEach(row => {
    const key = mergeKey(row) ?? `solo|${row.id}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  })
  return [...groups.values()].map(members => members.length === 1 ? members[0] : {
    ...members[0],
    qty: members.reduce((sum, m) => sum + (m.qty || 1), 0),
    _members: members,
  })
}

// Contatore "X di Y" coerente con la vista unita: un oggetto in due liste conta una volta, ed è fatto
// solo quando è fatto in tutte. I mancanti non entrano nel totale (come nel conteggio normale).
export const lineProgress = (rows, field) => {
  const lines = new Map()
  rows.filter(r => !r.mancante).forEach(row => {
    const key = mergeKey(row) === null ? `solo|${row.id}` : `${objectKey(row)}|${row.vehicleId || ''}`
    lines.set(key, (lines.get(key) ?? true) && !!row[field])
  })
  return { total: lines.size, done: [...lines.values()].filter(Boolean).length }
}

// Sotto la riga unita: da quali liste vengono i pezzi ("5 Principale + 5 Palco") e le note dell'evento, ognuna col
// nome della sua lista. `lists` nell'ordine in cui mostrarle.
export const mergedLabels = (members, lists, listIdOf, nameOf) => {
  const perList = lists
    .map(l => ({ name: nameOf(l), rows: members.filter(m => listIdOf(m) === l.id) }))
    .filter(l => l.rows.length > 0)
  return {
    _breakdown: perList.length > 1 ? perList.map(l => `${l.rows.reduce((s, r) => s + (r.qty || 1), 0)} ${l.name}`).join(' + ') : null,
    eventNote: perList.flatMap(l => [...new Set(l.rows.map(r => r.eventNote).filter(Boolean))].map(note => `${l.name}: ${note}`)).join(' · '),
  }
}

const noScans = (row, phase) => ({
  scannedInstances: { ...(row.scannedInstances || {}), [phase]: [] },
  scannedCount: { ...(row.scannedCount || {}), [phase]: 0 },
})

// Spunta (o toglie) un campo su tutte le righe di una riga unita. Tocca solo quelle ancora nello stato di
// partenza (un collega può averne già cambiata una). `changed` = le righe toccate, com'erano PRIMA:
// servono per giacenza e cronologia. Stesse regole del tocco su una riga singola.
export const applyGroupChange = (eventItems, ids, field, value, { intact = true } = {}) => {
  const wanted = new Set(ids)
  const changed = []
  const items = eventItems.map(row => {
    if (!wanted.has(row.id) || !!row[field] === value) return row
    if (field === 'returned' && (!row.loaded || row.returnedBroken)) return row
    changed.push(row)
    if (field === 'pronto') return { ...row, pronto: value, ...(value ? {} : noScans(row, 'pronto')) }
    if (field === 'loaded') return { ...row, loaded: value, ...(value ? { pronto: true } : noScans(row, 'load')) }
    if (field === 'returned') return { ...row, returned: value, returnedConsumed: value ? !intact : false, ...(value ? { pronto: true, loaded: true } : noScans(row, 'return')) }
    return { ...row, [field]: value }
  })
  return { items, changed }
}

// Quantità scelta su una riga unita ("ne carico 7 su 10") distribuita sulle righe vere, in ordine.
export const splitAcross = (members, n) => {
  let left = n
  return members.map(row => {
    const take = Math.max(0, Math.min(row.qty || 1, left))
    left -= take
    return { row, take }
  })
}
