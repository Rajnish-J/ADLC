'use client'
// One file: reading it, editing it, and comparing the edit with the branch.
import {
  RepoDraftDiffSchema,
  RepoFileContentSchema,
  RepoFileDraftSchema,
  type ProjectRepository,
  type RepoDraftSummary,
} from '@adlc/contracts'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../../../components/ConfirmDialog.tsx'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Skeleton } from '../../../../../components/ui/skeleton.tsx'
import { useApiData } from '../../../../../hooks/use-api-data.ts'
import { callApi } from '../../../../../lib/callApi.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { codeHref, gitHubHref, isDirty, linesText, reasonNotShown, type CodeLocation, type Edit } from './code.ts'
import { CodeDiff, CodeEditor } from './CodeEditor.tsx'

interface FilePaneProps {
  projectKey: string
  branch: string
  path: string
  /** Changes when the files of the branch did. */
  version: string
  repository: Pick<ProjectRepository, 'owner' | 'name'>
  /** The lines to show, and the version of the file they are from. */
  lines: CodeLocation['lines']
  seen: CodeLocation['seen']
  changes: boolean
  mayEdit: boolean
  /** The person's saved draft of this file. */
  draft: RepoDraftSummary | undefined
  /** What the person typed. It is kept outside, so that it survives a look at another file. */
  edit: Edit | undefined
  /** With a function, the change is based on what is there at that moment. */
  onEdit: (change: (current: Edit | undefined) => Edit | undefined) => void
}

