/**
 * Pure view maths for the TODO panel: how long a row has been open and how far its due date is.
 * Kept out of the bundle so `test/automation-todo-view.test.mjs` can pin the numbers without a DOM.
 */

const DAY_MS = 86_400_000

export function dateKeyOf(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (part) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function dueKeyOf(item) {
  return typeof item?.dueAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.dueAt) ? item.dueAt : ''
}

function dayNumber(key) {
  const [year, month, day] = key.split('-').map(Number)
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return Number.NaN
  return Math.floor(Date.UTC(year, month - 1, day) / DAY_MS)
}

/**
 * `elapsedDays` counts from the first mention; `remainingDays` is undefined for a row without a due
 * date (the panel then says how long it has been open instead of counting down).
 */
export function todoAge(item, now = new Date()) {
  const first = typeof item?.firstSeenAt === 'string' ? dateKeyOf(item.firstSeenAt) : ''
  if (first === '') return undefined
  const elapsed = Math.max(0, dayNumber(dateKeyOf(now)) - dayNumber(first))
  const due = dueKeyOf(item)
  if (due === '') return { elapsedDays: elapsed, remainingDays: undefined }
  return { elapsedDays: elapsed, remainingDays: dayNumber(due) - dayNumber(dateKeyOf(now)) }
}
