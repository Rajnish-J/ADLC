// The texts a harness gets: how to start, what a step asks for, and what to do when there is none.
import { describeRule, EFFECT_TEXTS, SECRETS_RULE, type HarnessAssignment, type RunStatus } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import { toolGroupsOf, TOOLS } from '../mcp/tools.js'
import { labelOf } from './harnesses.js'
import { runFolder, type Material } from './material.js'

/** What a harness is told when it asks for its next step. */
export type Turn =
  | {
      kind: 'step'
      assignment: HarnessAssignment
      material: Material
      /** The file with the code that matters for the step. Left out when there is none. */
      contextFile?: string | null
    }
  | { kind: 'handoff'; to: string }
  /** `isLong`: it asked many times already, and should stop. */
  | { kind: 'wait'; runStatus: RunStatus; isLong: boolean }
  | { kind: 'done'; runStatus: RunStatus }

export const stepFile = (runId: string, harness: string) => `${runFolder(runId)}/next-${harness}.md`
/** What the team knows about the task of a step, for a harness that cannot search. */
export const memoryFile = (runId: string, id: string) => `${runFolder(runId)}/${id}/memory.md`
/** The code, tests and decisions that matter for a step. */
export const contextFileOf = (runId: string, id: string) => `${runFolder(runId)}/${id}/context.md`
/** Why the tests failed, for a harness that cannot ask. */
export const diagnosisFile = (runId: string, id: string) => `${runFolder(runId)}/${id}/diagnosis.md`
/** What the computer lacks for the project, for a harness that cannot ask. */
export const environmentFile = (runId: string, id: string) => `${runFolder(runId)}/${id}/environment.md`
/** What was tried before, for a harness that cannot ask. */
export const historyFile = (runId: string, id: string) => `${runFolder(runId)}/${id}/history.md`
export const resultFile = (runId: string, { id, phase }: Pick<HarnessAssignment, 'id' | 'phase'>) =>
  `${runFolder(runId)}/${id}/${phase === 'plan' ? 'plan' : 'done'}.md`

/** The first message to a harness. Short, because the person sees it, and the steps say the rest. */
export function openingPrompt(name: string, runId: string, by: 'tools' | { file: string }): string {
  const start = `Work on the ${PLATFORM_NAME} run "${name}" (${runId}).`
  return by === 'tools'
    ? `${start} Call the ${TOOLS.nextStep} tool to get your step, do what it says, and call it again after every step ` +
        'you hand in, until it tells you to stop.'
    : `${start} Read ${by.file}, do what it says, and read it again after every step you hand in, until it tells you ` +
        'to stop.'
}

const ENDINGS: Partial<Record<RunStatus, string>> = {
  completed: 'The run is complete.',
  failed: 'The run failed.',
  cancelled: 'The run was cancelled.',
  expired: 'The run expired.',
}

type StepTurn = Extract<Turn, { kind: 'step' }>

/**
 * The step of a turn, without how to go on.
 * @param hasInstructions The agent got its role and its skills already, so it is not told where to read them.
 */
