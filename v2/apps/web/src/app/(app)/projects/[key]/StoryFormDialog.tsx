'use client'
// Creates or edits a story. The form has its own state from when it opened, so a live refresh never changes it.
import { STORY_PRIORITIES, StorySchema, type Actor, type Story } from '@adlc/contracts'
import { Plus, X } from 'lucide-react'
import { useId, useState, type FormEvent, type ReactElement, type ReactNode } from 'react'
import { DatePicker } from '../../../../components/DatePicker.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../components/ui/checkbox.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  PHONE_SHEET,
} from '../../../../components/ui/dialog.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { Label } from '../../../../components/ui/label.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../../components/ui/select.tsx'
import { Textarea } from '../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { mayRedefine, toCreateInput, toUpdateInput, valuesOf, type StoryFormValues } from './storyForm.ts'

const PRIORITIES = STORY_PRIORITIES.map((value) => ({ value, label: value }))
const STATUSES = [
  { value: 'draft', label: 'draft' },
  { value: 'ready', label: 'ready' },
] as const

interface FormProps {
  projectKey: string
  actor: Actor
  /** The story to edit. Without it the form makes a new one. */
  story?: Story
  /** Where a new story starts. */
  status?: 'draft' | 'ready'
  onDone?: () => void
}

export function NewStoryDialog({
  children,
  ...form
}: Omit<FormProps, 'story' | 'onDone'> & { children?: ReactElement }) {
  const trigger = children ?? (
    <Button>
      <Plus aria-hidden /> New story
    </Button>
  )
  return (
    <StoryDialog trigger={trigger} title="New story" description="Say what is needed, and how to tell it is done.">
      {(close) => <StoryForm {...form} onDone={close} />}
    </StoryDialog>
  )
}

export function EditStoryDialog(form: Omit<FormProps, 'status' | 'onDone'> & { story: Story }) {
  return (
    <StoryDialog
      trigger={<Button variant="outline">Edit</Button>}
      title={`Edit ${form.story.key}`}
      description="Everyone in the project sees the change at once."
    >
      {(close) => <StoryForm {...form} onDone={close} />}
    </StoryDialog>
  )
}

interface StoryDialogProps {
  trigger: ReactElement
  title: string
  description: string
  children: (close: () => void) => ReactNode
}

/** The form exists only while the dialog is open, so it always starts from the latest story. */
function StoryDialog({ trigger, title, description, children }: StoryDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent className={`max-h-[92svh] overflow-y-auto sm:max-w-lg ${PHONE_SHEET}`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  )
}

