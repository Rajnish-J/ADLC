'use client'
// Creates a project and opens it. On phones the dialog is a sheet at the bottom.
import { ProjectDetailsSchema } from '@adlc/contracts'
import { Plus } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../components/ui/button.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../../components/ui/dialog.tsx'
import { Input } from '../../../components/ui/input.tsx'
import { Label } from '../../../components/ui/label.tsx'
import { Textarea } from '../../../components/ui/textarea.tsx'

const FAILED = 'That did not work. Try again.'
const PHONE_SHEET =
  'max-md:top-auto max-md:bottom-0 max-md:max-h-[92svh] max-md:max-w-full max-md:translate-y-0 max-md:overflow-y-auto max-md:rounded-b-none max-md:rounded-t-2xl'

export function CreateProjectDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const key = String(data.get('key')).trim()
    setBusy(true)
    setNotice(null)
    try {
      const response = await fetch('/api/v1/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // Without a key the API makes one from the name.
        body: JSON.stringify({ name: data.get('name'), description: data.get('description'), ...(key && { key }) }),
      })
      if (response.ok) {
        const { project } = ProjectDetailsSchema.parse(await response.json())
        toast.success('Project created')
        setOpen(false)
        router.push(`/projects/${project.key}`)
        // The list and the dashboard now have one more.
        router.refresh()
      } else {
        const body = (await response.json().catch(() => null)) as { message?: string } | null
        setNotice(body?.message ?? FAILED)
      }
    } catch {
      setNotice(FAILED)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setNotice(null)
      }}
    >
      <DialogTrigger
        render={
          <Button>
            <Plus aria-hidden /> New project
          </Button>
        }
      />
      <DialogContent className={`sm:max-w-md ${PHONE_SHEET}`}>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            A project holds the stories, workflows and members of one piece of work.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={create} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-project-name">
              Name <span className="text-destructive">*</span>
            </Label>
            <Input id="new-project-name" name="name" required maxLength={200} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-project-key">
              Key <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="new-project-key"
              name="key"
              className="uppercase"
              pattern="\s*[A-Za-z][A-Za-z0-9]{1,9}\s*"
              title="2 to 10 letters or digits, starting with a letter"
              aria-describedby="new-project-key-hint"
            />
            <p id="new-project-key-hint" className="text-xs text-muted-foreground">
              2 to 10 letters or digits. Story names start with it, for example DEMO-42. Made from the name when empty.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-project-description">
              Description <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Textarea id="new-project-description" name="description" maxLength={10_000} />
          </div>
          {notice && (
            <p role="alert" className="text-sm text-destructive">
              {notice}
            </p>
          )}
          <DialogFooter className="max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button type="submit" disabled={busy}>
              {busy ? 'Creating project...' : 'Create project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
