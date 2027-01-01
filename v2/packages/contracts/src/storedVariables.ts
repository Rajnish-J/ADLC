// The values of variables that a project stores for its developers (ADR 0018). A value comes in with a change, and only
// VS Code gets it back. What the web app reads has a place for the value of a plain one, and none for a secret.
import { z } from 'zod'

export const STORED_VARIABLES_MAX = 200
export const VARIABLE_VALUE_MAX = 32_768

/** The same names as in `.adlc/environment.yaml`. */
export const VariableNameSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/, 'Use letters, digits and "_", and no digit at the start, such as API_URL.')

/** Kept as it is, so a space at its end stays. */
export const VariableValueSchema = z
  .string()
  .min(1, 'Give a value.')
  .max(VARIABLE_VALUE_MAX, 'The value is too long.')
  .refine((value) => !value.includes('\0'), 'The value has a character that no file can hold.')

export const StoredVariableSchema = z.object({
  name: VariableNameSchema,
  isSecret: z.boolean(),
  /** Of a plain one, for those who may use values. Null for a secret, and when it cannot be read any more. */
  value: z.string().nullable(),
  /** When the value was last set. */
  valueChangedAt: z.iso.datetime(),
})
export type StoredVariable = z.infer<typeof StoredVariableSchema>

export const StoredVariablesSchema = z.object({
  variables: z.array(StoredVariableSchema),
  /** False when the server has no key to encrypt with. */
  canStore: z.boolean(),
  /**
   * People who got values that were not changed since, and who may not get values any more. Empty for those who may not
   * change values.
   */
  lostAccess: z.array(z.object({ person: z.string(), names: z.array(VariableNameSchema) })),
})
export type StoredVariables = z.infer<typeof StoredVariablesSchema>

export const AddVariableInputSchema = z.strictObject({
  name: VariableNameSchema,
  value: VariableValueSchema,
  isSecret: z.boolean(),
})
export type AddVariableInput = z.infer<typeof AddVariableInputSchema>

/** A secret becomes plain only together with a new value: otherwise this would show it. */
export const ChangeVariableInputSchema = z
  .strictObject({ value: VariableValueSchema.optional(), isSecret: z.boolean().optional() })
  .refine((input) => input.value !== undefined || input.isSecret !== undefined, 'Say what to change.')
export type ChangeVariableInput = z.infer<typeof ChangeVariableInputSchema>

/** Several at once. `replaces` is what the person saw before the yes, and it is refused when that is not true any more. */
export const ImportVariablesInputSchema = z.strictObject({
  variables: z
    .array(AddVariableInputSchema.extend({ replaces: z.boolean() }))
    .min(1, 'Nothing is there to import.')
    .max(STORED_VARIABLES_MAX, `Import up to ${STORED_VARIABLES_MAX} variables.`)
    .refine((all) => new Set(all.map(({ name }) => name)).size === all.length, 'Name each variable once.'),
})
export type ImportVariablesInput = z.infer<typeof ImportVariablesInputSchema>

export const GetValuesInputSchema = z.strictObject({
  names: z.array(VariableNameSchema).min(1).max(STORED_VARIABLES_MAX),
})
export type GetValuesInput = z.infer<typeof GetValuesInputSchema>

/** Only for VS Code. One that was deleted in the meantime is not there. */
export const VariableValuesSchema = z.object({
  values: z.array(z.object({ name: VariableNameSchema, value: z.string() })),
})
export type VariableValues = z.infer<typeof VariableValuesSchema>
