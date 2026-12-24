// The one tool that prepares something new. It writes only the draft of the chat: the person creates the thing itself,
// with Review and submit (../submit.ts).
import { DRAFT_SCHEMAS, type DraftKind, type Permission } from '@adlc/contracts'
import { z } from 'zod'
import { saveDraft } from '../store.js'
import type { ChatTool } from './tool.js'

export const UPDATE_DRAFT = 'update_draft'

const DRAFTS: Record<DraftKind, { noun: string; permission: Permission }> = {
  project: { noun: 'project', permission: 'project.create' },
  workflow: { noun: 'workflow', permission: 'workflow.edit' },
  agent: { noun: 'agent', permission: 'agent.configure' },
  skill: { noun: 'skill', permission: 'agent.configure' },
  stories: { noun: 'stories', permission: 'story.create' },
}

export function draftTool(kind: DraftKind): ChatTool {
  const { noun, permission } = DRAFTS[kind]
  return {
    name: UPDATE_DRAFT,
    label: `Update the ${noun} draft`,
    access: 'draft',
    permission,
    needsProject: kind !== 'project',
    description: `Saves the draft of the new ${noun}. Send the whole draft every time, even when details are missing. Nothing is created: the person checks the draft and submits it. The answer lists the problems that stop it from being submitted.`,
    // An unfinished draft is saved too, and its problems go back to the model.
    input: z.strictObject({ data: z.record(z.string(), z.unknown()) }),
    shownInput: z.strictObject({ data: DRAFT_SCHEMAS[kind] }),
    async run({ deps, caller, sessionId, access, onDraft }, { data }: { data: Record<string, unknown> }) {
      const projectId = kind === 'project' ? null : access!.project.id
      const draft = await saveDraft(deps.db, caller.me, sessionId, kind, { projectId, data })
      onDraft?.(draft)
      return { saved: true, readyToSubmit: draft.problems.length === 0, problems: draft.problems }
    },
  }
}
