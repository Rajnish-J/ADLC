'use client'
// Makes or changes a workflow. The editor has its own state from when it opened, so nothing overwrites what someone
// is working on. Saving names the version it is based on, and the API refuses it when someone else was faster.
import { NODE_KINDS, WorkflowDetailSchema, type WorkflowDetail, type WorkflowSpec } from '@adlc/contracts'
import { Settings2, Undo2 } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { toast } from 'sonner'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../../../components/ui/dialog.tsx'
import { ScrollArea } from '../../../../../../components/ui/scroll-area.tsx'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '../../../../../../components/ui/sheet.tsx'
import {
  addNode,
  blankWorkflow,
  connect,
  copyOf,
  disconnect,
  fieldErrorsOf,
  moveNode,
  problemsOf,
  refusalOf,
  removeNode,
  sameSpec,
  startWith,
  toEditable,
} from '../../../../../../components/workflow/editor.ts'
import { KINDS } from '../../../../../../components/workflow/kinds.ts'
import { callApi } from '../../../../../../lib/callApi.ts'
import { cn } from '../../../../../../lib/utils.ts'
import { Part } from '../../stories/[number]/Part.tsx'
import { EditorCanvas } from './EditorCanvas.tsx'
import { edit, startEditing, type Selection } from './history.ts'
import { Inspector, titleOf, type Catalog } from './Inspector.tsx'
import { StartAgents } from './StartAgents.tsx'
import { useLeaveGuard } from '../../../../../../hooks/use-leave-guard.ts'

/** From here on the settings fit beside the canvas. The same as `lg:`. */
const WIDE = '(min-width: 64rem)'
function useWide(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = window.matchMedia(WIDE)
      media.addEventListener('change', listener)
      return () => media.removeEventListener('change', listener)
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  )
}

interface WorkflowEditorProps {
  projectKey: string
  catalog: Catalog
  /** The only harnesses the project allows. Empty when all are allowed. */
  allowedHarnesses?: readonly string[]
  /** The workflow to change. Without it, the editor makes a new one. */
  workflow?: Pick<WorkflowDetail, 'id' | 'version' | 'spec'>
}

const EVERY_HARNESS: readonly string[] = []