export function StoryForm({ projectKey, actor, story, status, onDone }: FormProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  // The story as it was when the form opened: the API refuses the edit if someone changed it since.
  const [base] = useState(story)
  const [values, setValues] = useState(() => valuesOf(story ?? null, status))
  const [touched, setTouched] = useState<Partial<Record<keyof StoryFormValues, boolean>>>({})
  const [notice, setNotice] = useState<string | null>(null)

  const result = base ? toUpdateInput(values, base.version, actor) : toCreateInput(values)
  const locked = base !== undefined && !mayRedefine(actor)
  const set = (change: Partial<StoryFormValues>) => setValues((current) => ({ ...current, ...change }))
  const touch = (field: keyof StoryFormValues) => setTouched((current) => ({ ...current, [field]: true }))
  const errorOf = (field: keyof StoryFormValues) => (touched[field] ? result.errors?.[field] : undefined)
  /** Ties a control to its label and its error. */
  const control = (field: keyof StoryFormValues) => ({
    id: `${id}-${field}`,
    'aria-invalid': errorOf(field) !== undefined,
    'aria-describedby': errorOf(field) ? `${id}-${field}-error` : undefined,
  })
  const error = (field: keyof StoryFormValues) =>
    errorOf(field) && (
      <p id={`${id}-${field}-error`} role="alert" className="text-xs text-destructive">
        {errorOf(field)}
      </p>
    )

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    if (result.errors) {
      setTouched(Object.fromEntries(Object.keys(values).map((field) => [field, true])))
      const first = Object.keys(values).find((field) => field in result.errors)
      document.getElementById(`${id}-${first}`)?.focus()
      return
    }
    run({
      method: base ? 'PATCH' : 'POST',
      path: base ? `/projects/${projectKey}/stories/${base.number}` : `/projects/${projectKey}/stories`,
      body: result.input,
      schema: StorySchema,
      success: ({ key }) => (base ? `${key} updated` : `${key} created`),
      onProblem: setNotice,
      ...(onDone && { onSuccess: onDone }),
    })
  }

  const criteria = values.acceptanceCriteria
  const setCriterion = (criterionId: string, text: string) =>
    set({ acceptanceCriteria: criteria.map((one) => (one.id === criterionId ? { ...one, text } : one)) })

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {locked && (
        <p role="status" className="rounded-lg bg-sky-500/15 px-3 py-2 text-xs">
          Only a lead or owner can change the title, priority, due date and acceptance criteria.
        </p>
      )}
      <div className="space-y-2">
        <Label htmlFor={`${id}-title`}>
          Title <span className="text-destructive">*</span>
        </Label>
        <Input
          {...control('title')}
          required
          disabled={locked}
          value={values.title}
          onChange={(event) => set({ title: event.target.value })}
          onBlur={() => touch('title')}
        />
        {error('title')}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-description`}>Description</Label>
        <Textarea
          {...control('description')}
          value={values.description}
          onChange={(event) => set({ description: event.target.value })}
          onBlur={() => touch('description')}
        />
        {error('description')}
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm leading-none font-medium">Acceptance criteria</legend>
        {criteria.map((criterion, index) => (
          <div key={criterion.id} className="flex items-center gap-1">
            <Input
              aria-label={`Criterion ${index + 1}`}
              // A new row is there to be typed in.
              autoFocus={criterion.text === '' && !locked}
              disabled={locked}
              value={criterion.text}
              onChange={(event) => setCriterion(criterion.id, event.target.value)}
              onBlur={() => touch('acceptanceCriteria')}
            />
            {!locked && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove criterion ${index + 1}`}
                title="Remove"
                onClick={() => set({ acceptanceCriteria: criteria.filter(({ id }) => id !== criterion.id) })}
              >
                <X aria-hidden />
              </Button>
            )}
          </div>
        ))}
        {!locked && (
          <Button
            {...control('acceptanceCriteria')}
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              set({ acceptanceCriteria: [...criteria, { id: crypto.randomUUID(), text: '', met: false }] })
            }
          >
            <Plus aria-hidden /> Add criterion
          </Button>
        )}
        {error('acceptanceCriteria')}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-priority`}>Priority</Label>
          <Select
            items={PRIORITIES}
            value={values.priority}
            disabled={locked}
            onValueChange={(priority) => priority && set({ priority })}
          >
            <SelectTrigger id={`${id}-priority`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PRIORITIES.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-dueDate`}>Due date</Label>
          <DatePicker
            id={`${id}-dueDate`}
            label="Due date"
            value={values.dueDate}
            onChange={(dueDate) => set({ dueDate })}
            disabled={locked}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-labels`}>Labels</Label>
          <Input
            {...control('labels')}
            placeholder="api, needs-design"
            value={values.labels}
            onChange={(event) => set({ labels: event.target.value })}
            onBlur={() => touch('labels')}
          />
          {error('labels') || <p className="text-xs text-muted-foreground">Separate them with commas.</p>}
        </div>
        {!base && (
          <div className="space-y-2">
            <Label htmlFor={`${id}-status`}>Status</Label>
            <Select items={STATUSES} value={values.status} onValueChange={(next) => next && set({ status: next })}>
              <SelectTrigger id={`${id}-status`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUSES.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {base && (
        <div className="space-y-2">
          <Label>
            <Checkbox checked={values.isBlocked} onCheckedChange={(isBlocked) => set({ isBlocked })} /> Blocked
          </Label>
          {values.isBlocked && (
            <>
              <Input
                {...control('blockedReason')}
                aria-label="Why it is blocked"
                placeholder="What is it waiting for?"
                value={values.blockedReason}
                onChange={(event) => set({ blockedReason: event.target.value })}
                onBlur={() => touch('blockedReason')}
              />
              {error('blockedReason')}
            </>
          )}
        </div>
      )}
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      <DialogFooter className="max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
        <DialogClose render={<Button variant="outline">Cancel</Button>} />
        <Button type="submit" disabled={busy}>
          {base ? (busy ? 'Saving...' : 'Save') : busy ? 'Creating story...' : 'Create story'}
        </Button>
      </DialogFooter>
    </form>
  )
}
