'use client'
// Picks the assistant and the chat of the preview. Both live in the address, as the filters of the memory do.
import type { ChatAssistant, ChatAssistantInfo, MemoryInsights } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { queryOf } from '../../../../../lib/forms.ts'
import { insightsQuery, type InsightsFilter } from './insights.ts'

interface PreviewPickerProps {
  projectKey: string
  filter: InsightsFilter
  chats: MemoryInsights['chats']
  assistants: ChatAssistantInfo[]
  current: ChatAssistant
}

export function PreviewPicker({ projectKey, filter, chats, assistants, current }: PreviewPickerProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (change: Partial<InsightsFilter>) =>
    startTransition(() =>
      router.push(`/projects/${projectKey}/memory${queryOf(insightsQuery({ ...filter, ...change }))}`, {
        scroll: false,
      }),
    )
  return (
    <div aria-busy={busy} className="grid gap-4 sm:flex">
      <ChoiceSelect
        id="preview-assistant"
        label="Assistant"
        className="w-full sm:w-52"
        choices={assistants.map(({ name, label }) => ({ value: name, label }))}
        value={current}
        onChange={(assistant) => apply({ assistant })}
      />
      <ChoiceSelect
        id="preview-chat"
        label="Chat"
        className="w-full sm:w-72"
        choices={[{ value: null, label: 'A new chat' }, ...chats.map(({ id, title }) => ({ value: id, label: title }))]}
        value={chats.some(({ id }) => id === filter.chat) ? filter.chat : null}
        // Each chat has its own assistant.
        onChange={(chat) => apply({ chat, assistant: null })}
      />
    </div>
  )
}
