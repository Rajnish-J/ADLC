// What the page of the environments says, apart from how it looks.
import type {
  CheckItem,
  CiRun,
  CiState,
  Computer,
  ComputerPlatform,
  DeploymentState,
  EnvironmentStatus,
  MyComputers,
  RunEnvironment,
} from '@adlc/contracts'
import { minute } from '../../../../../lib/format.ts'

export type Tone = 'good' | 'bad' | 'busy' | 'quiet'

/** The words are always there: color is never the only signal. */
export interface Sign {
  text: string
  tone: Tone
}

const CI: Record<CiState, Sign> = {
  passed: { text: 'passed', tone: 'good' },
  failed: { text: 'failed', tone: 'bad' },
  running: { text: 'running', tone: 'busy' },
  waiting: { text: 'waiting for a person', tone: 'busy' },
  cancelled: { text: 'cancelled', tone: 'quiet' },
  skipped: { text: 'skipped', tone: 'quiet' },
}
export const ciSign = (state: CiState): Sign => CI[state]

const DEPLOYMENT: Record<DeploymentState, Sign> = {
  active: { text: 'active', tone: 'good' },
  running: { text: 'being deployed', tone: 'busy' },
  failed: { text: 'failed', tone: 'bad' },
  inactive: { text: 'not active any more', tone: 'quiet' },
}
export const deploymentSign = (state: DeploymentState): Sign => DEPLOYMENT[state]

const ENVIRONMENT: Record<EnvironmentStatus, Tone> = {
  running: 'good',
  starting: 'busy',
  failed: 'bad',
  stopped: 'quiet',
}
export const environmentSign = (status: EnvironmentStatus): Sign => ({ text: status, tone: ENVIRONMENT[status] })

export const PLATFORM_NAMES: Record<ComputerPlatform, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  other: 'Another system',
}

/** An offline computer says since when, because what is known about it is as old as that. */
export const presence = ({ isOnline, lastSeenAt }: Computer): Sign =>
  isOnline ? { text: 'online', tone: 'good' } : { text: `offline since ${minute(lastSeenAt)}`, tone: 'quiet' }

export const isRunning = ({ status }: Pick<RunEnvironment, 'status'>): boolean =>
  status === 'running' || status === 'starting'

/** What stops a run first, then what is only worth knowing. What is fine is only counted. */
export function sortItems(items: readonly CheckItem[]) {
  const wrong = items.filter(({ status }) => status === 'missing' || status === 'problem')
  const notes = items.filter(({ status }) => status === 'note')
  return { wrong, notes, fine: items.length - wrong.length - notes.length }
}

export const things = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`

export const shortSha = (sha: string): string => sha.slice(0, 7)

export const nameOfComputer = ({ computers }: Pick<MyComputers, 'computers'>, id: string): string =>
  computers.find((computer) => computer.id === id)?.name ?? 'another computer'

/** Why a failed run at GitHub cannot be debugged here. Null when it can. */
export function whyNoDebug({ state, run }: Pick<CiRun, 'state' | 'run'>): string | null {
  if (state !== 'failed' || run?.canDebug) return null
  return run
    ? 'Only the person who started the run, or a lead, can debug it here.'
    : 'Its commit does not come from a run of this project. GitHub has its log.'
}
