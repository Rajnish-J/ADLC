// The rules that the runs of a project have to keep, what was found, and the guidelines for agents. What each rule
// promises is in docs/adr/0013-quality-measures-and-policies.md.
import { z } from 'zod'

/** What happens when a rule finds something, from the mildest to the strictest. */
export const POLICY_EFFECTS = ['note', 'approval', 'block'] as const
export const PolicyEffectSchema = z.enum(POLICY_EFFECTS)
export type PolicyEffect = z.infer<typeof PolicyEffectSchema>

export const isStricter = (a: PolicyEffect, b: PolicyEffect): boolean =>
  POLICY_EFFECTS.indexOf(a) > POLICY_EFFECTS.indexOf(b)

/** Whose rule it is. `platform`: it holds everywhere, and nobody can change it. */
export const POLICY_LAYERS = ['platform', 'project', 'person'] as const
export const PolicyLayerSchema = z.enum(POLICY_LAYERS)
export type PolicyLayer = z.infer<typeof PolicyLayerSchema>

export const PATTERN_MAX_LENGTH = 300
/**
 * Which files a rule is about. One that ends with a slash is a folder with everything in it. `*` stands for any part of
 * a name, `**` for any folders. Without a slash it is the name of a file in any folder. Upper and lower case are the
 * same, as they are for the files of many computers.
 */
export const PathPatternSchema = z
  .string()
  .trim()
  .min(1)
  .max(PATTERN_MAX_LENGTH)
  .refine((pattern) => !/^\/|\\|^\.{1,2}(\/|$)|\/\.\.?(\/|$)|\/\/|\0|[\r\n]/.test(pattern), {
    message: 'Write the path from the root of the repository, with forward slashes.',
  })

/** What has to be true when a run ends. */
export const REQUIRED_CHECKS = ['tests_green', 'gate_passed', 'person_approved'] as const
export const RequiredCheckSchema = z.enum(REQUIRED_CHECKS)
export type RequiredCheck = z.infer<typeof RequiredCheckSchema>

export const RULE_VALUES_MAX = 50
export const POLICY_RULES_MAX = 30
export const POLICY_FILES_MAX = 10_000

const rule = { id: z.uuid(), effect: PolicyEffectSchema }
const once = <Item>(items: Item[]) => new Set(items).size === items.length

/** A rule that a person can set. */
export const PolicyRuleSchema = z.discriminatedUnion('kind', [
  /** Files that may not change. */
  z.strictObject({
    ...rule,
    kind: z.literal('protected_paths'),
    paths: z.array(PathPatternSchema).min(1).max(RULE_VALUES_MAX).refine(once, { message: 'Name each path once.' }),
  }),
  /** Commands that may not run, such as `git push --force`. */
  z.strictObject({
    ...rule,
    kind: z.literal('commands'),
    commands: z
      .array(z.string().trim().min(1).max(PATTERN_MAX_LENGTH))
      .min(1)
      .max(RULE_VALUES_MAX)
      .refine(once, { message: 'Name each command once.' }),
  }),
  /** How many files a run may change. */
  z.strictObject({ ...rule, kind: z.literal('size'), maxFiles: z.int().min(1).max(POLICY_FILES_MAX) }),
  /** New packages, and packages with a known hole. */
  z.strictObject({ ...rule, kind: z.literal('dependencies') }),
  /** Checks that were switched off, tests that are skipped, and similar. */
  z.strictObject({ ...rule, kind: z.literal('risky_changes') }),
  /** What has to be true when a run ends. */
  z.strictObject({
    ...rule,
    kind: z.literal('required_checks'),
    checks: z.array(RequiredCheckSchema).min(1).refine(once, { message: 'Name each check once.' }),
  }),
])
export type PolicyRule = z.infer<typeof PolicyRuleSchema>
export type PolicyRuleKind = PolicyRule['kind']

/** The id of the rule about secrets, which is in the code and in no table. */
export const SECRETS_RULE_ID = '5ec2e750-0000-4000-8000-000000000001'
const SecretsRuleSchema = z.strictObject({
  id: z.literal(SECRETS_RULE_ID),
  kind: z.literal('secrets'),
  effect: z.literal('block'),
})
export const SECRETS_RULE: z.infer<typeof SecretsRuleSchema> = { id: SECRETS_RULE_ID, kind: 'secrets', effect: 'block' }

/** Any rule, also the one that holds everywhere. */
export const AnyRuleSchema = z.union([SecretsRuleSchema, PolicyRuleSchema])
export type AnyRule = z.infer<typeof AnyRuleSchema>
export type AnyRuleKind = AnyRule['kind']

/** The rules of a project that never set any, new or old. */
export const DEFAULT_PROJECT_RULES: readonly PolicyRule[] = [
  { id: '5ec2e750-0000-4000-8000-000000000002', kind: 'dependencies', effect: 'note' },
  { id: '5ec2e750-0000-4000-8000-000000000003', kind: 'risky_changes', effect: 'note' },
]

