// Versions of tools, compared with a range such as `>=22.13`, `^22.13.0 || >=24` or `>=3.12,<4`.

type Version = [number, number, number]

const PART = /^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/

/** The version in what a tool prints, such as `v24.1.0`, `Python 3.12.3` or `go version go1.24 linux/amd64`. */
export function versionIn(output: string): string | null {
  return /\d+(?:\.\d+)+/.exec(output)?.[0] ?? /\d+/.exec(output)?.[0] ?? null
}

const numbers = (version: string): Version => {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map((part) => Number.parseInt(part, 10) || 0)
  return [major, minor, patch]
}

const compare = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** From the first version that fits to the first one that no longer does. Null when the text is not understood. */
function boundsOf(part: string): { from?: Version; to?: Version } | null {
  const match = PART.exec(part)
  if (!match) return null
  const [, sign = '', major, minor, patch] = match
  const isOpen = (digits: string | undefined) => digits === undefined || digits === 'x' || digits === '*'
  const from = numbers([major, minor, patch].map((digits) => (isOpen(digits) ? '0' : digits)).join('.'))
  /** The first version after all that start with the given numbers. */
  const after: Version = isOpen(minor)
    ? [from[0] + 1, 0, 0]
    : isOpen(patch)
      ? [from[0], from[1] + 1, 0]
      : [from[0], from[1], from[2] + 1]
  switch (sign) {
    case '>=':
      return { from }
    case '>':
      return { from: after }
    case '<':
      return { to: from }
    case '<=':
      return { to: after }
    case '~':
      return { from, to: isOpen(minor) ? after : [from[0], from[1] + 1, 0] }
    case '^':
      if (from[0] > 0 || isOpen(minor)) return { from, to: [from[0] + 1, 0, 0] }
      return { from, to: from[1] > 0 || isOpen(patch) ? [0, from[1] + 1, 0] : after }
    default:
      return { from, to: after }
  }
}

/** The choices of a range, each with all of its conditions. Null when a part is not understood. */
function choicesOf(range: string) {
  const choices = range.split('||').map((choice) => {
    const parts = choice
      .trim()
      // `>= 22` is one condition.
      .replace(/([<>=~^])\s+/g, '$1')
      .split(/[\s,]+/)
      .filter((part) => part !== '')
    if (parts.length === 0) return null
    return parts.map((part) => (part === '*' ? {} : boundsOf(part)))
  })
  return choices.some((choice) => choice === null || choice.includes(null))
    ? null
    : (choices as { from?: Version; to?: Version }[][])
}

export const isVersionRange = (range: string): boolean => choicesOf(range) !== null

/** Whether the version is in the range. A range that is not understood holds nothing. */
export function isInRange(version: string, range: string): boolean {
  const found = numbers(version)
  return (choicesOf(range) ?? []).some((choice) =>
    choice.every(({ from, to }) => (!from || compare(found, from) >= 0) && (!to || compare(found, to) < 0)),
  )
}
