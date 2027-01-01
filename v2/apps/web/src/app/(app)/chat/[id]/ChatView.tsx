'use client'
// One conversation: what was said, the answer as it is written, cards to approve, drafts, and the box to write in.
import {
  ChatSessionDetailSchema,
  ChatSessionSchema,
  type AiModels,
  type AnswerApprovalInput,
  type ChatAssistantInfo,
  type ChatDraft,
  type ChatOption,
  type ChatSessionDetail,
  type UpdateChatSessionInput,
} from '@adlc/contracts'
import { ArrowUp, Bot, FolderPlus, Square, Trash2 } from 'lucide-react'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ChoiceSelect } from '../../../../components/ChoiceSelect.tsx'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { callApi, requestApi } from '../../../../lib/callApi.ts'
import { streamChat } from '../../../../lib/chatStream.ts'
import {
  answerIdsOf,
  mergeDetails,
  pageReadBy,
  rememberedBy,
  summariesOf,
  summaryText,
  toolDetails,
  transcriptOf,
  withEvent,
  type ToolDetail,
} from '../answers.ts'
import { CreateProjectDialog } from '../../projects/CreateProjectDialog.tsx'
import { ApprovalCardView } from '../ApprovalCardView.tsx'
import { applyEvent, conversationOf, IDLE, isSaved, startLive, toolLabels, withDraft, type Live } from '../chat.ts'
import { DraftCard } from '../DraftCard.tsx'
import { modelLabels, problemWith } from '../models.ts'
import { attach, detach, isSame, MODES } from '../slash.ts'
import { Attachments } from './Attachments.tsx'
import { ExportMenu } from './ExportMenu.tsx'
import { MessageBox } from './MessageBox.tsx'
import { Messages } from './Messages.tsx'
import { RatingButtons } from './RatingButtons.tsx'
import { PageLine } from './PageLine.tsx'
import { RememberedLine } from './RememberedLine.tsx'
import { ModelPicker } from './ModelPicker.tsx'
import { ToolList } from './ToolList.tsx'

const CUT = 'The connection was lost before the answer was complete. What was saved is shown.'
/** After a stop, the API needs a moment to save what was read. */
const SAVE_CHECKS = 8
const SAVE_CHECK_MS = 400
/** Closer to the end than this, the page follows the answer. */
const FOLLOW_PX = 120

interface ChatViewProps {
  initial: ChatSessionDetail
  assistants: ChatAssistantInfo[]
  /** What can be attached. */
  options: ChatOption[]
  projects: { id: string; key: string; name: string }[]
  ai: AiModels
  mayCreateProject: boolean
}

