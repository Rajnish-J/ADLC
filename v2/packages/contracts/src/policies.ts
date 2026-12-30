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
 * Which files a rule is about: a file, or a folder with everything in it. One that ends with a slash is only a folder.
 * `*` stands for any part of a name, `**` for any folders. Without a slash before its end it is a name in any folder.
 * Upper and lower case are the same, as they are for the files of many computers. See `matchesPath`.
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
  /**
   * Names what was found, so that a false alarm can be excepted: a keyed hash of a secret, a package such as
   * `npm:left-pad`, or the kind of a risky change.
   */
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

// What the extension tells about a step.

/** What the extension looks for in the lines that a run added. Each has a rule of the same name. */
export const POLICY_SCANS = ['secrets', 'dependencies', 'risky_changes'] as const
export const PolicyScanSchema = z.enum(POLICY_SCANS)
export type PolicyScan = z.infer<typeof PolicyScanSchema>

/** With more changed files than this, rules about files cannot be checked. */
export const CHECKED_FILES_MAX = 5_000
/** So that a request with the most files still fits. */
export const SUBMIT_MAX_BYTES = 8 * 1024 * 1024

/**
 * What changed since the run began and what was found in it, from git and the extension. Nothing in it comes from the
 * coding agent. The platform decides what it means, and takes a missing part for one that could not be checked.
 */
export const RunChecksSchema = z.strictObject({
  files: z
    .array(
      z.strictObject({
        /** From the root of the repository. */
        path,
        /** The earlier path of a renamed file. */
        oldPath: path.nullable(),
        /** Stands for the content. The key stays on the computer, so nobody can try out what is in a file. */
        digest: z.string().min(1).max(128),
      }),
    )
    .max(CHECKED_FILES_MAX),
  /** All of them, also those that do not fit in `files`. */
  fileCount: z.int().nonnegative(),
  scans: z
    .array(
      z.strictObject({
        scan: PolicyScanSchema,
        /** Why some or all of it could not be looked at. Null when everything was. */
        problem: z.string().min(1).max(500).nullable(),
        findings: z
          .array(PolicyFindingSchema.omit({ digest: true, exceptionId: true }).strict())
          .max(POLICY_FINDINGS_MAX),
        count: z.int().nonnegative(),
      }),
    )
    .max(POLICY_SCANS.length)
    .refine((all) => once(all.map(({ scan }) => scan)), { message: 'Name each scan once.' }),
  /** What the coding agent tried or did although a rule forbids it. Never the command itself. */
  actions: z
    .array(
      z.strictObject({
        ruleId: z.uuid(),
        how: PolicyHowSchema,
        path: path.nullable(),
        count: z.int().positive(),
      }),
    )
    .max(100),
  /** Whether the coding agent tells which commands it runs. */
  commandsSeen: z.boolean(),
})
export type RunChecks = z.infer<typeof RunChecksSchema>

/** A rule that holds for a run, and whose it is. */
export const LayeredRuleSchema = z.object({
  layer: PolicyLayerSchema,
  rule: PolicyRuleSchema,
  /** The files that it does not hold for now. */
  exceptions: z.array(path).optional(),
})
export type LayeredRule = z.infer<typeof LayeredRuleSchema>

/** The guidelines that a step comes with. */
export const StepGuidelinesSchema = z.object({
  project: z.string().nullable(),
  /** Of the person who started the run. */
  person: z.string().nullable(),
})
export type StepGuidelines = z.infer<typeof StepGuidelinesSchema>

// The endpoints of a project.

/** A rule of a person that changes nothing, or not everything it says, because the project is at least as strict. */
export const OverruledSchema = z.object({
  ruleId: z.uuid(),
  /** The paths, commands or checks that have no effect. */
  values: z.array(z.string()),
  /** Whether nothing is left of the rule. */
  isWhole: z.boolean(),
  /** For the person. */
  reason: z.string(),
})
export type Overruled = z.infer<typeof OverruledSchema>

/** The answer of GET /projects/:key/policies, and of a change of the rules. */
export const PolicyOverviewSchema = z.object({
  /** They hold everywhere, and nobody can change them. */
  platform: z.array(SecretsRuleSchema),
  project: PolicySetSchema,
  /** Of the person who asks. They hold for their runs only. */
  mine: PolicySetSchema,
  overruled: z.array(OverruledSchema),
})
export type PolicyOverview = z.infer<typeof PolicyOverviewSchema>

/** The answer of GET /projects/:key/guidelines, and of a change of them. */
export const GuidelinesOverviewSchema = z.object({ project: GuidelinesSchema, mine: GuidelinesSchema })
export type GuidelinesOverview = z.infer<typeof GuidelinesOverviewSchema>

