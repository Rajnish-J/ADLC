// What the status page says about each part, apart from how it looks. The API sends only states, so all words are here.
import type { PartState, PlatformPartId, PlatformStatus, SignInMethod } from '@adlc/contracts'

interface PartText {
  name: string
  about: string
  /** What people miss when it is not there, or does not answer. */
  without: string
  /** The settings that it needs. */
  settings: string[]
}

export const PARTS: Record<PlatformPartId, PartText> = {
  database: {
    name: 'Database',
    about: 'Keeps everything.',
    without: 'nothing works, and nobody can sign in.',
    settings: ['DATABASE_URL'],
  },
  orchestrator: {
    name: 'Orchestrator',
    about: 'Carries out runs and checks workflows.',
    without: 'no run can start or go on, and agents and skills cannot be changed.',
    settings: ['ORCHESTRATOR_URL', 'ORCHESTRATOR_TOKEN'],
  },
  sign_in: {
    name: 'Sign-in',
    about: 'Lets people in with an account they have.',
    without: 'nobody can sign in.',
    settings: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'],
  },
  vault: {
    name: 'Vault',
    about: 'Encrypts what is stored and secret.',
    without: 'no token, key of an AI provider, credential of an MCP server or value of a variable can be stored.',
    settings: ['REPO_CREDENTIAL_KEY'],
  },
  ai: {
    name: 'AI provider',
    about: 'Answers in chats and looks for the cause of failures.',
    without:
      'quality gates by a model do not work, and chats and the coding agent need a provider that an admin added.',
    settings: ['AI_BASE_URL', 'AI_API_KEY', 'AI_CHAT_MODEL'],
  },
  embeddings: {
    name: 'Embeddings',
    about: 'Find text by what it means.',
    without: 'searches in memory and code find only the same words.',
    settings: ['AI_EMBEDDING_MODEL'],
  },
  github_app: {
    name: 'GitHub App',
    about: 'Reads repositories, builds and deployments.',
    without: 'repositories need a personal access token each.',
    settings: ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY'],
  },
  github_webhooks: {
    name: 'GitHub webhooks',
    about: 'Tell ADLC at once when something changes on GitHub.',
    without: 'a repository is only read again when somebody syncs it.',
    settings: ['GITHUB_WEBHOOK_SECRET'],
  },
}

export const STATES: Record<PartState, { text: string; tone: 'good' | 'quiet' | 'bad' | 'off' }> = {
  works: { text: 'works', tone: 'good' },
  set_up: { text: 'set up', tone: 'quiet' },
  down: { text: 'does not answer', tone: 'bad' },
  missing: { text: 'not set up', tone: 'off' },
}

const METHODS: Record<SignInMethod, string> = {
  google: 'Google',
  github: 'GitHub',
  dev: 'seeded users without a password, only for development',
}

/** What is known beside the state. */
export function noteOf(id: PlatformPartId, { signIn, aiProviders }: PlatformStatus): string | null {
  if (id === 'sign_in') return signIn.length > 0 ? `With ${signIn.map((one) => METHODS[one]).join(' and ')}.` : null
  if (id !== 'ai' || !aiProviders || aiProviders.added === 0) return null
  const { added, failed } = aiProviders
  const text = `Beside the one of the server, admins added ${added}.`
  return failed === 0 ? text : `${text} The last test of ${failed} of them failed.`
}

export function summaryOf({ parts }: Pick<PlatformStatus, 'parts'>): string {
  const count = (state: PartState) => parts.filter((part) => part.state === state).length
  const [down, missing] = [count('down'), count('missing')]
  const said = [
    down > 0 && `${down} ${down === 1 ? 'part does' : 'parts do'} not answer`,
    missing > 0 && `${missing} ${missing === 1 ? 'is' : 'are'} not set up`,
  ].filter(Boolean)
  return said.length > 0 ? `${said.join(', ')}.` : 'Every part is set up.'
}

/** What is counted. A limit without words here is shown by its name, so that none is left out. */
const LIMITS: Record<string, string> = {
  all: 'All requests of a person',
  failures: 'Requests with a bad token or signature, for each address',
  chat: 'Messages to an assistant',
  codingAgent: 'Steps of the coding agent',
  sync: 'Syncs of a repository',
  git: 'Work with git and GitHub',
  runs: 'Changes of runs',
  evidence: 'Batches of evidence',
  testRuns: 'Reports of tests',
  diagnosis: 'Searches for a cause',
  memory: 'Searches and changes in memory',
  context: 'Searches in code',
}
export const limitName = (id: string) => LIMITS[id] ?? id

export function limitText({ max, seconds }: { max: number; seconds: number }): string {
  const minutes = seconds / 60
  if (!Number.isInteger(minutes)) return `${max} in ${seconds} seconds`
  return minutes === 1 ? `${max} a minute` : `${max} in ${minutes} minutes`
}
