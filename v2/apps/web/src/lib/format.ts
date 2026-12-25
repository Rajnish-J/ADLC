/** Turns a name from the API, such as in_progress, into words. */
export const words = (name: string) => name.replaceAll('_', ' ')

/** Fixed formats in UTC, so that the server and the browser render the same text. */
export const day = (time: string) => time.slice(0, 10)
export const minute = (time: string) => `${time.slice(0, 16).replace('T', ' ')} UTC`