/** The longest that an exception can hold. */
export const EXCEPTION_DAYS_MAX = 365

/** One place where a rule does not hold for a time. There is none for a whole rule. */
export const EXCEPTED_KINDS = ['secrets', 'protected_paths', 'dependencies', 'risky_changes'] as const
export const PolicyExceptionSchema = z.object({
  id: z.uuid(),
  ruleId: z.uuid(),
  kind: z.enum(EXCEPTED_KINDS),
  path,
  /** What was found there. Anything else in the same file is not excepted. Null for the whole file. */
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

/** The answer of GET /projects/:key/policies/exceptions, the newest first. Those that ended are in it too. */
export const PolicyExceptionListSchema = z.object({ exceptions: z.array(PolicyExceptionSchema) })
export type PolicyExceptionList = z.infer<typeof PolicyExceptionListSchema>

/** The body of POST /projects/:key/policies/exceptions. */
export const AddExceptionInputSchema = z.strictObject({
  /** A rule of the project, or the one about secrets. */
  ruleId: z.uuid(),
  path,
  /** Of the finding. A secret needs one. Left out, the exception is for the whole file. */
  fingerprint: z.string().min(1).max(128).optional(),
  reason: z.string().trim().min(3).max(1_000),
  /** It ends by itself after so many days. */
  days: z.int().min(1).max(EXCEPTION_DAYS_MAX),
})
export type AddExceptionInput = z.infer<typeof AddExceptionInputSchema>

// Looking back at the runs of a project.

/** How many of the latest runs a preview looks at. */
export const PREVIEW_RUNS = 20
/** How many files a preview names for each rule. */
export const PREVIEW_FILES_MAX = 5

/** The body of POST /projects/:key/policies/preview and /projects/:key/policies/mine/preview. */
export const PreviewPoliciesInputSchema = z.strictObject({ rules })
export type PreviewPoliciesInput = z.infer<typeof PreviewPoliciesInputSchema>

/** What one rule would have said about a run. A rule that would have found nothing is left out. */
export const PreviewedRuleSchema = z.object({
  ruleId: z.uuid(),
  /** `cannot_tell`: what the rule looks at was not kept, so nobody knows. */
  outcome: z.enum(['found', 'cannot_tell']),
  /** Some of the files that it would have found. */
  paths: z.array(z.string()).max(PREVIEW_FILES_MAX),
  /** All of what it would have found. */
  count: z.int().nonnegative(),
  /** For the person. */
  reason: z.string(),
})
export type PreviewedRule = z.infer<typeof PreviewedRuleSchema>

export const PreviewedRunSchema = z.object({
  id: z.uuid(),
  workflowName: z.string(),
  status: z.string(),
  finishedAt: z.iso.datetime(),
  /** The strictest effect of what would have been found. Null when nothing would have been. */
  effect: PolicyEffectSchema.nullable(),
  rules: z.array(PreviewedRuleSchema),
})
export type PreviewedRun = z.infer<typeof PreviewedRunSchema>

/** What rules would have done to the latest runs that ended, the newest first. Nothing is saved. */
export const PolicyPreviewSchema = z.object({ runs: z.array(PreviewedRunSchema).max(PREVIEW_RUNS) })
export type PolicyPreview = z.infer<typeof PolicyPreviewSchema>

/** The most folders and files that GET /projects/:key/policies/places names. */
export const PLACES_MAX = 3_000
/** What a person can protect without writing a path. */
export const PolicyPlacesSchema = z.object({
  /** `repository`: the default branch of the linked one. `runs`: only what earlier runs changed. */
  source: z.enum(['repository', 'runs']),
  /** With a slash at the end. */
  folders: z.array(z.string()),
  files: z.array(z.string()),
  /** Whether there are more than fit. */
  isCut: z.boolean(),
})
export type PolicyPlaces = z.infer<typeof PolicyPlacesSchema>

export const PROBLEMS_PAGE = 50
/** The query of GET /projects/:key/policies/problems. */
export const ProblemsQuerySchema = z.strictObject({
  runId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
})
export type ProblemsQuery = z.infer<typeof ProblemsQuerySchema>

/** What a rule found in a run, or could not check, as it was when the run was looked at last. */
export const PolicyProblemSchema = z.object({
  result: PolicyResultSchema,
  run: z.object({ id: z.uuid(), workflowName: z.string(), status: z.string() }),
})
export type PolicyProblem = z.infer<typeof PolicyProblemSchema>
export const PolicyProblemListSchema = z.object({
  /** The newest first. */
  problems: z.array(PolicyProblemSchema),
  /** On all pages. */
  total: z.int().nonnegative(),
})
export type PolicyProblemList = z.infer<typeof PolicyProblemListSchema>