/** Give it the branch and path as its key. */
export function FilePane(props: FilePaneProps) {
  const { projectKey, branch, path, version, repository, lines, seen, changes, mayEdit, draft, edit, onEdit } = props
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const api = `/projects/${projectKey}/repository` as const
  const query = queryOf({ branch, path })
  const file = useApiData(`${api}/file${query}`, RepoFileContentSchema, version)
  const review = useApiData(
    draft ? `${api}/draft${query}` : null,
    RepoDraftDiffSchema,
    `${draft?.updatedAt} ${draft?.conflictBlobSha}`,
  )
  // A draft outlives its file, so then only the draft has to be there.
  const saved = draft && review.data
  const waiting = draft ? !review.data && !review.problem : !file.data && !file.problem
  const content = file.data?.content ?? null
  const start: Edit | null = saved
    ? { baseBlobSha: saved.draft.baseBlobSha, text: saved.draft.content, savedText: saved.draft.content }
    : content !== null && file.data?.blobSha
      ? { baseBlobSha: file.data.blobSha, text: content, savedText: content }
      : null
  const shown = edit ?? start
  const editing = mayEdit && (edit !== undefined || draft !== undefined)
  const dirty = isDirty(edit)
  const conflict = draft?.conflictBlobSha != null

  async function save(baseBlobSha?: string) {
    if (!shown || busy) return
    const { text } = shown
    setBusy(true)
    const result = await callApi('PUT', `${api}/drafts`, {
      body: { branch, path, baseBlobSha: baseBlobSha ?? shown.baseBlobSha, content: text },
      schema: RepoFileDraftSchema,
    })
    setBusy(false)
    if (result.problem !== undefined) {
      toast.error(result.problem)
      return
    }
    // The person may have gone on typing.
    onEdit((current) => ({
      baseBlobSha: result.data.baseBlobSha,
      text: current?.text ?? text,
      savedText: text,
    }))
    if (result.data.conflictBlobSha) toast.warning('Draft saved. The file has changed on the branch in the meantime.')
    else toast.success('Draft saved')
    router.refresh()
  }

  async function discard() {
    if (draft) {
      setBusy(true)
      const result = await callApi('DELETE', `${api}/drafts${query}`)
      setBusy(false)
      if (result.problem !== undefined) {
        toast.error(result.problem)
        router.refresh()
        return
      }
      toast.success('Changes discarded')
    }
    onEdit(() => undefined)
    router.replace(codeHref(projectKey, { branch, path }), { scroll: false })
    router.refresh()
  }

  const here = { branch, path }
  const problem = (draft && review.problem) || (!shown && file.problem)
  const reason = reasonNotShown(file.data?.status ?? null)
  const currentSha = file.data?.blobSha
  // Not known while the file is loading, or when it could not be read.
  const moved = seen !== null && file.data !== undefined && currentSha !== seen.blob
  return (
    <section aria-label={path} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="lg:hidden"
          nativeButton={false}
          render={<Link href={codeHref(projectKey, { branch })} />}
        >
          <ArrowLeft aria-hidden /> Files
        </Button>
        <h2 className="min-w-0 font-mono text-sm font-medium break-all">{path}</h2>
        {dirty ? (
          <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-300">unsaved changes</Badge>
        ) : (
          draft && <Badge className="bg-sky-500/15 text-sky-600 dark:text-sky-300">draft saved</Badge>
        )}
        {conflict && <Badge variant="destructive">conflict</Badge>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {editing && (
            <PillLinks
              label="View"
              links={[
                { label: 'Edit', href: codeHref(projectKey, here), current: !changes },
                { label: 'Changes', href: codeHref(projectKey, { ...here, changes: true }), current: changes },
              ]}
            />
          )}
          {editing && (dirty || draft) && (
            <ConfirmDialog
              trigger={
                <Button variant="outline" disabled={busy}>
                  Discard
                </Button>
              }
              title={`Discard your changes to ${path}?`}
              description="The file goes back to what is on the branch. This cannot be undone."
              confirm="Discard changes"
              onConfirm={discard}
            />
          )}
          {editing && !dirty && !draft && (
            <Button variant="outline" onClick={() => onEdit(() => undefined)}>
              Stop editing
            </Button>
          )}
          {editing && (
            <Button disabled={busy || !dirty} onClick={() => save()}>
              {busy ? 'Saving...' : 'Save draft'}
            </Button>
          )}
          {!editing && mayEdit && start && <Button onClick={() => onEdit(() => start)}>Edit</Button>}
        </div>
      </div>

      {seen && (moved || (problem && !waiting)) && (
        <p role="status" className="rounded-xl bg-sky-500/15 px-4 py-3 text-sm">
          {moved
            ? 'This file has changed since this link was made.'
            : 'This file may have changed since this link was made.'}{' '}
          {lines && `Lines ${linesText(lines)} may be somewhere else now.`}{' '}
          <a
            href={gitHubHref(repository, seen.commit, path, lines)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 underline underline-offset-4"
          >
            See it as it was <ExternalLink aria-hidden className="size-3.5" />
            <span className="sr-only">(on GitHub, in a new tab)</span>
          </a>
        </p>
      )}

      {conflict && saved && (
        <div role="alert" className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-3 text-sm">
          <p>
            {saved.current === null
              ? 'This file is no longer on the branch, so your draft cannot be committed. Copy what you need and discard it.'
              : 'This file has changed on the branch since you started. Changes compares your text with the one that is there now.'}
          </p>
          {saved.current !== null && currentSha && (
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm" disabled={busy}>
                  Keep my text
                </Button>
              }
              title="Keep your text?"
              description="Your draft then starts from the version that is on the branch now. Committing it replaces what others changed in this file, so check Changes first."
              confirm="Keep my text"
              onConfirm={() => save(currentSha)}
            />
          )}
        </div>
      )}

      {problem ? (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{problem}</p>
          <Button variant="outline" size="sm" onClick={draft ? review.retry : file.retry}>
            Try again
          </Button>
        </div>
      ) : waiting && !shown ? (
        <div role="status" aria-busy>
          <span className="sr-only">Loading the file</span>
          <Skeleton className="h-80 w-full" />
        </div>
      ) : shown === null ? (
        <p className="rounded-xl border border-dashed bg-card/60 px-4 py-12 text-center text-sm text-muted-foreground">
          {reason ?? 'The content of this file is not here.'} Open it on GitHub to see it.
        </p>
      ) : changes && editing ? (
        <CodeDiff
          path={path}
          before={saved ? (conflict ? (saved.current ?? '') : saved.base) : (content ?? '')}
          after={shown.text}
        />
      ) : (
        <CodeEditor
          path={path}
          value={shown.text}
          readOnly={!editing}
          // In a draft or an old link, they would be other lines.
          lines={editing || moved ? null : lines}
          onChange={(text) =>
            onEdit((current) => {
              const from = current ?? start
              return from ? { ...from, text } : undefined
            })
          }
          onSave={() => dirty && void save()}
        />
      )}
    </section>
  )
}
