import { describe, expect, it } from 'vitest'
import list from '../../../tests/redaction-cases.json' with { type: 'json' }
import { looksSecret, redactSecrets, redactText } from './redact.js'

const whole = (text: string | string[]) => [text].flat().join('')

describe('redactText', () => {
  it.each(list.cases)('takes out $name', ({ text, expected }) => {
    expect(redactText(whole(text))).toBe(expected)
  })

  it('gives nothing for what is not text', () => {
    for (const text of list.unreadable) expect(redactText(text)).toBeNull()
  })

  it('takes out the values it is given, and leaves short ones, which are ordinary words', () => {
    const values = ['correct-horse', 'correct-horse-battery', 'true', '3000']
    expect(redactText('correct-horse-battery on 3000: true, (correct-horse)', values)).toBe('*** on 3000: true, (***)')
  })

  it.each(['a', '-', 'eyJ-', 'a.', '--token', 'http://', 'bearer ', 'password=', '-----BEGIN ', '\u001b[', '\u001b]'])(
    'reads a long line of %j without getting slow',
    (part) => {
      const text = part.repeat(1_000_000 / part.length)
      const start = performance.now()
      redactText(text)
      expect(performance.now() - start).toBeLessThan(2_000)
    },
  )
})

it.each(['ghp_abc123', 'ghs_abc.def-ghi', 'ghu_abc', 'ghr_abc', 'gho_abc', 'github_pat_11ABC_def'])(
  'removes the token %s',
  (token) => {
    expect(redactSecrets(`failed with ${token} here`)).toBe('failed with *** here')
  },
)

it('knows the files that usually hold secrets by their name', () => {
  for (const path of list.secretFiles) expect(looksSecret(path), path).toBe(true)
  for (const path of list.otherFiles) expect(looksSecret(path), path).toBe(false)
})
