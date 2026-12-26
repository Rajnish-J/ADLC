import { ApiErrorSchema, PlatformSchema } from '@adlc/contracts'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'

let api: Awaited<ReturnType<typeof openTestApi>>
beforeAll(async () => {
  api = await openTestApi()
})
afterAll(() => api?.close())

it('tells a client with an access token where the web app is', async () => {
  const person = await api.person(null)
  const response = await person.call('GET', '/platform')
  expect(response.statusCode).toBe(200)
  expect(PlatformSchema.parse(response.json())).toEqual({ webUrl: 'http://localhost:3000' })
})

it('answers 401 to anyone else', async () => {
  for (const headers of [{}, { authorization: 'Bearer sdlc_pat_wrong' }]) {
    const response = await api.app.inject({ method: 'GET', url: '/api/v1/platform', headers })
    expect(response.statusCode).toBe(401)
    expect(ApiErrorSchema.parse(response.json()).error).toBe('unauthorized')
  }
})
