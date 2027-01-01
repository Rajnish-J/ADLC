// An assistant can propose to attach something to the chat. The person decides on a card, and the API checks what they
// may see, as it does when they attach it themselves.
import { ChatAttachmentInputSchema } from '@adlc/contracts'
import { z } from 'zod'
import { HttpError } from '../../errors.js'
import { refusedServers } from '../approvals.js'
import { listOptions, nameAttachments } from '../attached.js'
import { getSession, listMessages, updateSession } from '../store.js'
import { readTool, type ChatTool, type ToolContext } from './tool.js'

const MAX_LISTED = 60
const KINDS = { agent: 'agent', skill: 'skill', mcp: 'MCP server', tool: 'tool' } as const

const list = readTool({
  name: 'list_attachable',
  label: 'Look up what can be attached',
  description:
    'Lists the agents, skills, MCP servers and tools that this person can attach to this chat, with their ids. Use it when a task needs something that you do not have.',
  input: z.strictObject({
    search: z.string().trim().max(100).default('').describe('Words in the name or the description.'),
  }),
  async run({ deps, caller, access }, { search }) {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    const found = (await listOptions(deps.db, caller.me, access)).filter(({ name, hint, description }) => {
      const text = `${name} ${hint} ${description}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
    return { options: found.slice(0, MAX_LISTED), more: Math.max(0, found.length - MAX_LISTED) }
  },
})

const proposeInput = z.strictObject({
  ...ChatAttachmentInputSchema.shape,
  reason: z.string().trim().min(1).max(300).describe('What it is good for here, in one sentence for the person.'),
})
type Proposal = z.output<typeof proposeInput>

/** What the chat would have attached then. Another agent takes the place of the one that it has. */
async function withProposal({ deps, caller, sessionId, access }: ToolContext, { kind, id }: Proposal) {
  const { attachments } = await getSession(deps.db, caller.me, sessionId)
  if (attachments.some((one) => one.kind === kind && one.id === id)) {
    throw new HttpError(409, 'already_attached', 'It is already attached.')
  }
  if (kind === 'mcp' && refusedServers(await listMessages(deps.db, caller.me, sessionId)).has(id)) {
    throw new HttpError(
      409,
      'refused_before',
      'The person said no to this server in this chat. They can attach it themselves.',
    )
  }
  if (attachments.length >= 20) throw new HttpError(409, 'too_many', 'The chat has 20 attachments, which is the limit.')
  const kept = attachments.filter((one) => kind !== 'agent' || one.kind !== 'agent')
  const all = await nameAttachments(deps.db, caller.me, access, [...kept, { kind, id }], attachments)
  return { all, added: all.at(-1)! }
}

export const PROPOSE_ATTACHMENT = 'propose_attachment'

const propose: ChatTool = {
  name: PROPOSE_ATTACHMENT,
  label: 'Attach to this chat',
  access: 'write',
  needsProject: false,
  description:
    'Proposes to attach an agent, skill, MCP server or tool to this chat. The person decides on a card. Take the id from list_attachable. An agent replaces the one that is attached. Propose one thing at a time, and do not propose it again when they said no.',
  input: proposeInput,
  async cardLabel(context, input: Proposal) {
    const { added } = await withProposal(context, input)
    return `Attach the ${KINDS[added.kind]} ${added.name} to this chat`
  },
  async run(context, input: Proposal) {
    const { all, added } = await withProposal(context, input)
    await updateSession(context.deps.db, context.caller.me, context.sessionId, {}, all)
    return { attached: added }
  },
}

export const attachTools: readonly ChatTool[] = [list, propose]
