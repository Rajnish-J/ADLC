// How the values of a form become what the API takes.

export type FormErrors<V> = Partial<Record<keyof V, string>>
export type FormResult<V, T> = { input: T; errors?: never } | { input?: never; errors: FormErrors<V> }

/** One message per field: it says what is allowed, whatever is wrong. */
export function errorsOf<V extends object>(
  issues: readonly { path: readonly PropertyKey[] }[],
  messages: Record<keyof V, string>,
): FormErrors<V> {
  const fields = issues.map(({ path }) => path[0]).filter((name): name is keyof V & string => name! in messages)
  return Object.fromEntries(fields.map((name) => [name, messages[name]])) as FormErrors<V>
}

/** Text separated by commas, as a list. */
export const listOf = (text: string) =>
  text
    .split(',')
    .map((one) => one.trim())
    .filter(Boolean)

/** The values that are not the same as in `before`. */
export function changedOnly<T extends object>(next: T, before: object): Partial<T> {
  const old = before as Record<string, unknown>
  const changed = Object.entries(next).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(old[name]))
  return Object.fromEntries(changed) as Partial<T>
}

/** The query of an address. What is null is left out. */
export function queryOf(values: object): string {
  const given = Object.entries(values).flatMap(([name, value]) => (value === null ? [] : [[name, String(value)]]))
  return given.length > 0 ? `?${new URLSearchParams(given)}` : ''
}
