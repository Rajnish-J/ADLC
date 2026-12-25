import { expect, it } from 'vitest'
import { redactSecrets } from './redact.js'

it.each(['ghp_abc123', 'ghs_abc.def-ghi', 'ghu_abc', 'ghr_abc', 'gho_abc', 'github_pat_11ABC_def'])(
  'removes the token %s',
  (token) => {
    expect(redactSecrets(`failed with ${token} here`)).toBe('failed with *** here')
  },
)

it('removes authorization headers and credentials in addresses, and leaves the rest of a log line', () => {
  expect(redactSecrets('Authorization: Basic eC1hY2Nlc3M=')).toBe('Authorization: Basic ***')
  expect(redactSecrets('{"url":"https://x-access-token:abc@github.com/o/r.git","n":1}')).toBe(
    '{"url":"https://github.com/o/r.git","n":1}',
  )
})
