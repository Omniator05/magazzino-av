function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00')
  d.setDate(d.getDate() + days)
  return d.toISOString().split('T')[0]
}
function addMonths(dateStr, months) {
  const d = new Date(dateStr + 'T12:00:00')
  d.setMonth(d.getMonth() + months)
  return d.toISOString().split('T')[0]
}
function addYears(dateStr, years) {
  const d = new Date(dateStr + 'T12:00:00')
  d.setFullYear(d.getFullYear() + years)
  return d.toISOString().split('T')[0]
}

const daysBetween = (from, to) => Math.round((new Date(to + 'T12:00:00') - new Date(from + 'T12:00:00')) / 86400000)

// Le date di una copia dell'evento `ev` che parte il `newDate`: fine, montaggio/smontaggio e orari dei singoli
// giorni scorrono dello stesso numero di giorni. Senza, un noleggio di più giorni ripetuto ogni settimana avrebbe
// la fine della prima occorrenza (quindi diventerebbe di un giorno solo) e il montaggio sempre nello stesso giorno.
export function shiftedDates(ev, newDate) {
  const n = daysBetween(ev.date, newDate)
  const shiftKeys = obj => Object.fromEntries(Object.entries(obj || {}).filter(([, v]) => v).map(([k, v]) => [k, addDays(v, n)]))
  const out = { date: newDate, dateEnd: ev.dateEnd ? addDays(ev.dateEnd, n) : null, phases: shiftKeys(ev.phases) }
  if (ev.dayTimes && Object.keys(ev.dayTimes).length) out.dayTimes = Object.fromEntries(Object.entries(ev.dayTimes).map(([d, v]) => [addDays(d, n), v]))
  return out
}

export function generateDates(startDate, recurrence, endDate) {
  if (recurrence === 'never' || !endDate || endDate <= startDate) return []
  const dates = []
  let current = startDate
  let count = 0
  while (count < 500) {
    let next
    if      (recurrence === 'daily')   next = addDays(current, 1)
    else if (recurrence === 'weekly')  next = addDays(current, 7)
    else if (recurrence === 'monthly') next = addMonths(current, 1)
    else if (recurrence === 'yearly')  next = addYears(current, 1)
    else break
    if (next > endDate) break
    dates.push(next)
    current = next
    count++
  }
  return dates
}
