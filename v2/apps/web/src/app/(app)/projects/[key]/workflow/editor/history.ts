// The state of the editor: the workflow, what is selected, and the way back.
import type { WorkflowSpec } from '@adlc/contracts'
import { findNode, sameSpec } from '../../../../../../components/workflow/editor.ts'

export type Selection = { nodeId: string } | { source: string; target: string } | null

export interface EditorState {
  spec: WorkflowSpec
  selection: Selection
  past: WorkflowSpec[]
  /** What the latest change was about. Changes about the same thing are undone together, such as typing a word. */
  about: string | null
}

export type EditorAction =
  | { type: 'change'; spec: WorkflowSpec; about?: string; selection?: Selection }
  | { type: 'select'; selection: Selection }
  | { type: 'undo' }
  | { type: 'reset'; spec: WorkflowSpec }

const UNDO_STEPS = 100

export const startEditing = (spec: WorkflowSpec): EditorState => ({ spec, selection: null, past: [], about: null })

/** Nothing stays selected that is gone. */
function existing(spec: WorkflowSpec, selection: Selection): Selection {
  if (!selection) return null
  if ('nodeId' in selection) return findNode(spec, selection.nodeId) ? selection : null
  const { source, target } = selection
  return spec.edges.some((edge) => edge.source === source && edge.target === target) ? selection : null
}

export function edit(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'change': {
      const { spec, about = null, selection = state.selection } = action
      if (sameSpec(spec, state.spec)) return state
      const together = about !== null && about === state.about
      return {
        spec,
        selection: existing(spec, selection),
        past: together ? state.past : [...state.past, state.spec].slice(-UNDO_STEPS),
        about,
      }
    }
    case 'select':
      return { ...state, selection: existing(state.spec, action.selection), about: null }
    case 'undo': {
      const spec = state.past.at(-1)
      if (!spec) return state
      return { spec, selection: existing(spec, state.selection), past: state.past.slice(0, -1), about: null }
    }
    case 'reset':
      return startEditing(action.spec)
  }
}
