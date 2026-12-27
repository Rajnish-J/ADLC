// The lines this extension adds to a file it shares, between two comments that say so.
const START = '# adlc:start'
const END = '# adlc:end'
const BLOCK = /(?:\r?\n)?# adlc:start\r?\n[\s\S]*?# adlc:end(?:\r?\n|$)/g

/** The text with these lines at its end, instead of the ones that were there before. */
export function withBlock(text: string, lines: string[]): string {
  const rest = withoutBlock(text)
  const eol = rest.includes('\r\n') ? '\r\n' : '\n'
  // The block brings its own line break along, so that taking it out leaves the text exactly as it was.
  return [`${rest}${rest ? eol : ''}${START}`, ...lines, END, ''].join(eol)
}

export const withoutBlock = (text: string) => text.replace(BLOCK, '')
