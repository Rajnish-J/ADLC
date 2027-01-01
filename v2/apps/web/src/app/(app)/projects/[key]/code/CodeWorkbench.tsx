'use client'
// The code of one repository: the branch, its files, the open file, and what the person has changed.
import type { CommitResult, ProjectRepository, RepoDraftSummary } from '@adlc/contracts'
import { ExternalLink, FileCode } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useEffect, useState } from 'react'
import { ConfirmDialog } from '../../../../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { SearchSelect } from '../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { ScrollArea } from '../../../../../components/ui/scroll-area.tsx'
import { useLeaveGuard } from '../../../../../hooks/use-leave-guard.ts'
import { callApi } from '../../../../../lib/callApi.ts'
import { minute } from '../../../../../lib/format.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { cn } from '../../../../../lib/utils.ts'
import {
  branchToShow,
  codeHref,
  editKey,
  hasUnsaved,
  loadFailure,
  withoutSaved,
  type Branch,
  type CodeControls,
  type CodeLocation,
  type Edits,
  type Sync,
} from './code.ts'
import { CommitDialog } from './CommitDialog.tsx'
import { DownloadButton } from './DownloadButton.tsx'
import { FilePane } from './FilePane.tsx'
import { FileTree } from './FileTree.tsx'
import { NewBranchDialog } from './NewBranchDialog.tsx'

const loadBranch = (projectKey: string, branch: string) =>
  callApi('POST', `/projects/${projectKey}/repository/branches/index${queryOf({ branch })}`)

interface CodeWorkbenchProps {
  projectKey: string
  repository: ProjectRepository
  controls: CodeControls
  branches: Branch[]
  syncs: Sync[]
  /** The person's own, of every branch. */
  drafts: RepoDraftSummary[]
  location: CodeLocation
}

