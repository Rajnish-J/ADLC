// Takes secrets out of text before it is logged, sent or stored (ADR 0009, ADR 0011). The extension and the API use the
// same rules. Matching is by shape, so a secret that looks like any other word is not found: `values` is for the ones
// the caller knows.

const MASK = '***'

/** Colours and cursor moves of a terminal. They can stand in the middle of a secret and hide it. */
// eslint-disable-next-line no-control-regex
const TERMINAL_CODES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\^_])/g

/** Names whose value is a secret. The name ends with one of these, so `tokensIn` is not one of them. */
export const SECRET_NAMES_PATTERN = String.raw`(?:secret|token|password|passwd|passphrase|pwd|credentials?|(?:api|access|private|signing|encryption|account|client|secret)[-_]?key|connection[-_]?string)`
const NAME = String.raw`(?<![A-Za-z0-9_.-])(?<!unexpected\s)(?:[A-Za-z0-9_.-]*?${SECRET_NAMES_PATTERN})`

// The API reads up to megabytes of text from others with these, so each one starts only at the beginning of a word: a
// long line then takes no longer than its length.
const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----[\s\S]*?(?:-----END \1PRIVATE KEY-----|$)/g, MASK],
  // GitHub. Its token format changes, so only the prefix is relied on.
  [/(?:gh[opusr]_|github_pat_)[\w.-]+/g, MASK],
  // This platform, GitLab, npm, Slack, Stripe, AI providers, AWS and Google.
  [/\b(?:sdlc_pat_|glpat-|xox[a-z]-|[rs]k_(?:live|test)_)[\w-]{8,}/g, MASK],
  [/\bnpm_[A-Za-z0-9]{30,}/g, MASK],
  [/(?<![\w-])sk-[\w-]{16,}/g, MASK],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, MASK],
  [/\bAIza[\w-]{30,}/g, MASK],
  // A JSON Web Token.
  [/(?<![\w-])eyJ[\w-]+\.[\w-]+\.[\w-]*/g, MASK],
  [
    /(authorization["']?[ \t]*[:=][ \t]*["']?(?:(?:basic|bearer|token)[ \t]+)?)(?!(?:basic|bearer|token)[ \t])[^\s"'\\]+/gi,
    `$1${MASK}`,
  ],
  [/(\bbearer[ \t]+)[\w.~+/-]{16,}=*/gi, `$1${MASK}`],
  [/(\b(?:set-)?cookie["']?[ \t]*:[ \t]*["']?)[^\r\n"'\\]+/gi, `$1${MASK}`],
  // Credentials inside an address.
  [/((?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/)[^@/\s"'\\]+@/gi, '$1'],
  // "password": "..." and password='...'
  [new RegExp(String.raw`(${NAME}(?:\\?["'])?[ \t]*[:=][ \t]*)(\\?["'])(?:(?!\2)[^\r\n])+\2`, 'gi'), `$1$2${MASK}$2`],
  // PASSWORD=... and password: ...
  [new RegExp(String.raw`(${NAME}[ \t]*[:=][ \t]*)(?!\\?["'])[^\s"'\\,;&]+`, 'gi'), `$1${MASK}`],
  // --password ...
  [
    new RegExp(String.raw`((?<![\w-])--(?:[a-z0-9]+-)*${SECRET_NAMES_PATTERN}[ \t]+)(?!-)[^\s"'\\]+`, 'gi'),
    `$1${MASK}`,
  ],
]

/** The text without anything that has the shape of a secret. */
export function redactSecrets(text: string): string {
  return PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text)
}

/** A shorter value is a word like "true" or a port. Taking it out would spoil the text and protect nothing. */
export const SECRET_VALUE_MIN_LENGTH = 8

/**
 * Text that may be sent or stored, without the codes of a terminal, `values`, and anything that has the shape of a
 * secret. Null when it is not text, for example the bytes of a program: nothing can be found in it then.
 */
export function redactText(text: string, values: Iterable<string> = []): string | null {
  const plain = text.replace(TERMINAL_CODES, '')
  if (!isPlainText(plain)) return null
  const known = [...new Set(values)]
    .filter((value) => value.length >= SECRET_VALUE_MIN_LENGTH)
    // The longest first, so that a value that holds another one goes as a whole.
    .sort((a, b) => b.length - a.length)
  return redactSecrets(known.reduce((out, value) => out.replaceAll(value, MASK), plain))
}

/** Whether the text holds no null character and no half of a surrogate pair. The database refuses both. */
export function isPlainText(text: string): boolean {
  return !/\0|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text)
}

const SECRET_NAMES = [
  /^\.env$/i,
  /^\.env\.(?!(example|sample|template|defaults?|dist)$).+$/i,
  /\.(pem|key|pfx|p12|jks|keystore|publishsettings|ppk)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^secrets?\.(json|ya?ml|toml|ini|env|txt)$/i,
  /^\.(netrc|pgpass|npmrc|pypirc)$/i,
  /^credentials(\.json)?$/i,
]

/** Whether a file usually holds secrets, by its name. Its content is never kept. */
export function looksSecret(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  return SECRET_NAMES.some((pattern) => pattern.test(name))
}
