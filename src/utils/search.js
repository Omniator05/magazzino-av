// Ricerca "tollerante", uguale in tutta l'app: non contano maiuscole, accenti, spazi e trattini.
// "32 A", "32A", "cavo 32a" trovano "Cavo CEE 32A"; "leon" trova "Léon"; "5pin" trova "DMX 5-pin".

const plain = value => String(value ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/,/g, '.')          // 2,5 = 2.5
  .replace(/[-_'’]/g, '')

// Testo senza spazi, per il confronto
export const foldText = value => plain(value).replace(/\s+/g, '')

// Parole cercate. Un numero seguito da una sigla corta resta unito ("32 a" → "32a"): da sola la "a" si
// troverebbe in quasi tutti i nomi. Una parola attaccata a un numero si stacca ("cavo32a" → "cavo", "32a"),
// ma non le sigle di due lettere come "sm58".
export const searchTerms = query => plain(query)
  .replace(/(\d)\s+([a-z]{1,2})(?![a-z0-9])/g, '$1$2')
  .replace(/([a-z]{3,})(?=\d)/g, '$1 ')
  .split(/\s+/)
  .filter(Boolean)

// true se TUTTE le parole cercate compaiono in almeno uno dei campi (in qualsiasi ordine).
// Con la ricerca vuota è sempre true.
export const matchesSearch = (query, ...fields) => {
  const terms = searchTerms(query)
  if (terms.length === 0) return true
  // "|" tra i campi: una parola non può nascere a cavallo di due campi diversi
  const haystack = fields.map(foldText).join('|')
  return terms.every(term => haystack.includes(term))
}
