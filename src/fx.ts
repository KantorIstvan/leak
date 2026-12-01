// Exchange rates: the European Central Bank's daily reference rates (plus a few more central banks), through the
// free Frankfurter API. No key, CORS open. Rates are quoted against the euro; any other pair is the cross of two.
import { today } from './lib'

const API = 'https://api.frankfurter.dev/v2/rates'

export interface Quote {
  rate: number // 1 unit of `from` in `to`
  date: string // the working day the rate was published for: a weekend or holiday gets the day before
}

/**
 * The `from` -> `to` rate out of euro quotes. Crossing through the euro keeps the precision: the API quotes
 * HUF -> EUR as 0.00273 (three digits) but EUR -> HUF as 366.73.
 */
export function cross(quotes: { quote: string; rate: number; date: string }[], from: string, to: string): Quote | null {
  const eur = (code: string) => (code === 'EUR' ? 1 : quotes.find((q) => q.quote === code)?.rate)
  const a = eur(from)
  const b = eur(to)
  return a && b ? { rate: b / a, date: quotes[0]?.date ?? today() } : null
}

const cache = new Map<string, Promise<Quote>>()

/**
 * The rate on a day, or the latest one for today and later (a rate is only published once the day's trading
 * is done). Throws when the API is unreachable or does not know the currency.
 */
export function rate(from: string, to: string, day = today()): Promise<Quote> {
  if (from === to) return Promise.resolve({ rate: 1, date: day })
  const date = day >= today() ? 'latest' : day
  // By the real day, not 'latest': the app stays open for days, and Monday's latest is no rate for Thursday.
  const key = `${date === 'latest' ? today() : date}|${from}|${to}`
  let hit = cache.get(key)
  if (!hit) {
    hit = (async () => {
      const quotes = [from, to].filter((c) => c !== 'EUR').join(',')
      const res = await fetch(`${API}?${date === 'latest' ? '' : `date=${date}&`}quotes=${quotes}`)
      if (!res.ok) throw new Error(`No exchange rate for ${from}/${to}`)
      const q = cross(await res.json(), from, to)
      // The latest rate comes dated tomorrow at times; it cannot be from later than today.
      if (q) return { ...q, date: q.date > today() ? today() : q.date }
      // Nothing published for that day yet (it is today somewhere else): the latest one is the closest.
      if (date !== 'latest') return rate(from, to, today())
      throw new Error(`No exchange rate for ${from}/${to}`)
    })()
    cache.set(key, hit)
    hit.catch(() => cache.delete(key)) // offline now is not offline forever
  }
  return hit
}

type Series = { date: string; quote: string; rate: number }[]

/** Daily euro quotes -> the `from` -> `to` rate of a day: the one last published by then, before them all the first. */
export function lookup(series: Series, from: string, to: string) {
  const days = new Map<string, Series>()
  for (const q of series) days.set(q.date, [...(days.get(q.date) ?? []), q])
  const known = [...days.keys()].sort().flatMap((d) => {
    const q = cross(days.get(d)!, from, to)
    return q ? [[d, q.rate] as const] : []
  })
  if (!known.length) throw new Error(`No exchange rate for ${from}/${to}`)
  return (day: string) => (known.findLast(([d]) => d <= day) ?? known[0])[1]
}

/** The `from` -> `to` rates of every day from `since` to today, in one request (see lookup). */
export async function rates(from: string, to: string, since: string) {
  const res = await fetch(`${API}?from=${since}&quotes=${[from, to].filter((c) => c !== 'EUR').join(',')}`)
  if (!res.ok) throw new Error(`No exchange rate for ${from}/${to}`)
  return lookup(await res.json(), from, to)
}

/** "366,73", "0.0027268" -> the number; null unless positive. */
export function parseRate(s: string) {
  const v = s.replace(/[\s ]/g, '').replace(',', '.')
  return /^\d+(\.\d+)?$/.test(v) && Number(v) > 0 ? Number(v) : null
}

/** Foreign minor units -> base minor units at `rate`, or null if that leaves nothing (or is no number). */
export function convert(minor: number, rate: number) {
  const v = Math.round(minor * rate)
  return Number.isSafeInteger(v) && v > 0 ? v : null
}
