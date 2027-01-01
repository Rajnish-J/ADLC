// What a tool of the coding agent is. A tool first prepares a call: it checks the input and says what it would do. Only
// then does it run, after a yes when it changes something.
import { z } from 'zod'

/** One file before and after a change. Null: it does not exist. */
export interface FileChange {
  path: string
  before: string | null
  after: string | null
}

/** What the person is asked before a call runs. */
export type Question =
  | { kind: 'files'; title: string; files: FileChange[] }
  /** Exactly what would run. A person can allow one command for the rest of the session. */
  | { kind: 'command'; title: string; command: string; folder: string; note?: string }
  | { kind: 'other'; title: string; detail: string }

/** `always`: the same command in the same folder may run again in this session without a question. */
export type Answer = { yes: true; always?: boolean } | { yes: false; reason?: string }

export interface PreparedCall {
  /** What it does, for the person, such as "Read src/app.ts". */
  label: string
  /** Left out when nothing changes. */
  question?: Question
  /** This very call changes nothing, although its tool can. Then it needs no question. */
  isReading?: boolean
  /** Gives the text for the model. It has to stop when the signal says so. */
  run(signal: AbortSignal): Promise<string>
}

export interface AgentTool<Input = unknown> {
  name: string
  /** For the model. */
  description: string
  input: z.ZodType<Input>
  /** Given to the model in place of the schema of `input`, for a tool that somebody else describes. */
  parameters?: Record<string, unknown>
  /** A tool that changes something never runs without a question and a yes. */
  changes: boolean
  prepare(input: Input, signal: AbortSignal): Promise<PreparedCall>
}

/** Why a call cannot be done. The model gets the message. */
export class ToolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolError'
  }
}

/** Keeps the type of the input inside the tool, so that tools of all kinds fit in one list. */
export const defineTool = <Input>(tool: AgentTool<Input>): AgentTool => tool as unknown as AgentTool

/** What the model is told about a tool. */
export function definitionOf({ name, description, input, parameters }: AgentTool) {
  if (parameters) return { name, description, parameters }
  const schema: Record<string, unknown> = { ...z.toJSONSchema(input, { io: 'input', unrepresentable: 'any' }) }
  // Every request repeats it, and no model needs it.
  delete schema.$schema
  return { name, description, parameters: schema }
}
