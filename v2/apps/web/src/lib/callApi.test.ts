import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { callApi, requestApi } from './callApi.ts'

afterEach(() => vi.unstubAllGlobals())
const answer = (response: Response | Error) => {
  const fetch = vi.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it('sends the body as JSON and reads the answer', async () => {
  const fetch = answer(Response.json({ id: 1 }))
  const result = await callApi('POST', '/things', { body: { a: 1 }, schema: z.object({ id: z.number() }) })
  expect(result).toEqual({ data: { id: 1 } })
  expect(fetch).toHaveBeenCalledWith('/api/v1/things', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"a":1}',
  })
})

it('puts', async () => {
  const fetch = answer(new Response('{}'))
  await callApi('PUT', '/things/1/enabled', { body: { enabled: false } })
  expect(fetch).toHaveBeenCalledWith('/api/v1/things/1/enabled', expect.objectContaining({ method: 'PUT' }))
})

it('needs no body and no answer', async () => {
  const fetch = answer(new Response(null, { status: 204 }))
  expect(await callApi('DELETE', '/things/1')).toEqual({ data: undefined })
  expect(fetch).toHaveBeenCalledWith('/api/v1/things/1', { method: 'DELETE' })
})

it('gives the message of the API when it refuses', async () => {
  answer(Response.json({ error: 'version_conflict', message: 'This changed.' }, { status: 409 }))
  expect(await callApi('PATCH', '/things/1')).toEqual({ problem: 'This changed.', refused: true })
})

it('has a message of its own when the API cannot be reached or says nothing useful', async () => {
  for (const response of [new Error('offline'), new Response('<html>', { status: 502 })]) {
    answer(response)
    expect(await callApi('GET', '/things')).toEqual({ problem: expect.stringMatching(/try again/), refused: false })
  }
})

it('also gives the name and the details of a refusal to who asks', async () => {
  answer(Response.json({ error: 'commit_conflict', message: 'Changed.', details: [{ path: 'a' }] }, { status: 409 }))
  const refusal = { problem: 'Changed.', refused: true, code: 'commit_conflict', details: [{ path: 'a' }] }
  expect(await requestApi('POST', '/things')).toEqual(refusal)
  answer(new Error('offline'))
  expect(await requestApi('GET', '/things')).toMatchObject({ refused: false, code: null, details: null })
})
