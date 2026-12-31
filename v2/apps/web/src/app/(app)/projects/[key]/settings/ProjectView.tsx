'use client'
// A project's key, name and description. Only someone who may change the last two gets the form.
import type { Actor, Project } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Can } from '../../../../../components/Can.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Card, CardContent } from '../../../../../components/ui/card.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'

const FAILED = 'That did not work. Try again.'

export function ProjectView({ project, actor }: { project: Project; actor: Actor }) {
  const router = useRouter()
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setNotice(null)
    try {
      const response = await fetch(`/api/v1/projects/${project.key}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: data.get('name'), description: data.get('description') }),
      })
      if (response.ok) {
        toast.success('Project updated')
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
    <Card className="max-w-2xl">
      <CardContent className="space-y-4">
        <dl className="space-y-1">
          <dt className="text-sm font-medium">Key</dt>
          <dd className="font-mono">{project.key}</dd>
          <dd className="text-xs text-muted-foreground">
            It cannot be changed, because the names of stories and the addresses of pages are made from it.
          </dd>
        </dl>
        <Can actor={actor} permission="project.update" fallback={<p>{project.description}</p>}>
          <form onSubmit={save}>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="project-name">
                  Name <span className="text-destructive">*</span>
                </Label>
                <Input id="project-name" name="name" required maxLength={200} defaultValue={project.name} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="project-description">Description</Label>
                <Textarea
                  id="project-description"
                  name="description"
                  maxLength={10_000}
                  defaultValue={project.description}
                />
              </div>
              {notice && (
                <p role="alert" className="text-sm text-destructive">
                  {notice}
                </p>
              )}
              <div className="flex justify-end">
                <Button type="submit" disabled={busy}>
                  {busy ? 'Saving...' : 'Save'}
                </Button>
              </div>
            </div>
          </form>
        </Can>
      </CardContent>
    </Card>
  )
}
