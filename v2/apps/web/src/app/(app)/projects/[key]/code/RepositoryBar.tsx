'use client'
// The linked repository and how its last sync went, with what someone may do with it.
import type { ProjectRepository } from '@adlc/contracts'
import { ExternalLink, GitBranch, RefreshCw } from 'lucide-react'
import { ConfirmDialog } from '../../../../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { minute, words } from '../../../../../lib/format.ts'
import type { CodeControls } from './code.ts'

export function NoRepository({ manage }: Pick<CodeControls, 'manage'>) {
  return (
    <EmptyState icon={GitBranch} title="No repository linked">
      {manage
        ? 'Link the GitHub repository of this project to browse and edit its code here.'
        : 'The GitHub repository of this project shows up here once an owner or an org admin links it.'}
    </EmptyState>
  )
}

interface RepositoryBarProps {
  projectKey: string
  repository: ProjectRepository
  controls: CodeControls
}

export function RepositoryBar({ projectKey, repository, controls }: RepositoryBarProps) {
  const { busy, run } = useApiAction()
  const { owner, name, defaultBranch, lastSyncedAt, lastError, status } = repository
  const path = `/projects/${projectKey}/repository` as const
  const syncing = status === 'queued' || status === 'syncing'
  const synced = lastSyncedAt ? `last synced ${minute(lastSyncedAt)}` : 'not synced yet'
  return (
    <section aria-label="Repository" className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <a
          href={`https://github.com/${owner}/${name}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 items-center gap-1.5 text-sm font-medium break-all hover:underline"
        >
          {`${owner}/${name}`}
          <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only">(on GitHub, in a new tab)</span>
        </a>
        <Badge variant={status === 'failed' ? 'destructive' : 'secondary'}>{words(status)}</Badge>
        <p className="text-xs text-muted-foreground tabular-nums">
          {defaultBranch ? `${defaultBranch}, ` : ''}
          {synced}
        </p>
        <div className="ml-auto flex flex-wrap gap-2">
          {controls.edit && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || syncing}
              onClick={() => run({ method: 'POST', path: `${path}/sync`, success: 'Sync started' })}
            >
              <RefreshCw aria-hidden /> {syncing ? 'Syncing...' : 'Sync'}
            </Button>
          )}
          {controls.manage && (
            <ConfirmDialog
              trigger={
                <Button variant="outline" size="sm" disabled={busy}>
                  Unlink
                </Button>
              }
              title={`Unlink ${owner}/${name}?`}
              description="The copy of its code, the agents and skills imported from it, and the drafts of everyone who has not committed yet are deleted here. Nothing changes on GitHub. This cannot be undone."
              confirm="Unlink repository"
              onConfirm={() => run({ method: 'DELETE', path, success: 'Repository unlinked' })}
            />
          )}
        </div>
      </div>
      {lastError && (
        <p role="alert" className="text-sm break-words text-destructive">
          {lastError}
        </p>
      )}
    </section>
  )
}