export function stepText({ assignment, material, contextFile }: StepTurn, hasInstructions = false): string {
  const { phase, task, approvedPlan, findings, agentSlug, id, guidelines, rules = [], tools } = assignment
  const isPlan = phase === 'plan'
  const { agentFile, skills } = material
  const found = skills.filter(({ file }) => file !== null)
  const missing = skills.filter(({ file }) => file === null).map(({ slug }) => slug)
  const section = (title: string, body: string) => `## ${title}\n\n${body}`
  return [
    `# ${isPlan ? 'Plan this step' : 'Do this step'}`,
    isPlan
      ? 'Only make a plan. Read what you need, but change nothing yet: a person may have to approve the plan first.'
      : approvedPlan === null
        ? 'Do the task below.'
        : 'Do the task below by following the approved plan.',
    `Assignment id: ${id}`,
    ...(hasInstructions
      ? []
      : [
          section(
            'Your role',
            agentFile === null
              ? `Work as the agent "${agentSlug}". Its instructions are not available, so use your own judgement.`
              : `Read ${agentFile} first and work as it says.`,
          ),
        ]),
    ...(skills.length === 0 || hasInstructions
      ? []
      : [
          section(
            'Skills',
            [
              ...found.map(({ slug, file }) => `- ${slug}: ${file}`),
              ...(found.length > 0 ? ['', 'Read the ones that fit the task and follow them.'] : []),
              ...(missing.length > 0 ? [`Not available: ${missing.join(', ')}.`] : []),
            ].join('\n'),
          ),
        ]),
    ...(tools === undefined || hasInstructions
      ? []
      : [
          section(
            'Tools',
            tools.length > 0
              ? `Of the tools of your role, use only these in this step: ${tools.join(', ')}.`
              : 'Use no tools of your role in this step. Only answer.',
          ),
        ]),
    section('Rules', rulesText(rules)),
    ...(guidelines?.project ? [section('Guidelines of the project', guidelines.project)] : []),
    ...(guidelines?.person ? [section('Guidelines of the person who started this run', guidelines.person)] : []),
    section('Task', task),
    ...(contextFile
      ? [
          section(
            'Context',
            `Read ${contextFile} before you search: it has the code, tests and decisions that most likely matter for ` +
              'this task, each with the reason. It can be wrong or not enough, so look further when something is missing.',
          ),
        ]
      : []),
    ...(approvedPlan === null ? [] : [section('Approved plan', approvedPlan)]),
    ...(findings ? [section('Why you got this step', findings)] : []),
  ].join('\n\n')
}

/** What the platform checks when the step is handed in. Notes are left out: nothing comes of them. */
function rulesText(rules: NonNullable<HarnessAssignment['rules']>): string {
  const all = [{ rule: SECRETS_RULE, exceptions: [] as string[] | undefined }, ...rules]
  return all
    .filter(({ rule }) => rule.effect !== 'note')
    .map(({ rule, exceptions = [] }) => {
      const except = exceptions.length > 0 ? ` Not for ${exceptions.join(', ')}.` : ''
      return `- ${describeRule(rule)}${except} ${EFFECT_TEXTS[rule.effect]}`
    })
    .join('\n')
}

/** For a harness that has the tools. */
export function toolText(turn: Turn): string {
  if (turn.kind === 'step') {
    const how =
      turn.assignment.phase === 'plan'
        ? `Call ${TOOLS.submitPlan} with the assignment id and your whole plan.`
        : `Call ${TOOLS.completeStep} with the assignment id and a summary: what you did, and what the next step needs ` +
          'to know. Name the skills you followed and the files you changed. If the step cannot be done, call it with ' +
          '`error` instead.'
    return `${stepText(turn)}\n\n## When you are ready\n\n${how} Then call ${TOOLS.nextStep}.${toolHints(turn)}`
  }
  if (turn.kind === 'wait' && !turn.isLong) {
    return `${waitingFor(turn.runStatus)} Call ${TOOLS.nextStep} again now. It waits for you.`
  }
  return endText(turn)
}

/** What the tools of the step are good for. */
function toolHints({ assignment }: StepTurn): string {
  const groups = toolGroupsOf(assignment.toolGroups)
  const memory = groups.includes('memory')
    ? `\n\n${TOOLS.searchMemory} finds what the team knows about this project, and ${TOOLS.addMemory} writes down ` +
      'what later work should know.'
    : ''
  const tests = groups.includes('debug')
    ? `\n\n${TOOLS.runTests} runs the tests of the project. Use it before you hand in work that changes code, and ` +
      `once more after your last change: a gate only counts tests of the code you hand in. When ` +
      `tests fail, ${TOOLS.diagnoseFailure} tells the likely cause with its evidence: ask it before you change code.`
    : ''
  const history = groups.includes('recordings')
    ? `\n\nThis story was worked on before. ${TOOLS.runHistory} tells what was tried and how it ended: ask it before ` +
      'you plan.'
    : ''
  const code = groups.includes('context')
    ? `\n\n${TOOLS.findCode} finds code, ${TOOLS.getDependencies} tells what uses it and which tests cover it, and ` +
      `${TOOLS.getContext} gathers what matters for a question.`
    : ''
  const environment = groups.includes('environment')
    ? `\n\n${TOOLS.checkEnvironment} tells whether this computer has what the project needs. ` +
      `${TOOLS.startServices} starts its services, and ${TOOLS.serviceLogs} shows what they wrote.`
    : ''
  return `${memory}${history}${code}${tests}${environment}`
}

