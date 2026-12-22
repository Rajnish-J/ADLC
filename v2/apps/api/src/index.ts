// Entry module of the API gateway. The HTTP server is added by the gateway skeleton task (#19).
import { API_TITLE } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'

export const serviceInfo = { platform: PLATFORM_NAME, title: API_TITLE } as const
