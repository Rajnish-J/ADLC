// The assistants a person can talk to. Each one's instructions are in catalog/assistants/<name>.md.
import { readFileSync } from 'node:fs'
import { CHAT_ASSISTANTS, type ChatAssistant, type DraftKind } from '@adlc/contracts'

interface AssistantDefinition {
  label: string
  description: string
  /** What it prepares for Review and submit. */
  draft: DraftKind | null
  /** The names of its tools, besides the one for its draft. */
  tools: readonly string[]
  /** How often it may ask the model for one answer. */
  maxSteps: number
}

export interface Assistant extends AssistantDefinition {
  name: ChatAssistant
  instructions: string
}

const LOOKUPS = [
  ...['list_projects', 'get_project', 'portfolio_summary', 'list_stories', 'my_stories', 'get_story'],
  ...['list_workflows', 'get_workflow', 'list_agents', 'get_agent', 'list_skills', 'get_skill'],
  ...['list_runs', 'get_run', 'list_memory', 'search_memory', 'get_repository', 'list_branches', 'list_syncs'],
]

const DEFINITIONS: Record<ChatAssistant, AssistantDefinition> = {
  default: {
    label: 'General',
    description: 'Answers questions about your projects, and names the specialist who can make a change.',
    draft: null,
    tools: LOOKUPS,
    maxSteps: 10,
  },
  workflows: {
    label: 'Workflows',
    description: 'Designs new workflows with you, and changes existing ones.',
    draft: 'workflow',
    tools: [
      ...['list_workflows', 'get_workflow', 'list_agents', 'get_agent', 'list_skills'],
      ...['update_workflow', 'set_default_workflow'],
    ],
    maxSteps: 12,
  },
  projects: {
    label: 'Projects',
    description: 'Sets up new projects, and manages their details and members.',
    draft: 'project',
    tools: [
      ...['list_projects', 'get_project'],
      ...['update_project', 'add_member', 'update_member_role', 'remove_member', 'archive_project'],
    ],
    maxSteps: 10,
  },
  agents: {
    label: 'Agents',
    description: 'Writes new agents with you, changes them, and turns agents on or off.',
    draft: 'agent',
    tools: ['list_agents', 'get_agent', 'list_workflows', 'get_workflow', 'update_agent', 'set_agent_enabled'],
    maxSteps: 10,
  },
  skills: {
    label: 'Skills',
    description: 'Writes new skills with you, and changes existing ones.',
    draft: 'skill',
    tools: ['list_skills', 'get_skill', 'list_workflows', 'get_workflow', 'update_skill'],
    maxSteps: 10,
  },
  stories: {
    label: 'Stories',
    description:
      'Turns an idea into stories with acceptance criteria and tasks, and changes, assigns or moves stories.',
    draft: 'stories',
    tools: [
      ...['list_stories', 'my_stories', 'get_story', 'get_project', 'search_memory'],
      ...['update_story', 'transition_story', 'assign_story', 'add_task', 'update_task', 'delete_task'],
    ],
    maxSteps: 12,
  },
  memory: {
    label: 'Memory',
    description: 'Finds what a project has learned: its decisions, conventions and notes.',
    draft: null,
    tools: ['list_memory', 'search_memory', 'list_stories', 'get_story'],
    maxSteps: 8,
  },
  runs: {
    label: 'Runs',
    description: 'Starts and cancels runs, and explains how they are going.',
    draft: null,
    tools: ['list_runs', 'get_run', 'list_stories', 'get_story', 'list_workflows', 'start_run', 'cancel_run'],
    maxSteps: 10,
  },
  portfolio: {
    label: 'Portfolio',
    description: 'Shows what needs attention across your projects.',
    draft: null,
    tools: [
      'portfolio_summary',
      'list_projects',
      'list_stories',
      'my_stories',
      'get_story',
      'list_runs',
      'list_memory',
    ],
    maxSteps: 10,
  },
  repos: {
    label: 'Repositories',
    description: "Shows a project's repository, its branches and how its syncs went.",
    draft: null,
    tools: ['get_project', 'get_repository', 'list_branches', 'list_syncs'],
    maxSteps: 8,
  },
}

const instructions = (name: string) =>
  readFileSync(new URL(`../../catalog/assistants/${name}.md`, import.meta.url), 'utf8').trim()

export const ASSISTANTS: readonly Assistant[] = CHAT_ASSISTANTS.map((name) => ({
  name,
  ...DEFINITIONS[name],
  instructions: instructions(name),
}))

export const assistantOf = (name: ChatAssistant): Assistant => ASSISTANTS.find((entry) => entry.name === name)!
