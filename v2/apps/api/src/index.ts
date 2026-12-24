// Entry module of the API gateway. The HTTP server is in app.ts and server.ts.
import { API_TITLE } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'

export const serviceInfo = { platform: PLATFORM_NAME, title: API_TITLE } as const
