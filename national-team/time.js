/**
 * Beijing wall-clock helpers for the desk.
 *
 * Capability timestamps arrive as epoch ms at 00:00 Beijing; formatting through UTC (`toISOString`)
 * shifts a 2025 年报 (2025-12-31) to the 30th, so every date goes through this one formatter.
 */
const DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})
const DAY_AND_HOUR = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

/** `YYYY-MM-DD` in Beijing; `null` for anything that is not a usable epoch. */
export function beijingDate(ms) {
  if (!Number.isFinite(ms)) return null
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return null
  return DATE.format(date)
}

/** `{ date, hour, minute }` in Beijing; the hour drives the T+1 provisional window. */
export function beijingParts(ms) {
  const parts = DAY_AND_HOUR.formatToParts(new Date(ms))
  const of = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return { date: `${of('year')}-${of('month')}-${of('day')}`, hour: Number(of('hour')), minute: Number(of('minute')) }
}

/** Wall-clock date of a `YYYY-MM-DD HH:MM:SS` quote stamp, or `null` when unreadable. */
export function dateOfStamp(stamp) {
  const text = String(stamp ?? '')
  return /^\d{4}-\d{2}-\d{2}/u.test(text) ? text.slice(0, 10) : null
}
