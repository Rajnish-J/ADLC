'use client'
// Archives the project, after its key is typed. Nothing in the app brings it back.
import type { Actor, Project } from '@adlc/contracts'
import { Archive } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useState, type FormEvent } from 'react'
import { Can } from '../../../../../components/Can.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../../components/ui/card.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '../../../../../components/ui/dialog.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'

export function ArchiveProject({ project, actor }: { project: Project; actor: Actor }) {
  const router = useRouter()
  const { busy, run } = useApiAction()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const confirmed = typed.trim().toUpperCase() === project.key

  function toggle(next: boolean) {
    setOpen(next)
    setTyped('')
    setNotice(null)
  }

  function archive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!confirmed) return
    setNotice(null)
    run({
      method: 'POST',
      path: `/projects/${project.key}/archive`,
      success: 'Project archived',
      onSuccess: () => router.push('/projects'),
      onProblem: setNotice,
    })
  }

  return (
    <Can actor={actor} permission="project.update">
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>
            <h2>Archive project</h2>
          </CardTitle>
          <CardDescription>
            Hides the project from everyone, you included. Nothing in it is deleted, but it cannot be restored from the
            app.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Dialog open={open} onOpenChange={toggle}>
            <DialogTrigger
              render={
                <Button variant="destructive">
                  <Archive aria-hidden /> Archive project
                </Button>
              }
            />
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Archive {project.name}?</DialogTitle>
                <DialogDescription>
                  Everyone loses access to its stories, workflows, code and memory. It cannot be restored from the app,
                  and its key stays taken.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={archive} className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="archive-key">Type {project.key} to confirm</Label>
                  <Input
                    id="archive-key"
                    value={typed}
                    autoComplete="off"
                    onChange={(event) => setTyped(event.target.value)}
                  />
                </div>
                {notice && (
                  <p role="alert" className="text-sm text-destructive">
                    {notice}
                  </p>
                )}
                <DialogFooter>
                  <DialogClose render={<Button variant="outline">Cancel</Button>} />
                  <Button type="submit" variant="destructive" disabled={busy || !confirmed}>
                    {busy ? 'Archiving...' : 'Archive'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
    </Can>
  )
}