export function ChatView({ initial, assistants, options, projects, ai, mayCreateProject }: ChatViewProps) {
  const router = useRouter()
  const [detail, setDetail] = useState(initial)
  const [live, setLive] = useState(IDLE)
  /** What the tools of the answer under way did. */
  const [liveTools, setLiveTools] = useState<ReadonlyMap<string, ToolDetail>>(new Map())
  const [text, setText] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [saving, setSaving] = useState(false)
  /** What the person took back here. */
  const [forgotten, setForgotten] = useState<ReadonlySet<string>>(new Set())
  /** Someone deleted it, for example in another tab. */
  const [gone, setGone] = useState(false)
  const stop = useRef<AbortController>(null)
  const end = useRef<HTMLDivElement>(null)
  const follow = useRef(true)

  const { session } = detail
  const path = `/chat/sessions/${session.id}` as const
  const labels = useMemo(() => toolLabels(assistants, options), [assistants, options])
  const { items, cards, drafts } = conversationOf(detail, live, labels)
  const names = useMemo(() => modelLabels(ai), [ai])
  const savedTools = useMemo(() => toolDetails(detail.messages), [detail.messages])
  const details = useMemo(() => mergeDetails(savedTools, liveTools), [savedTools, liveTools])
  const summaries = useMemo(
    () => summariesOf(detail.messages).map((summary) => summaryText(summary, names)),
    [detail.messages, names],
  )
  const assistant = assistants.find(({ name }) => name === session.assistant)
  const keyOf = (projectId: string | null) => projects.find(({ id }) => id === projectId)?.key ?? null
  const busy = streaming || saving
  const modelProblem = ai.configured ? problemWith(ai, session.model) : null

  // Leaving the page ends the answer, at the API too.
  useEffect(() => () => stop.current?.abort(), [])

  // Follows the answer, unless the person has scrolled up to read.
  useEffect(() => {
    const viewport = end.current?.closest('[data-slot=scroll-area-viewport]')
    if (!viewport) return
    const scrolled = () => {
      follow.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < FOLLOW_PX
    }
    viewport.addEventListener('scroll', scrolled, { passive: true })
    return () => viewport.removeEventListener('scroll', scrolled)
  }, [])
  useEffect(() => {
    if (follow.current) end.current?.scrollIntoView({ block: 'end' })
  }, [detail, live])

  const answerIds = useMemo(() => answerIdsOf(detail.messages), [detail.messages])

  const read = useCallback(async () => {
    const answer = await requestApi('GET', path, { schema: ChatSessionDetailSchema })
    if (answer.problem !== undefined && answer.code === 'not_found') setGone(true)
    return answer.data
  }, [path])

  // Coming back to this tab: the chat may have been deleted in another one.
  useEffect(() => {
    const look = () => document.visibilityState === 'visible' && void read()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [read])

  /** Puts what is saved in the place of what was streamed. */
  async function settle(shown: Live, checks: number) {
    let saved = await read()
    for (let i = 1; i < checks && saved && !isSaved(shown, saved.messages); i++) {
      await new Promise((resolve) => setTimeout(resolve, SAVE_CHECK_MS))
      saved = await read()
    }
    // When it cannot be read, the answer stays as it was streamed.
    if (!saved || !isSaved(shown, saved.messages)) return
    setDetail(saved)
    setLive({ ...IDLE, notice: shown.notice })
    setLiveTools(new Map())
  }

  /** Sends something that is answered with a stream. Gives false when the API did not take it. */
  async function converse(to: 'turns' | 'approvals', body: unknown, message?: string): Promise<boolean> {
    const controller = new AbortController()
    stop.current = controller
    let shown = startLive(message)
    const show = (next: Live) => {
      shown = next
      setLive(next)
    }
    follow.current = true
    show(shown)
    setStreaming(true)
    const result = await streamChat(`${path}/${to}`, body, controller.signal, (event) => {
      show(applyEvent(shown, event))
      setLiveTools((current) => withEvent(current, event))
    })
    if (result.end === 'refused') {
      show({ ...IDLE, notice: { text: result.problem, failed: true } })
      // Usually something has changed, such as a card that was answered in another tab.
      const saved = await read()
      if (saved) setDetail(saved)
    } else {
      if (result.end === 'cut') show({ ...shown, notice: { text: CUT, failed: true } })
      await settle(shown, result.end === 'finished' ? 1 : SAVE_CHECKS)
      // The title and the order of the chats.
      router.refresh()
    }
    setStreaming(false)
    return result.end !== 'refused'
  }

  async function send() {
    const content = text.trim()
    if (!content || busy || !ai.configured) return
    setText('')
    // What was not taken goes back into the box, before anything typed since.
    if (!(await converse('turns', { content }, content)))
      setText((current) => [content, current].filter(Boolean).join('\n'))
  }

  const answer = (input: AnswerApprovalInput) => void converse('approvals', input)

  async function change(input: UpdateChatSessionInput) {
    setSaving(true)
    const result = await callApi('PATCH', path, { body: input, schema: ChatSessionSchema })
    setSaving(false)
    if (result.problem !== undefined) {
      toast.error(result.problem)
      return
    }
    setDetail((current) => ({ ...current, session: result.data }))
    if (input.attachments || input.projectId !== undefined) {
      // What is attached may not work in another project.
      const saved = await read()
      if (saved) setDetail(saved)
    }
    // What the tools may do depends on the project.
    router.refresh()
  }

  async function draftChanged(draft: ChatDraft | null) {
    // With a new project, the chat may have moved to it.
    const mayHaveMoved = draft?.kind === 'project' && draft.status === 'submitted'
    if (draft && !mayHaveMoved) {
      setDetail((current) => ({ ...current, drafts: withDraft(current.drafts, draft) }))
      setLive((current) => ({ ...current, drafts: current.drafts.filter(({ id }) => id !== draft.id) }))
      return
    }
    const saved = await read()
    if (saved) {
      setDetail(saved)
      setLive((current) => ({ ...current, drafts: [] }))
    }
    if (mayHaveMoved) router.refresh()
  }

  const belowCall = (callId: string) => {
    const page = pageReadBy(details.get(callId))
    if (page) return <PageLine {...page} />
    const made = rememberedBy(details.get(callId))
    if (!made) return null
    const kept = detail.remembered.find(({ id }) => id === made.id)
    return (
      <RememberedLine
        item={kept ?? made}
        // A call of the answer under way is not in what was read before.
        isKept={!forgotten.has(made.id) && (kept !== undefined || liveTools.has(callId))}
        onForgotten={() => setForgotten((current) => new Set(current).add(made.id))}
      />
    )
  }

  const ratingFor = (turn: number) => {
    const messageId = answerIds[turn]
    // Without one, the answer under way is not saved yet.
    if (!messageId) return null
    return (
      <RatingButtons
        key={messageId}
        path={`${path}/messages/${messageId}/rating`}
        rating={detail.ratings.find((one) => one.messageId === messageId) ?? null}
        onChange={(rating) =>
          setDetail((current) => ({
            ...current,
            ratings: [...current.ratings.filter((one) => one.messageId !== messageId), ...(rating ? [rating] : [])],
          }))
        }
      />
    )
  }

  if (gone) {
    return (
      <EmptyState icon={Trash2} title="This chat is gone">
        It was deleted, so it cannot be read or continued. <Link href="/chat">See your chats</Link>
      </EmptyState>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {items.length === 0 ? (
        <EmptyState icon={Bot} title={assistant?.label ?? 'Assistant'}>
          {assistant?.description}
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap justify-end gap-1">
            {mayCreateProject && session.projectId === null && (
              <CreateProjectDialog
                name={session.title}
                description="This chat moves to the new project. You can move it back below the message box."
                onCreated={({ id }) => void change({ projectId: id })}
                trigger={
                  <Button variant="ghost" size="sm" disabled={busy}>
                    <FolderPlus aria-hidden /> Make a project
                  </Button>
                }
              />
            )}
            <ExportMenu
              title={session.title}
              disabled={streaming || detail.messages.length === 0}
              transcript={() => transcriptOf(session, detail.messages, labels, names)}
            />
          </div>
          <Messages
            items={items}
            answering={streaming}
            details={details}
            summaries={summaries}
            actions={ratingFor}
            below={belowCall}
          />
        </>
      )}
      {cards.map((card) => (
        <ApprovalCardView key={card.callId} card={card} busy={busy || !ai.configured} onAnswer={answer} />
      ))}
      {drafts.map((draft) => (
        <DraftCard
          key={draft.id}
          draft={draft}
          projectKey={keyOf(draft.projectId)}
          busy={busy}
          onChanged={draftChanged}
        />
      ))}
      {live.notice && (
        <p
          role={live.notice.failed ? 'alert' : 'status'}
          className={`text-sm ${live.notice.failed ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {live.notice.text}
        </p>
      )}

      {/* On a phone it would hide most of the conversation, so there it stays at the end. */}
      <section
        aria-label="Write"
        className="z-10 space-y-3 rounded-2xl border border-border/70 bg-background/90 p-3 shadow-lg shadow-black/5 backdrop-blur-xl md:sticky md:bottom-0 dark:shadow-black/30"
      >
        {!ai.configured && (
          <p role="status" className="text-sm text-muted-foreground">
            Nobody can chat yet. An organization admin has to add an AI provider with a working key first.
          </p>
        )}
        {modelProblem && (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-destructive">
            <p className="min-w-0">{modelProblem}</p>
            {ai.defaultModel && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void change({ model: null })}>
                Use the default model
              </Button>
            )}
          </div>
        )}
        <Attachments
          attachments={session.attachments}
          leftOut={detail.leftOut}
          busy={busy}
          onRemove={(gone) => void change({ attachments: detach(session.attachments, gone) })}
        />
        <MessageBox
          value={text}
          onChange={setText}
          onSend={() => void send()}
          options={options.filter((option) => !session.attachments.some(isSame(option)))}
          onAttach={(option) => void change({ attachments: attach(session.attachments, option) })}
          disabled={!ai.configured}
          busy={busy}
        />
        <div className="flex flex-wrap items-end gap-3">
          <ChoiceSelect
            id="chat-assistant"
            label="Assistant"
            className="w-36"
            disabled={busy}
            choices={assistants.map(({ name, label }) => ({ value: name, label }))}
            value={session.assistant}
            onChange={(next) => next && void change({ assistant: next })}
          />
          <ChoiceSelect
            id="chat-project"
            label="Project"
            className="w-36"
            disabled={busy}
            choices={[
              { value: null, label: 'No project' },
              ...projects.map(({ id, key, name }) => ({ value: id, label: `${key} ${name}` })),
            ]}
            value={projects.some(({ id }) => id === session.projectId) ? session.projectId : null}
            onChange={(projectId) => void change({ projectId })}
          />
          <ChoiceSelect
            id="chat-mode"
            label="Mode"
            className="w-28"
            disabled={busy}
            choices={MODES}
            value={session.mode}
            onChange={(mode) => mode && void change({ mode })}
          />
          {ai.models.length > 0 && (
            <ModelPicker ai={ai} value={session.model} disabled={busy} onChange={(model) => void change({ model })} />
          )}
          <div className="ml-auto">
            {streaming ? (
              <Button
                size="icon-lg"
                className="rounded-full"
                aria-label="Stop"
                title="Stop"
                onClick={() => stop.current?.abort()}
              >
                <Square aria-hidden />
              </Button>
            ) : (
              <Button
                size="icon-lg"
                className="rounded-full"
                aria-label="Send"
                title="Send"
                disabled={busy || !ai.configured || text.trim() === ''}
                onClick={() => void send()}
              >
                <ArrowUp aria-hidden />
              </Button>
            )}
          </div>
        </div>
        {cards.length > 0 && !streaming && (
          <p className="text-xs text-muted-foreground">
            A new message rejects what is still waiting for your approval.
          </p>
        )}
        {session.mode !== 'normal' && (
          <p className="text-xs text-muted-foreground">
            {MODES.find(({ value }) => value === session.mode)?.description}
          </p>
        )}
        {assistant && session.mode !== 'chat' && (
          <ToolList
            assistant={assistant}
            select={session.selectTools}
            disabled={busy}
            onSelect={(selectTools) => void change({ selectTools })}
          />
        )}
      </section>
      <div ref={end} aria-hidden className="max-md:scroll-mb-(--dock-clearance)" />
    </div>
  )
}
