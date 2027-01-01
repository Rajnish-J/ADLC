import {
  actorFor,
  AiModelsSchema,
  can,
  ChatAssistantListSchema,
  ChatOptionListSchema,
  ChatSessionDetailSchema,
  ChatSessionListSchema,
  ProjectListSchema,
} from '@adlc/contracts'
import type { Metadata } from 'next'
import { Page } from '../../../../components/Page.tsx'
import { queryOf } from '../../../../lib/forms.ts'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { getDataSource } from '../../../../server/dataSource.ts'
import { NewChatButton } from '../NewChat.tsx'
import { SessionList } from '../SessionList.tsx'
import { sessionsIn } from '../sessionsIn.ts'
import { ChatView } from './ChatView.tsx'

export const metadata: Metadata = { title: 'Chat' }

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const id = encodeURIComponent((await params).id)
  const path = `/chat/${id}`
  const { user } = await getMe(path)
  const [answer, sessionList, projectList, modelList] = await Promise.all([
    getFromApi(`/chat/sessions/${id}`, path),
    getFromApi('/chat/sessions', path),
    getFromApi('/projects', path),
    getFromApi('/ai/models', path),
  ])
  const detail = ChatSessionDetailSchema.parse(answer)
  const projects = ProjectListSchema.parse(projectList).projects.map(({ project }) => project)
  // Temporary: data source switch.
  const sessions = sessionsIn(await getDataSource(), ChatSessionListSchema.parse(sessionList).sessions, projects)
  const project = projects.find((one) => one.id === detail.session.projectId)?.key ?? null
  const [assistantList, optionList] = await Promise.all([
    getFromApi(`/chat/assistants${queryOf({ project })}`, path),
    getFromApi(`/chat/options${queryOf({ project })}`, path),
  ])
  return (
    <Page crumbs={{ section: 'Chat' }} title={detail.session.title} actions={<NewChatButton />}>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <ChatView
          key={detail.session.id}
          initial={detail}
          assistants={ChatAssistantListSchema.parse(assistantList).assistants}
          options={ChatOptionListSchema.parse(optionList).options}
          projects={projects}
          ai={AiModelsSchema.parse(modelList)}
          mayCreateProject={can(actorFor(user), 'project.create')}
        />
        <section aria-label="Your chats" className="min-w-0 space-y-3 max-lg:hidden lg:sticky lg:top-6">
          <h2 className="text-base font-medium">Your chats</h2>
          <SessionList sessions={sessions} current={detail.session.id} />
        </section>
      </div>
    </Page>
  )
}
