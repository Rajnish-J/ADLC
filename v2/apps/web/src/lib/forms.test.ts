import { expect, it } from 'vitest'
import { changedOnly, errorsOf, listOf, queryOf } from './forms.ts'

it('splits text at commas', () => {
  expect(listOf(' a, b ,,')).toEqual(['a', 'b'])
  expect(listOf('')).toEqual([])
})

it('keeps only what changed, lists included', () => {
  const before = { a: 1, list: ['x'], other: null, id: 'i' }
  expect(changedOnly({ a: 1, list: ['x'], other: null }, before)).toEqual({})
  expect(changedOnly({ a: 2, list: ['x', 'y'], other: null }, before)).toEqual({ a: 2, list: ['x', 'y'] })
})

it('gives one message per field', () => {
  const issues = [{ path: ['tags', 0] }, { path: ['tags', 1] }, { path: ['unknown'] }, { path: [] }]
  expect(errorsOf(issues, { tags: 'Too long.', title: 'Missing.' })).toEqual({ tags: 'Too long.' })
})

it('leaves null out of the query', () => {
  expect(queryOf({ q: 'a b', kind: null })).toBe('?q=a+b')
  expect(queryOf({ kind: null })).toBe('')
})