const rules = z
  .array(PolicyRuleSchema)
  .max(POLICY_RULES_MAX)
  .refine((all) => once(all.map(({ id }) => id)), { message: 'Each rule needs an id of its own.' })

/** The rules of a project, or of a person in a project. They change together, so they have one version. */
export const PolicySetSchema = z.object({
  rules,
  /** 0 until somebody sets them. */
  version: z.int().nonnegative(),
  updatedAt: z.iso.datetime().nullable(),
})
export type PolicySet = z.infer<typeof PolicySetSchema>

/** The body of PUT /projects/:key/policies and /projects/:key/policies/mine. */
export const SavePoliciesInputSchema = z.strictObject({
  rules,
  /** The version that was changed, so that nobody overwrites what they have not seen. */
  version: z.int().nonnegative(),
})
export type SavePoliciesInput = z.infer<typeof SavePoliciesInputSchema>

export const GUIDELINES_MAX_LENGTH = 8_000
/** Text that agents get with every step. No program can check it. */
export const GuidelinesSchema = z.object({
  text: z.string().max(GUIDELINES_MAX_LENGTH),
  version: z.int().nonnegative(),
  updatedAt: z.iso.datetime().nullable(),
})
export type Guidelines = z.infer<typeof GuidelinesSchema>

/** The body of PUT /projects/:key/guidelines and /projects/:key/guidelines/mine. An empty text removes them. */
export const SaveGuidelinesInputSchema = z.strictObject({
  text: z.string().trim().max(GUIDELINES_MAX_LENGTH),
  version: z.int().nonnegative(),
})
export type SaveGuidelinesInput = z.infer<typeof SaveGuidelinesInputSchema>

// What was found.

/** `not_checked` is never the same as `ok`. */
export const POLICY_OUTCOMES = ['ok', 'found', 'not_checked'] as const
export const PolicyOutcomeSchema = z.enum(POLICY_OUTCOMES)
export type PolicyOutcome = z.infer<typeof PolicyOutcomeSchema>

/** `prevented`: it was refused before it happened. `detected`: it had happened when it was found. */
export const POLICY_HOWS = ['prevented', 'detected'] as const
export const PolicyHowSchema = z.enum(POLICY_HOWS)
export type PolicyHow = z.infer<typeof PolicyHowSchema>

const path = z.string().min(1).max(1_000)

/** One thing that a rule found. The value of a secret is never in it. */
export const PolicyFindingSchema = z.object({
  /** Null when it is about the whole run. */
  path: path.nullable(),
  line: z.int().positive().nullable(),
  /** What it is, for example `github-token` or `skipped-test`. Null when the rule says it all. */
  kind: z.string().min(1).max(100).nullable(),
  /** More about it for people, for example the name of a package. */
  text: z.string().max(500).nullable(),
  /** Stands for the value of a secret, so that a false alarm can be named. */
  fingerprint: z.string().max(128).nullable(),
  /** Stands for the content of the file. Once it changes again, an approval does not hold any more. */
  digest: z.string().max(128).nullable(),
  /** The exception that holds for it. */
  exceptionId: z.uuid().nullable(),
})
export type PolicyFinding = z.infer<typeof PolicyFindingSchema>

export const POLICY_FINDINGS_MAX = 200

/** What one rule said about one step of a run. */
export const PolicyResultSchema = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  /** Null for a check of the whole run at its end. */
  stepId: z.string().nullable(),
  layer: PolicyLayerSchema,
  /** The rule as it was then, with the version of its layer. */
  rule: AnyRuleSchema,
  version: z.int().nonnegative(),
  outcome: PolicyOutcomeSchema,
  how: PolicyHowSchema,
  /** Not more than POLICY_FINDINGS_MAX. `count` has all. */
  findings: z.array(PolicyFindingSchema),
  count: z.int().nonnegative(),
  /** Why it could not be checked. */
  reason: z.string().nullable(),
  /** What a person decided. Null when nobody was asked, or nobody answered yet. */
  decision: z.enum(['approved', 'rejected']).nullable(),
  decidedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
})
export type PolicyResult = z.infer<typeof PolicyResultSchema>

/** The longest that an exception can hold. */
export const EXCEPTION_DAYS_MAX = 365

/** One place where a rule does not hold for a time. There is none for a whole rule. */
export const PolicyExceptionSchema = z.object({
  id: z.uuid(),
  ruleId: z.uuid(),
  kind: z.enum(['secrets', 'protected_paths', 'dependencies', 'risky_changes']),
  path,
  /** For a secret, the one that was found. Another one in the same file is not excepted. */
  fingerprint: z.string().nullable(),
  reason: z.string(),
  /** Null once the person is deleted. */
  createdBy: z.object({ id: z.uuid(), displayName: z.string() }).nullable(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  /** When a person ended it early. */
  endedAt: z.iso.datetime().nullable(),
})
export type PolicyException = z.infer<typeof PolicyExceptionSchema>
