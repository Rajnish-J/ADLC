// Finds secrets in text that a run added to a file (ADR 0013). A finding stops the run in every project, so this is
// stricter than redact.ts: it is about what surely is a secret, and leaves out what only could be one. Taking too much
// out of a log costs nothing. Stopping the work for a password in an example does.
import { SECRET_NAMES_PATTERN } from './redact.js'

export interface FoundSecret {
  /** For example `github-token`. */
  kind: string
  /** Where it begins in the text. */
  at: number
  /** Never leaves this computer. */
  value: string
}

/** Words that stand in for a value in examples and tests. */
const STAND_INS =
  /x{4,}|\*{3,}|\.{3,}|example|placeholder|change[-_]?me|dummy|sample|fake|redacted|your[-_ ]|<[^>]*>|\$\{|\{\{|1234567|abcdef/i

/** How many bits one character says. A word has about 3, and a random value more. */
export function entropyOf(text: string): number {
  const counts = new Map<string, number>()
  for (const letter of text) counts.set(letter, (counts.get(letter) ?? 0) + 1)
  let bits = 0
  for (const count of counts.values()) bits -= (count / text.length) * Math.log2(count / text.length)
  return bits
}

const KINDS_OF_LETTERS = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/]
/** Whether nobody would write this as a name or a word. */
function isRandom(value: string, minLength: number, minEntropy: number): boolean {
  return (
    value.length >= minLength &&
    !/\s/.test(value) &&
    KINDS_OF_LETTERS.filter((letters) => letters.test(value)).length >= 2 &&
    /\d/.test(value) &&
    entropyOf(value) >= minEntropy &&
    !STAND_INS.test(value)
  )
}

/** Values with a beginning that only one service uses. The part after it is in the first group. */
const TOKENS: [string, RegExp][] = [
  ['github-token', /(?<![A-Za-z0-9_])(?:gh[opusr]_|github_pat_)([\w.-]{20,})/g],
  ['adlc-token', /(?<![A-Za-z0-9_])sdlc_pat_([\w-]{20,})/g],
  ['gitlab-token', /(?<![A-Za-z0-9_])glpat-([\w-]{20,})/g],
  ['npm-token', /(?<![A-Za-z0-9_])npm_([A-Za-z0-9]{30,})/g],
  ['slack-token', /(?<![A-Za-z0-9_])xox[abeoprs]-([\w-]{20,})/g],
  ['stripe-key', /(?<![A-Za-z0-9_])[rs]k_live_([\w-]{16,})/g],
  ['ai-provider-key', /(?<![\w-])sk-((?:ant-|proj-|or-)?[\w-]{20,})/g],
  ['google-api-key', /(?<![A-Za-z0-9_])AIza([\w-]{35})(?![\w-])/g],
  ['json-web-token', /(?<![\w-])eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.([\w-]{20,})/g],
]
const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)([A-Z2-7]{16})(?![A-Za-z0-9])/g
/** With a body, so that a program that only knows how such a key begins is not one. */
const PRIVATE_KEY =
  /-----BEGIN ([A-Z0-9 ]{0,40})PRIVATE KEY-----(?:(?!-----)[\s\S]){0,200}?[A-Za-z0-9+/]{40}(?:(?!-----)[\s\S])*(?:-----END \1PRIVATE KEY-----)?/g
const ADDRESS =
  /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/([^:@/\s"'`\\]{0,200}):([^@/\s"'`\\]{6,200})@([^/\s"'`\\:?]{1,253})/gi
/** "password": "..." and password = '...'. Without quotes it is most often the name of a variable. */
const ASSIGNED = new RegExp(
  String.raw`(?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]*?${SECRET_NAMES_PATTERN}(?:\\?["'])?[ \t]*(?::|=>?|:=)[ \t]*(\\?["'\u0060])([^"'\u0060\s\\]{16,500})\1`,
  'gi',
)

const NEAR = /^(?:localhost|127\.|0\.0\.0\.0|\[|host\.docker\.internal)/i
/** A computer of the person, a service of a compose file, or an example. */
const isNear = (host: string) =>
  NEAR.test(host) || !host.includes('.') || /(?:^|\.)(?:example|test|local|invalid)(?:\.\w+)?$/i.test(host)

/** A value that names something else, such as a place, a file or a variable. */
const isReference = (value: string) => /^(?:[a-z][a-z0-9+.-]*:\/\/|\.{0,2}\/|[@$%{<])|[()[\]{}<>]/i.test(value)

/**
 * The secrets in a text, in their order.
 * @param values What the caller knows to be secret, for example from a .env file. Those that could be any word are not
 * looked for.
 */
export function findSecrets(text: string, values: Iterable<string> = []): FoundSecret[] {
  const found: FoundSecret[] = []
  const add = (kind: string, at: number, value: string) => {
    // One value can have two shapes. The first one says most about it.
    const isKnown = found.some((one) => at < one.at + one.value.length && one.at < at + value.length)
    if (!isKnown) found.push({ kind, at, value })
  }
  for (const match of text.matchAll(PRIVATE_KEY)) add('private-key', match.index, match[0])
  for (const [kind, pattern] of TOKENS) {
    for (const match of text.matchAll(pattern)) {
      if (entropyOf(match[1]!) >= 3 && !STAND_INS.test(match[1]!)) add(kind, match.index, match[0])
    }
  }
  for (const match of text.matchAll(AWS_KEY)) {
    if (entropyOf(match[1]!) >= 3 && !STAND_INS.test(match[1]!)) add('aws-access-key', match.index, match[0])
  }
  for (const match of text.matchAll(ADDRESS)) {
    const [, name = '', password = '', host = ''] = match
    if (!isNear(host) && !STAND_INS.test(password) && !isReference(password) && password !== name) {
      add('password-in-address', match.index, match[0])
    }
  }
  for (const match of text.matchAll(ASSIGNED)) {
    const value = match[2]!
    if (isRandom(value, 16, 3.5) && !isReference(value)) add('assigned-secret', match.index, value)
  }
  for (const value of new Set(values)) {
    if (!isRandom(value, 12, 3)) continue
    for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + value.length)) add('env-value', at, value)
  }
  return found.sort((a, b) => a.at - b.at)
}
