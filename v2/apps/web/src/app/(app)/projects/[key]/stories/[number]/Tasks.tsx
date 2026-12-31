'use client'
// The tasks of a story. Whoever may edit the story may change them.
import { TASK_STATUSES, type StoryTask, type TaskStatus, type User } from '@adlc/contracts'
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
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
  PHONE_SHEET,
} from '../../../../../../components/ui/dialog.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../../../../components/ui/dropdown-menu.tsx'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../../../../components/ui/select.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { words } from '../../../../../../lib/format.ts'
import { Part } from './Part.tsx'
import { PersonSelect } from './PersonSelect.tsx'

const STATUSES = TASK_STATUSES.map((value) => ({ value, label: value === 'todo' ? 'to do' : words(value) }))
const labelOf = (status: TaskStatus) => STATUSES.find(({ value }) => value === status)!.label

interface TasksProps {
  /** The address of the story at the API. */
  path: `/${string}`
  tasks: StoryTask[]
  /** The members of the project. */
  people: User[]
  canEdit: boolean
}

export function Tasks({ path, tasks, people, canEdit }: TasksProps) {
  const [open, setOpen] = useState<{ task: StoryTask; as: 'edit' | 'delete' } | null>(null)
  const { busy, run } = useApiAction()
  const done = tasks.filter(({ status }) => status === 'done').length
  const close = () => setOpen(null)

  return (
    <Part title="Tasks" {...(tasks.length > 0 && { count: `${done} of ${tasks.length} done` })}>
      {tasks.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tasks yet.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-md border">
          {tasks.map((task) => (
            <li key={task.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-sm font-medium break-words">{task.title}</p>
                {task.description && (
                  <p className="text-xs break-words whitespace-pre-wrap text-muted-foreground">{task.description}</p>
                )}
                <p className="text-xs text-muted-foreground">{task.assignee?.displayName ?? 'unassigned'}</p>
              </div>
              {canEdit ? (
                <div className="flex items-center gap-1">
                  <Select
                    items={STATUSES}
                    value={task.status}
                    disabled={busy}
                    onValueChange={(status) =>
                      status &&
                      run({
                        method: 'PATCH',
                        path: `${path}/tasks/${task.number}`,
                        body: { version: task.version, status },
                      })
                    }
                  >
                    <SelectTrigger size="sm" aria-label={`Status of ${task.title}`} className="w-32">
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
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${task.title}`} title="Actions">
                          <MoreHorizontal aria-hidden />
                        </Button>
                      }
                    />
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => setOpen({ task, as: 'edit' })}>
                        <Pencil aria-hidden /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onClick={() => setOpen({ task, as: 'delete' })}>
                        <Trash2 aria-hidden /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ) : (
                <Badge variant="secondary">{labelOf(task.status)}</Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && <AddTask path={path} />}
      <Dialog open={open?.as === 'edit'} onOpenChange={(next) => !next && close()}>
        <DialogContent className={`sm:max-w-md ${PHONE_SHEET}`}>
          <DialogHeader>
            <DialogTitle>Edit task</DialogTitle>
            <DialogDescription>A task is one part of the story.</DialogDescription>
          </DialogHeader>
          {open && <TaskForm path={path} task={open.task} people={people} onDone={close} />}
        </DialogContent>
      </Dialog>
      <Dialog open={open?.as === 'delete'} onOpenChange={(next) => !next && close()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete &quot;{open?.task.title}&quot;?</DialogTitle>
            <DialogDescription>Only this task is removed. This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                open &&
                run({
                  method: 'DELETE',
                  path: `${path}/tasks/${open.task.number}`,
                  success: 'Task deleted',
                  onSuccess: close,
                })
              }
            >
              Delete task
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Part>
  )
}

function AddTask({ path }: { path: `/${string}` }) {
  const { busy, run } = useApiAction()
  const [title, setTitle] = useState('')
  const add = (event: FormEvent) => {
    event.preventDefault()
    run({ method: 'POST', path: `${path}/tasks`, body: { title }, onSuccess: () => setTitle('') })
  }
  return (
    <form onSubmit={add} className="flex gap-2">
      <Input
        aria-label="New task"
        placeholder="Add a task"
        required
        // A title of spaces only is refused too.
        pattern=".*\S.*"
        title="Say what to do"
        maxLength={200}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Button type="submit" variant="outline" disabled={busy}>
        {busy ? 'Adding...' : 'Add'}
      </Button>
    </form>
  )
}

interface TaskFormProps {
  path: `/${string}`
  task: StoryTask
  people: User[]
  onDone: () => void
}

function TaskForm({ path, task, people, onDone }: TaskFormProps) {
  const { busy, run } = useApiAction()
  const [assignee, setAssignee] = useState(task.assignee)
  const [notice, setNotice] = useState<string | null>(null)

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setNotice(null)
    run({
      method: 'PATCH',
      path: `${path}/tasks/${task.number}`,
      body: {
        version: task.version,
        title: data.get('title'),
        description: data.get('description'),
        assigneeId: assignee?.id ?? null,
      },
      success: 'Task updated',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="task-title">
          Title <span className="text-destructive">*</span>
        </Label>
        <Input
          id="task-title"
          name="title"
          required
          pattern=".*\S.*"
          title="Say what to do"
          maxLength={200}
          defaultValue={task.title}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="task-description">Description</Label>
        <Textarea id="task-description" name="description" maxLength={10_000} defaultValue={task.description} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="task-assignee">Assignee</Label>
        <PersonSelect
          id="task-assignee"
          people={people}
          value={assignee}
          onChange={(id) => setAssignee([...people, task.assignee].find((person) => person?.id === id) ?? null)}
        />
      </div>
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      <DialogFooter className="max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
        <DialogClose render={<Button variant="outline">Cancel</Button>} />
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving...' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  )
}
