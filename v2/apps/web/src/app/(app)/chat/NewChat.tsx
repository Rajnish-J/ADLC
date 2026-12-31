'use client'
// Starts a conversation with one of the assistants.
import { ChatSessionSchema, type ChatAssistant, type ChatAssistantInfo } from '@adlc/contracts'
import { Plus } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button.tsx'
import { callApi } from '../../../lib/callApi.ts'

function useNewChat() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  async function start(assistant: ChatAssistant) {
    setBusy(true)
    const answer = await callApi('POST', '/chat/sessions', { body: { assistant }, schema: ChatSessionSchema })
    if (answer.problem === undefined) {
      router.push(`/chat/${answer.data.id}`)
      // The list of chats has one more.
      router.refresh()
    } else toast.error(answer.problem)
    setBusy(false)
  }
  return { busy, start }
}

export function NewChatButton() {
  const { busy, start } = useNewChat()
  return (
    <Button disabled={busy} onClick={() => start('default')}>
      <Plus aria-hidden /> New chat
    </Button>
  )
}

export function AssistantCards({
  assistants,
}: {
  assistants: Pick<ChatAssistantInfo, 'name' | 'label' | 'description'>[]
}) {
  const { busy, start } = useNewChat()
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {assistants.map(({ name, label, description }) => (
        <li key={name}>
          <button
            type="button"
            disabled={busy}
            onClick={() => start(name)}
            className="size-full cursor-pointer rounded-xl bg-card/80 p-4 text-left ring-1 ring-foreground/10 transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <span className="block text-sm font-medium">{label}</span>
            <span className="mt-1 block text-xs text-muted-foreground">{description}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
