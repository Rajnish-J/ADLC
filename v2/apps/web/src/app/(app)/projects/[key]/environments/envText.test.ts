import { parseEnv } from 'node:util'
import { describe, expect, it } from 'vitest'
import { parseEnvText } from './envText.ts'

const valuesOf = (text: string) =>
  Object.fromEntries(parseEnvText(text).entries.map(({ name, value }) => [name, value]))

describe('parseEnvText', () => {
  it('reads the usual forms', () => {
    const text = [
      '\uFEFF# a comment',
      '',
      'PLAIN=one',
      '  export EXPORTED = two  # why',
      "SINGLE='a # b\\n'",
      'DOUBLE="say \\"hi\\"\\nand go" # why',
      'TICKS=`it\'s "it"`',
      'URL=postgres://ada:pw@localhost/shop?a=b#part',
    ].join('\r\n')
    expect(valuesOf(text)).toEqual({
      PLAIN: 'one',
      EXPORTED: 'two',
      SINGLE: 'a # b\\n',
      DOUBLE: 'say "hi"\nand go',
      TICKS: 'it\'s "it"',
      URL: 'postgres://ada:pw@localhost/shop?a=b#part',
    })
    expect(parseEnvText(text).problems).toEqual([])
  })

  it('reads a value over several lines, and counts the lines after it', () => {
    const text = 'KEY="-----BEGIN-----\nabc=\n-----END-----"\nbroken\nNEXT=1'
    expect(valuesOf(text)).toEqual({ KEY: '-----BEGIN-----\nabc=\n-----END-----', NEXT: '1' })
    expect(parseEnvText(text).problems).toEqual([{ line: 4, message: 'There is no NAME=value.' }])
  })

  it('says which names are there twice, and takes the last one', () => {
    const { entries, repeated } = parseEnvText('A=1\nB=2\nA=3')
    expect(entries).toEqual([
      { name: 'A', value: '3', line: 3 },
      { name: 'B', value: '2', line: 2 },
    ])
    expect(repeated).toEqual([{ name: 'A', line: 3 }])
  })

  it('leaves out what is not clear, without repeating what could be a secret', () => {
    const secret = 'blue-horse-battery'
    const text = [`1A=${secret}`, secret, `A="${secret}" ${secret}`, 'EMPTY=', 'NOTE= # why', `OPEN='${secret}`, 'Z=1']
    const { entries, problems } = parseEnvText(text.join('\n'))
    expect(entries).toEqual([{ name: 'Z', value: '1', line: 7 }])
    expect(problems.map(({ line }) => line)).toEqual([1, 2, 3, 4, 5, 6])
    expect(JSON.stringify(problems)).not.toContain(secret)
  })

  it('reads plain files as Node.js does', () => {
    const text = 'A=1\nB="two words"\nC=\'x\'\nexport D=four\n# E=5\nF="a\nb"\n'
    expect(valuesOf(text)).toEqual({ ...parseEnv(text) })
  })
})