export function CodeWorkbench(props: CodeWorkbenchProps) {
  const { projectKey, repository, controls, branches, syncs, drafts, location } = props
  const router = useRouter()
  const [edits, setEdits] = useState<Edits>({})
  const [committed, setCommitted] = useState<CommitResult | null>(null)
  const [leaving, setLeaving] = useState<string | null>(null)
  useLeaveGuard(hasUnsaved(edits), setLeaving)

  const branch = branchToShow(branches, location.branch, repository.defaultBranch)
  const name = branch?.name
  // Asks for the files of a branch nobody has opened, and for new ones when the branch has moved on.
  const mayLoad = controls.edit && name !== undefined
  useEffect(() => {
    if (mayLoad) void loadBranch(projectKey, name)
  }, [mayLoad, projectKey, name])

  if (!branch) {
    if (branches.length > 0) {
      return (
        <EmptyState icon={FileCode} title="No such branch">
          The branch {location.branch} is not here. It may be deleted, or newer than the last sync.{' '}
          <a href={codeHref(projectKey, {})} className="underline underline-offset-4">
            Open the default branch
          </a>
        </EmptyState>
      )
    }
    return (
      <EmptyState icon={FileCode} title={repository.status === 'failed' ? 'No code yet' : 'Copying the code'}>
        {repository.status === 'failed'
          ? 'The repository could not be read. Fix what is wrong and sync again.'
          : 'The files show up here when the first sync is done.'}
      </EmptyState>
    )
  }

  const { path, changes, lines, seen } = location
  const ofBranch = drafts.filter((draft) => draft.branch === branch.name)
  const version = `${branch.remoteSha} ${branch.indexedAt}`
  const returnTo = codeHref(projectKey, { branch: branch.name, path })
  const failure = loadFailure(syncs, branch.name)
  const items = branches.map((one) => ({ value: one.name, label: one.isDefault ? `${one.name} (default)` : one.name }))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-2 sm:w-72">
          <Label htmlFor="branch">Branch</Label>
          <SearchSelect
            id="branch"
            what="branch"
            items={items}
            value={items.find(({ value }) => value === branch.name) ?? null}
            onChange={(item) => {
              if (item && item.value !== branch.name) router.push(codeHref(projectKey, { branch: item.value }))
            }}
            placeholder="Search by name"
            empty="No branch found. Sync to see new ones."
          />
        </div>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <DownloadButton key={branch.name} projectKey={projectKey} branch={branch.name} />
          {controls.edit && (
            <>
              <NewBranchDialog
                projectKey={projectKey}
                from={branch.name}
                returnTo={returnTo}
                onCreated={(created) => {
                  router.push(codeHref(projectKey, { branch: created, path }))
                  router.refresh()
                }}
              />
              <CommitDialog
                projectKey={projectKey}
                branch={branch.name}
                drafts={ofBranch}
                edits={edits}
                returnTo={returnTo}
                onCommitted={(result) => {
                  setCommitted(result)
                  setEdits((current) => withoutSaved(current, result.branch, result.paths))
                  router.replace(codeHref(projectKey, { branch: branch.name, path }), { scroll: false })
                  router.refresh()
                }}
              />
            </>
          )}
        </div>
      </div>
      {branch.commitMessage && (
        <p className="truncate text-xs text-muted-foreground tabular-nums">
          {branch.remoteSha.slice(0, 7)} {branch.commitMessage}
          {branch.committedAt && `, ${minute(branch.committedAt)}`}
        </p>
      )}
      {committed && (
        <p role="status" className="rounded-lg bg-emerald-500/15 px-4 py-3 text-sm">
          Committed {committed.paths.length === 1 ? '1 file' : `${committed.paths.length} files`} to {committed.branch}:{' '}
          <a
            href={committed.webUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono underline underline-offset-4"
          >
            {committed.sha.slice(0, 7)} <ExternalLink aria-hidden className="size-3.5" />
            <span className="sr-only">(on GitHub, in a new tab)</span>
          </a>
        </p>
      )}

      {branch.indexedAt === null ? (
        <EmptyState icon={FileCode} title={failure ? 'The files could not be loaded' : 'The files are not here yet'}>
          {failure ??
            (controls.edit
              ? 'This is the first time someone opens this branch. Its files are being copied and show up here on their own.'
              : 'Nobody has opened this branch yet. Someone who may edit the code has to open it first.')}
          {failure && controls.edit && (
            <Button
              variant="outline"
              size="sm"
              className="mx-auto mt-3 flex"
              onClick={async () => {
                await loadBranch(projectKey, branch.name)
                router.refresh()
              }}
            >
              Try again
            </Button>
          )}
        </EmptyState>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
          {/* On a phone, the tree makes room for the file. */}
          <div className={cn('rounded-xl bg-card p-2 ring-1 ring-foreground/10', path && 'max-lg:hidden')}>
            <ScrollArea viewportClassName="max-h-[calc(100svh-20rem)] min-h-40">
              <FileTree
                key={branch.name}
                projectKey={projectKey}
                branch={branch.name}
                version={version}
                path={path}
                drafts={ofBranch}
                edits={edits}
              />
            </ScrollArea>
          </div>
          {path ? (
            <FilePane
              key={editKey(branch.name, path)}
              projectKey={projectKey}
              branch={branch.name}
              path={path}
              version={version}
              repository={repository}
              lines={lines}
              seen={seen}
              changes={changes}
              mayEdit={controls.edit}
              draft={ofBranch.find((draft) => draft.path === path)}
              edit={edits[editKey(branch.name, path)]}
              onEdit={(change) =>
                setEdits(({ [editKey(branch.name, path)]: current, ...rest }) => {
                  const next = change(current)
                  return next ? { ...rest, [editKey(branch.name, path)]: next } : rest
                })
              }
            />
          ) : (
            <div className="max-lg:hidden">
              <EmptyState icon={FileCode} title="Open a file">
                Pick a file on the left to read it here.
              </EmptyState>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
        title="Leave without saving?"
        description="Changes that are not saved as a draft will be lost. This cannot be undone."
        cancel="Keep editing"
        confirm="Leave"
        onConfirm={() => leaving !== null && router.push(leaving)}
      />
    </div>
  )
}
