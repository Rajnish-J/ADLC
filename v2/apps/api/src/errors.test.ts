import { ApiErrorSchema } from '@adlc/contracts'
import Fastify from 'fastify'
import { afterEach, expect, it, vi } from 'vitest'
import { forbidden, notFound, sendError } from './errors.js'

afterEach(() => void vi.restoreAllMocks())

const answerTo = async (error: Error) => {
  const app = Fastify()
  app.setErrorHandler(sendError)
  app.get('/', async () => {
    throw error
  })
  const response = await app.inject('/')
  return { status: response.statusCode, body: ApiErrorSchema.strict().parse(response.json()) }
}

it.each([
  [forbidden(), 403, 'forbidden', 'You do not have permission to do that.'],
  [forbidden('Only a lead can.'), 403, 'forbidden', 'Only a lead can.'],
  [notFound('There is no such project.'), 404, 'not_found', 'There is no such project.'],
])('answers %s', async (thrown, status, error, message) => {
  expect(await answerTo(thrown)).toEqual({ status, body: { error, message } })
})

it('hides what went wrong inside the API', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { status, body } = await answerTo(new Error('select * from users where email = ada@example.com'))
  expect([status, body.error]).toEqual([500, 'internal_error'])
  expect(JSON.stringify([body, log.mock.calls])).not.toContain('ada@example.com')
})

it('calls a request Fastify refuses invalid', async () => {
  const app = Fastify()
  app.setErrorHandler(sendError)
  app.post('/', async () => null)
  const response = await app.inject({
    method: 'POST',
    url: '/',
    headers: { 'content-type': 'application/json' },
    payload: '{',
  })
  expect(response.statusCode).toBe(400)
  expect(response.json()).toEqual({ error: 'invalid_request', message: 'The request is not valid.' })
})
