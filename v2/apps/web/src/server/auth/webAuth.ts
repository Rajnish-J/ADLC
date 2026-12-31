// The settings the web app needs to keep people signed in, and the session of a request.
import 'server-only'
import { loadSigningKey, loadWebConfig } from '@adlc/core/env'
import type { ApiAccess } from './apiClient.ts'
import { readSession } from './sessionCookie.ts'

export interface WebAuth extends ApiAccess {
  sessionSecret: string
}

/** Null when sessions are not configured, which only dev mode allows. */
export function readWebAuth(): WebAuth | null {
  const { apiUrl, webUrl, sessionSecret } = loadWebConfig(process.env)
  const signingKey = loadSigningKey(process.env)
  return sessionSecret && signingKey ? { apiUrl, webUrl, signingKey, sessionSecret } : null
}

export const requestSession = ({ webUrl, sessionSecret }: WebAuth, cookieHeader: string | null) =>
  readSession(webUrl, sessionSecret, cookieHeader)
