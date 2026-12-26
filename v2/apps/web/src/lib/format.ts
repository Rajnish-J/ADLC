/** Turns a name from the API, such as in_progress, into words. */
export const words = (name: string) => name.replaceAll('_', ' ')

/** Fixed formats in UTC, so that the server and the browser render the same text. */
export const day = (time: string) => time.slice(0, 10)
export const minute = (time: string) => `${time.slice(0, 16).replace('T', ' ')} UTC`

/** How long something took, such as 1 h 5 min. */
export function duration(from: string, to: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000))
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}
