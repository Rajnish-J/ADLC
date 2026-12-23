/** Where to go after sign-in: a path in this app. Anything that could lead to another site becomes `/`. */
export function safeReturnPath(path: string | null): string {
  // Browsers drop tabs and line breaks and read \ as /, so none of them may appear.
  if (!path || !/^\/(?![/\\])/.test(path) || /[\\\p{Cc}]/u.test(path)) return '/'
  return path
}
