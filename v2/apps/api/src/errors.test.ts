import { ApiErrorSchema, CreateAccessTokenSchema } from '@adlc/contracts'
import Fastify from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from './app.js'
import { forbidden, notFound, parse, sendError } from './errors.js'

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

it('names the fields that are wrong when a contract refuses the input', async () => {
  let refusal: unknown
  try {
    parse(CreateAccessTokenSchema, { name: '' }, 'Give the token a name.')
  } catch (error) {
    refusal = error
  }
  const { status, body } = await answerTo(refusal as Error)
  expect([status, body.error, body.message]).toEqual([400, 'invalid_request', 'Give the token a name.'])
  expect(body.details).toEqual(expect.arrayContaining([{ path: 'name', message: expect.any(String) }]))
  expect(parse(CreateAccessTokenSchema, { name: 'CI', expiresInDays: 30 })).toEqual({ name: 'CI', expiresInDays: 30 })
})

describe('the whole API', () => {
  const lines: string[] = []
  const app = buildApp(undefined, { logger: { stream: { write: (line: string) => void lines.push(line) } } })
  app.post('/echo', async (request) => ({ body: request.body ?? null }))
  app.get('/fails', async () => {
    throw new Error('Failed query', { cause: Object.assign(new Error('email = ada@example.com'), { code: '23505' }) })
  })
  const post = (payload: string) =>
    app.inject({ method: 'POST', url: '/echo', headers: { 'content-type': 'application/json' }, payload })

  it('answers unknown routes and broken JSON with the shared body', async () => {
    const missing = await app.inject('/nope')
    expect([missing.statusCode, ApiErrorSchema.strict().parse(missing.json()).error]).toEqual([404, 'not_found'])
    for (const payload of ['{', '{"__proto__":{"admin":true}}']) {
      const broken = await post(payload)
      expect([broken.statusCode, ApiErrorSchema.strict().parse(broken.json()).error]).toEqual([400, 'invalid_request'])
    }
  })

  it('takes an empty JSON body as no body', async () => {
    expect((await post('')).json()).toEqual({ body: null })
    expect((await post(' \n')).json()).toEqual({ body: null })
    expect((await post('{"a":1}')).json()).toEqual({ body: { a: 1 } })
  })

  it('logs a failure as JSON, without credentials or what the database said', async () => {
    lines.length = 0
    const response = await app.inject({
      url: '/fails',
      headers: { authorization: 'Bearer secret', cookie: 'a=secret' },
    })
    expect(response.statusCode).toBe(500)
    const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>)
    expect(logged).toContainEqual(expect.objectContaining({ msg: 'Request failed', failure: 'Error 23505' }))
    expect(lines.join('') + response.body).not.toMatch(/secret|ada@example\.com/)
  })
})
