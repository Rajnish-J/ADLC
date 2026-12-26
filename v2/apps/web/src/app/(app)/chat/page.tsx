import { ChatAssistantListSchema, ChatSessionListSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Page } from '../../../components/Page.tsx'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getMe } from '../../../server/auth/getMe.ts'
import { AssistantCards, NewChatButton } from './NewChat.tsx'
import { SessionList } from './SessionList.tsx'

export const metadata: Metadata = { title: 'Chat' }

export default async function ChatPage() {
  await getMe('/chat')
  const [sessionList, assistantList] = await Promise.all([
    getFromApi('/chat/sessions', '/chat'),
    getFromApi('/chat/assistants', '/chat'),
  ])
  const { sessions } = ChatSessionListSchema.parse(sessionList)
  const { assistants } = ChatAssistantListSchema.parse(assistantList)
  return (
    <Page
      crumbs={{ section: 'Chat' }}
      title="Chat"
      description="Ask about your projects, or let a specialist prepare a change. Nothing changes without your approval."
      actions={<NewChatButton />}
    >
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Assistants" className="min-w-0 space-y-3">
          <h2 className="text-base font-medium">Start with an assistant</h2>
          <AssistantCards assistants={assistants} />
        </section>
        <section aria-label="Your chats" className="min-w-0 space-y-3">
          <h2 className="text-base font-medium">Your chats</h2>
          <SessionList sessions={sessions} />
        </section>
      </div>
    </Page>
  )
}
