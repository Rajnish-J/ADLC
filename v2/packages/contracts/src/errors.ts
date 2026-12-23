import { z } from 'zod'

/** The body of every refused or failed request, whatever its status. */
export const ApiErrorSchema = z.object({
  /** A stable code for programs, for example forbidden. */
  error: z.string().min(1),
  /** For the person. */
  message: z.string().min(1),
})
export type ApiError = z.infer<typeof ApiErrorSchema>