export function WorkflowEditor({
  projectKey,
  catalog,
  allowedHarnesses = EVERY_HARNESS,
  workflow,
}: WorkflowEditorProps) {
  const router = useRouter()
  const pages = `/projects/${projectKey}/workflow` as const
  const api = `/projects/${projectKey}/workflows` as const

  const [base, setBase] = useState(() => ({
    version: workflow?.version ?? 0,
    spec: workflow ? toEditable(workflow.spec) : blankWorkflow(),
  }))
  const [state, dispatch] = useReducer(edit, base.spec, startEditing)
  const { spec, selection } = state
  const [busy, setBusy] = useState(false)
  /** From sending a new workflow until its own page opens. Nothing can be typed then, because it would be lost. */
  const [creating, setCreating] = useState(false)
  const [tried, setTried] = useState(false)
  /** What someone else saved in the meantime. */
  const [theirs, setTheirs] = useState<WorkflowDetail | null>(null)
  const [leaving, setLeaving] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [reveal, setReveal] = useState<{ id: string } | null>(null)
  const wide = useWide()
  const canvas = useRef<HTMLElement>(null)

  const dirty = !sameSpec(spec, base.spec)
  useLeaveGuard(dirty, setLeaving)
  const problems = useMemo(
    () => problemsOf(spec, catalog.agents, allowedHarnesses),
    [spec, catalog.agents, allowedHarnesses],
  )
  const flagged = useMemo(() => new Set(problems.flatMap(({ nodeId }) => nodeId ?? [])), [problems])
  const allErrors = useMemo(() => fieldErrorsOf(spec), [spec])
  // An empty setting is not wrong yet while the person is still working.
  const errors = tried
    ? allErrors
    : allErrors.filter(({ field }) => !['targetId', 'name', 'question', 'variable'].includes(field))

  // What had the focus can be gone after a change. The canvas takes it then, so that its keys go on working.
  const focusCanvas = () => canvas.current?.focus({ preventScroll: true })
  const changed = spec !== base.spec
  useEffect(() => {
    if (changed && document.activeElement === document.body) focusCanvas()
  }, [spec, changed])

  const change = (next: WorkflowSpec, about?: string, selected?: Selection) =>
    dispatch({
      type: 'change',
      spec: next,
      ...(about !== undefined && { about }),
      ...(selected !== undefined && { selection: selected }),
    })
  const select = (next: Selection) => dispatch({ type: 'select', selection: next })

  function show(nodeId: string | null) {
    select(nodeId === null ? null : { nodeId })
    if (nodeId !== null) setReveal({ id: nodeId })
    setSettingsOpen(true)
  }

  function add(kind: (typeof NODE_KINDS)[number]) {
    const after = selection && 'nodeId' in selection ? selection.nodeId : null
    const added = addNode(spec, kind, after)
    change(added.spec, undefined, { nodeId: added.id })
    setReveal({ id: added.id })
  }

  function lead(source: string, target: string) {
    const refusal = refusalOf(spec, source, target)
    if (refusal) toast.error(refusal)
    else change(connect(spec, source, target))
  }

  function removeSelected() {
    if (!selection) return
    if ('nodeId' in selection) change(removeNode(spec, selection.nodeId))
    else change(disconnect(spec, selection.source, selection.target))
    setSettingsOpen(false)
    // At once, because the canvas takes a removed step away only after the effect.
    focusCanvas()
  }

  /** Saves a workflow of its own, and goes on with that one. */
  async function create(created: WorkflowSpec) {
    setCreating(true)
    const result = await callApi('POST', api, { body: { spec: created }, schema: WorkflowDetailSchema })
    if (result.problem !== undefined) {
      toast.error(result.problem)
      setCreating(false)
      return
    }
    toast.success('Workflow created')
    // Nothing is unsaved now, so the way is free.
    setBase({ version: result.data.version, spec })
    router.replace(`${pages}/${result.data.id}/edit`)
  }

  async function update(id: string) {
    const result = await callApi('PATCH', `${api}/${id}`, {
      body: { version: base.version, spec },
      schema: WorkflowDetailSchema,
    })
    if (result.problem === undefined) {
      toast.success('Workflow saved')
      setBase({ version: result.data.version, spec })
      return
    }
    const latest = result.refused ? await callApi('GET', `${api}/${id}`, { schema: WorkflowDetailSchema }) : null
    if (latest?.data && latest.data.version !== base.version) setTheirs(latest.data)
    else toast.error(result.problem)
  }

  async function save(asCopy = false) {
    setTried(true)
    const [first] = allErrors
    if (first) {
      toast.error('Some settings are not valid yet.')
      show(first.nodeId)
      return
    }
    setBusy(true)
    if (workflow && !asCopy) await update(workflow.id)
    else await create(asCopy ? copyOf(spec) : spec)
    setBusy(false)
  }

  function loadTheirs(latest: WorkflowDetail) {
    const next = toEditable(latest.spec)
    setBase({ version: latest.version, spec: next })
    dispatch({ type: 'reset', spec: next })
    setTheirs(null)
    setTried(false)
  }

  function close() {
    const page = workflow ? `${pages}/${workflow.id}` : pages
    if (dirty) setLeaving(page)
    else router.push(page)
  }

  function press(event: KeyboardEvent) {
    const typing = event.target instanceof HTMLElement && event.target.matches('input, textarea')
    if (typing || event.key !== 'z' || event.shiftKey || !(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    dispatch({ type: 'undo' })
    focusCanvas()
  }

  const inspector = (
    <Inspector
      spec={spec}
      selection={selection}
      catalog={catalog}
      errors={errors}
      onChange={(next, about) => change(next, about)}
      onRemove={removeSelected}
    />
  )
  const title = titleOf(spec, selection)
  // Only while the workflow has just its first steps, so that it never takes the place of somebody's work.
  const isBlank = !workflow && spec.nodes === base.spec.nodes
  return (
    <div className="space-y-4" inert={creating} onKeyDown={press}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 text-xl font-semibold tracking-tight break-words">{spec.name || 'Untitled workflow'}</h2>
        {workflow && (
          <Badge variant="outline" className="tabular-nums">
            version {base.version}
          </Badge>
        )}
        {dirty && <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-300">unsaved changes</Badge>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => show(null)}>
            <Settings2 aria-hidden /> Workflow settings
          </Button>
          <Button variant="outline" disabled={state.past.length === 0} onClick={() => dispatch({ type: 'undo' })}>
            <Undo2 aria-hidden /> Undo
          </Button>
          <Button variant="outline" onClick={close}>
            Close
          </Button>
          <Button disabled={busy || (workflow !== undefined && !dirty)} onClick={() => save()}>
            {busy || creating ? 'Saving...' : workflow ? 'Save' : 'Create workflow'}
          </Button>
        </div>
      </div>

      {theirs && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-3"
        >
          <p className="min-w-0 text-sm">
            Someone else saved version {theirs.version} since you opened this workflow. Your changes are still here.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => loadTheirs(theirs)}>
              Drop mine and load theirs
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => save(true)}>
              Save mine as a copy
            </Button>
          </div>
        </div>
      )}

      {isBlank && (
        <StartAgents
          agents={catalog.agents}
          onStart={(agents) => {
            change({ ...spec, ...startWith(agents) }, undefined, null)
            focusCanvas()
          }}
        />
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_20rem] 2xl:grid-cols-[10rem_minmax(0,1fr)_20rem]">
        <section
          aria-label="Add a step"
          className="flex gap-2 overflow-x-auto p-1 [scrollbar-width:none] lg:col-span-2 lg:flex-wrap 2xl:col-span-1 2xl:flex-col"
        >
          {NODE_KINDS.map((kind) => {
            const { name, icon: Icon, tile } = KINDS[kind]
            return (
              <Button
                key={kind}
                variant="outline"
                size="lg"
                aria-label={`Add ${name}`}
                className="justify-start pl-1.5"
                onClick={() => add(kind)}
              >
                <span className={cn('grid size-6 place-items-center rounded-md', tile)}>
                  <Icon aria-hidden />
                </span>
                {name}
              </Button>
            )
          })}
          <p className="text-xs text-muted-foreground max-2xl:hidden">
            A new step goes after the selected one and takes over its connection.
          </p>
        </section>
        <EditorCanvas
          ref={canvas}
          spec={spec}
          selection={selection}
          problems={flagged}
          reveal={reveal}
          onSelect={select}
          onOpen={() => setSettingsOpen(true)}
          onMove={(id, position, about) => change(moveNode(spec, id, position), about)}
          onConnect={lead}
          onDelete={removeSelected}
        />
        {wide ? (
          <section
            aria-label="Settings"
            className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10 max-lg:hidden"
          >
            <ScrollArea viewportClassName="max-h-[38rem]">
              <div className="space-y-4 p-4">
                <h3 className="text-base font-medium">{title}</h3>
                {inspector}
              </div>
            </ScrollArea>
          </section>
        ) : (
          <Sheet open={settingsOpen} onOpenChange={setSettingsOpen}>
            <SheetContent side="bottom" className="max-h-[85svh] gap-0 rounded-t-2xl">
              <SheetHeader>
                <SheetTitle>{title}</SheetTitle>
                <SheetDescription>Changes show on the canvas at once.</SheetDescription>
              </SheetHeader>
              <ScrollArea className="min-h-0 flex-1" viewportClassName="max-h-[65svh]">
                <div className="px-4 pt-1 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">{inspector}</div>
              </ScrollArea>
            </SheetContent>
          </Sheet>
        )}
      </div>

      <Part title="Before it can run" count={problems.length > 0 ? `${problems.length} to fix` : ''}>
        {problems.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No problems found. Conditions and values are read again when a run starts.
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">You can save the workflow and fix these later.</p>
            <ul className="space-y-1 text-sm">
              {problems.map(({ message, nodeId }) => (
                <li key={`${nodeId} ${message}`}>
                  {nodeId === null ? (
                    message
                  ) : (
                    <button
                      type="button"
                      className="cursor-pointer rounded-sm text-left break-words outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                      onClick={() => show(nodeId)}
                    >
                      {message}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Part>

      <Dialog open={leaving !== null} onOpenChange={(open) => !open && setLeaving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave without saving?</DialogTitle>
            <DialogDescription>Your changes to this workflow will be lost. This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Keep editing</Button>} />
            <Button variant="destructive" onClick={() => leaving !== null && router.push(leaving)}>
              Discard changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
