// The signed-in person, for pages. Anyone without a live session is sent to /login.
import 'server-only'
import { MeSchema, type Me } from '@adlc/contracts'
import { getFromApi } from './getFromApi.ts'

export const getMe = async (returnTo: string): Promise<Me> => MeSchema.parse(await getFromApi('/me', returnTo))
