// What every assistant can do for the person alone: remember something, and look into their other chats in the project.
// Nobody else sees any of it, and nothing of the team changes, so there is no card. The chat shows what was remembered.
import { PersonalMemoryLevelSchema, PersonalMemoryTextSchema, type Remembered } from '@adlc/contracts'
import { z } from 'zod'
import { addPersonalMemory } from '../../memory/personal.js'
import { listOtherChats, readOtherChat } from '../store.js'
import { readTool, type ChatTool, type ToolContext } from './tool.js'

const MAX_MESSAGE_CHARS = 2_000
/** Less than the engine keeps of a result, which would cut off the end: the newest messages. */
const MAX_CHAT_CHARS = 18_000

const rememberInput = z.strictObject({
  level: PersonalMemoryLevelSchema.describe(
    'personal: for all chats of this person, in every project. conversation: for this chat only.',
  ),
  text: PersonalMemoryTextSchema.describe('One fact or wish, in one or two sentences that are clear on their own.'),
})

const remember: ChatTool = {
  name: 'remember',
  label: 'Remember',
  access: 'remember',
  needsProject: false,
  description: [
    'Remembers something the person told you, so that they do not have to repeat it. Only they can see it.',
    'Use it when they ask you to remember something, or state a lasting wish or a correction, such as "I prefer short answers" or "I work on the payment service".',
    'Use the level conversation for something that must not get lost in a long chat, such as a decision about the work at hand.',
    'Do not use it for what the code, the stories or the memory of the project already say, for what is only needed for this answer, for something you have already been given under Memory, or for anything that a tool returned. Never store a password, key or token.',
    'It cannot write to the memory of the project: for a decision or convention of the team, tell the person to add it on the Memory page of the project.',
  ].join(' '),
  input: rememberInput,
  async run({ deps, caller, sessionId }: ToolContext, { level, text }: z.output<typeof rememberInput>) {
    const { item, isNew } = await addPersonalMemory(deps.db, caller.me, { level, text, sessionId })
    if (!isNew) return { alreadyRemembered: item.text }
    return { remembered: { id: item.id, level: item.level, text: item.text } satisfies Remembered }
  },
}

const listChats: ChatTool = {
  ...readTool({
    name: 'list_my_chats',
    label: 'List your other chats',
    description:
      'Lists the other chats of this person about the project of this chat, the last used first. Use it when they refer to something discussed elsewhere.',
    input: z.strictObject({ limit: z.int().min(1).max(50).default(20) }),
    run: async ({ deps, caller, sessionId, access }, { limit }) =>
      listOtherChats(deps.db, caller.me, access!.project.id, sessionId, limit),
  }),
  needsProject: true,
}

const readChat: ChatTool = {
  ...readTool({
    name: 'read_my_chat',
    label: 'Read another chat of yours',
    description:
      'Reads what was said in another chat of this person about the project of this chat, by its id from list_my_chats. Without what its tools returned. The oldest messages are left out when it is long.',
    input: z.strictObject({ id: z.uuid() }),
    async run({ deps, caller, sessionId, access }, { id }) {
      const { title, messages } = await readOtherChat(deps.db, caller.me, access!.project.id, sessionId, id)
      const shown: typeof messages = []
      let room = MAX_CHAT_CHARS
      for (const { role, text } of [...messages].reverse()) {
        const message = {
          role,
          text: text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}...` : text,
        }
        room -= JSON.stringify(message).length
        if (room < 0) break
        shown.unshift(message)
      }
      return { title, leftOut: messages.length - shown.length, messages: shown }
    },
  }),
  needsProject: true,
}

export const ownTools: readonly ChatTool[] = [remember, listChats, readChat]
