// The pages of the Insights tab. Every project has all of them.
import { BrainCircuit, Bug, Container, Gauge, History, type LucideIcon } from 'lucide-react'
import { z } from 'zod'

export interface Insight {
  label: string
  path: `/${string}`
  icon: LucideIcon
  /** The question the page answers. */
  question: string
  /** What the page will show, and where that comes from. */
  about: string
  /** What it tells about one run. Null when it is not about runs. */
  ofRun: string | null
}

export const INSIGHTS = [
  {
    label: 'Debug',
    path: '/debug',
    icon: Bug,
    question: 'Why did something fail?',
    about:
      'When a test fails in a run, this page will show what failed, the most likely cause and the evidence for it. ' +
      'The first entry will come from the first run with a failed test.',
    ofRun: 'Why something failed',
  },
  {
    label: 'Context',
    path: '/context',
    icon: BrainCircuit,
    question: 'What does an agent know before it starts?',
    about:
      'This page will show which code, decisions and memory an agent gets for a step, and why each was chosen. ' +
      'Link a repository on the Code tab to give it something to work with.',
    ofRun: 'What the agent was given',
  },
  {
    label: 'Recordings',
    path: '/recordings',
    icon: History,
    question: 'What did the agent do?',
    about:
      'This page will show each run step by step: tools, commands, changed files and tests. You will be able to go back ' +
      'to a step and try again from there. The first recording will come from the first run of a workflow.',
    ofRun: 'What the agent did',
  },
  {
    label: 'Quality',
    path: '/quality',
    icon: Gauge,
    question: 'How good is the work, and does it follow the rules?',
    about:
      'Leads and owners will compare here how well the coding agents do on the work of this project. Everyone will see ' +
      'the rules the agents have to follow, and what was stopped. The numbers will come from runs.',
    ofRun: 'Which rules were checked',
  },
  {
    label: 'Environments',
    path: '/environments',
    icon: Container,
    question: 'Is everything running that the work needs?',
    about:
      'This page will show the services this project needs on your computer, and the builds and deployments of its ' +
      'repository on GitHub.',
    ofRun: null,
  },
] as const satisfies readonly Insight[]

export type InsightLabel = (typeof INSIGHTS)[number]['label']

export const insightOf = (label: InsightLabel): Insight => INSIGHTS.find((insight) => insight.label === label)!

/** The run the person came from. Null when the address names none, or something that cannot be one. */
export function runOf(search: Record<string, string | string[] | undefined>): string | null {
  const id = z.uuid().safeParse(search.run)
  return id.success ? id.data : null
}