/** Says that a step cannot be done. Only the coding agent of ADLC has it: the others hand a step in themselves. */
export const CANNOT_TOOL = 'adlc_cannot_do_step'

/**
 * For the coding agent of ADLC. Its last answer is what it hands in.
 * @param isAgain It was at work on the step before VS Code closed.
 */
export function ownText(turn: StepTurn, isAgain: boolean): string {
  const what =
    turn.assignment.phase === 'plan'
      ? 'Your last answer is handed in as the plan, so it has to hold the whole plan, in Markdown.'
      : 'Your last answer is handed in as the result: what you did, and what the next step needs to know.'
  const again = isAgain
    ? '\n\n## You were at work on this already\n\nVS Code was closed in the middle of it. What you did is still in the files, but nobody wrote down how far you were. Look at the changes first, and go on from there.'
    : ''
  return `${stepText(turn, true)}${again}\n\n## When you are ready\n\n${what} Nobody answers a question here: when something is open, decide it and say what you assumed. If the step cannot be done, call ${CANNOT_TOOL} with the reason.${toolHints(turn)}`
}

/** A file that was made ready for a step, and what is in it. */
export interface PreparedFile {
  path: string
  about: string
}

/** For a harness that works with files. */
export function fileText(turn: Turn, runId: string, harness: string, prepared: PreparedFile[] = []): string {
  if (turn.kind === 'step') {
    const { assignment } = turn
    const file = resultFile(runId, assignment)
    const how =
      assignment.phase === 'plan'
        ? `Write your whole plan to ${file}.`
        : `Write a summary to ${file}: what you did, and what the next step needs to know. End it with these lines, ` +
          'as far as they apply:\n\n```text\nSkills used: slug, slug\nChanged files: path, path\n```\n\n' +
          'If the step cannot be done, write only one line, `Failed: ` and the reason.'
    const ready = prepared.map(({ path, about }) => `- ${path}: ${about}`).join('\n')
    return (
      `${stepText(turn)}${ready && `\n\n## Prepared for you\n\n${ready}`}\n\n## When you are ready\n\n${how}\n\nWrite the file once, when it is complete. ` +
      `Then wait a few seconds and read ${stepFile(runId, harness)} again.\n`
    )
  }
  if (turn.kind === 'wait') {
    return (
      `${waitingFor(turn.runStatus)} Wait ten seconds and read this file again. If it still says this after a few ` +
      'times, end your turn. The person will ask you to go on.\n'
    )
  }
  return `${endText(turn)}\n`
}

const waitingFor = (status: RunStatus) =>
  status === 'awaiting_approval'
    ? 'There is no step yet: a person has to approve the plan or the result.'
    : 'There is no step yet: the run is working on something else.'

function endText(turn: Exclude<Turn, { kind: 'step' }>): string {
  if (turn.kind === 'done')
    return `${ENDINGS[turn.runStatus] ?? 'The run is over.'} There is nothing left to do. Stop here.`
  if (turn.kind === 'handoff') {
    return (
      `The next step belongs to ${labelOf(turn.to)}, which takes over now. End your turn here, and do not work on it ` +
      'yourself.'
    )
  }
  return `${waitingFor(turn.runStatus)} That can take long, so end your turn here. The person will ask you to go on.`
}
