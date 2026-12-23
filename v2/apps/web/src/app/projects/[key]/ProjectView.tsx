'use client'
// A project's name and description. Only someone who may change them gets the form.
import type { Actor, Project } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useState, type FormEvent } from 'react'
import { Can } from '../../../components/Can.tsx'

const FAILED = 'That did not work. Try again.'

export function ProjectView({ project, actor }: { project: Project; actor: Actor }) {
  const router = useRouter()
  const [notice, setNotice] = useState<{ role: 'alert' | 'status'; message: string } | null>(null)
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
        setNotice({ role: 'status', message: 'Saved.' })
        router.refresh()
      } else {
        const body = (await response.json().catch(() => null)) as { message?: string } | null
        setNotice({ role: 'alert', message: body?.message ?? FAILED })
      }
    } catch {
      setNotice({ role: 'alert', message: FAILED })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1>
        {project.name} ({project.key})
      </h1>
      <Can actor={actor} permission="project.update" fallback={<p>{project.description}</p>}>
        <form onSubmit={save}>
          <label>
            Name <input name="name" required maxLength={200} defaultValue={project.name} />
          </label>
          <label>
            Description <textarea name="description" maxLength={10_000} defaultValue={project.description} />
          </label>
          <button type="submit" disabled={busy}>
            Save
          </button>
        </form>
      </Can>
      {notice && <p role={notice.role}>{notice.message}</p>}
    </>
  )
}
