'use client'
// The folders and files of a branch. A folder is read when it is opened.
import { RepoTreeEntrySchema, type RepoDraftSummary } from '@adlc/contracts'
import { ChevronRight, File, Folder } from 'lucide-react'
import Link from 'next/link.js'
import { useState } from 'react'
import { Button } from '../../../../../components/ui/button.tsx'
import { Skeleton } from '../../../../../components/ui/skeleton.tsx'
import { useApiData } from '../../../../../hooks/use-api-data.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { cn } from '../../../../../lib/utils.ts'
import { codeHref, editKey, foldersOf, isDirty, type Edits } from './code.ts'

const EntriesSchema = RepoTreeEntrySchema.array()
const ITEM =
  'flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50'

interface TreeProps {
  projectKey: string
  branch: string
  /** Changes when the files of the branch did. */
  version: string
  /** The open file. */
  path: string | null
  drafts: readonly RepoDraftSummary[]
  edits: Edits
}

export function FileTree(props: TreeProps) {
  return (
    <nav aria-label="Files">
      <Entries {...props} dir="" />
    </nav>
  )
}

function Entries({ dir, ...tree }: TreeProps & { dir: string }) {
  const { projectKey, branch, version } = tree
  const query = queryOf({ branch, path: dir || null })
  const { data, problem, retry } = useApiData(
    `/projects/${projectKey}/repository/files${query}`,
    EntriesSchema,
    version,
  )
  if (problem) {
    return (
      <div role="alert" className="space-y-1 px-1.5 py-1 text-xs text-destructive">
        <p>{problem}</p>
        <Button variant="outline" size="xs" onClick={retry}>
          Try again
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div role="status" aria-busy className="space-y-2 px-1.5 py-1">
        <span className="sr-only">Loading files</span>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    )
  }
  if (data.length === 0) return <p className="px-1.5 py-1 text-xs text-muted-foreground">This branch has no files.</p>
  return (
    <ul className={cn(dir && 'ml-3 border-l pl-1')}>
      {data.map(({ path, name, type }) => (
        <li key={path}>
          {type === 'dir' ? (
            <FolderItem {...tree} dir={path} name={name} />
          ) : (
            <FileItem {...tree} file={path} name={name} />
          )}
        </li>
      ))}
    </ul>
  )
}

function FolderItem({ dir, name, ...tree }: TreeProps & { dir: string; name: string }) {
  const leadsToFile = tree.path !== null && foldersOf(tree.path).includes(dir)
  // Null until the person opens or closes it: then it is open when the file is in it.
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? leadsToFile
  return (
    <>
      <button type="button" aria-expanded={open} className={ITEM} onClick={() => setChosen(!open)}>
        <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-muted-foreground', open && 'rotate-90')} />
        <Folder aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate" title={name}>
          {name}
        </span>
      </button>
      {open && <Entries {...tree} dir={dir} />}
    </>
  )
}

function FileItem({ file, name, projectKey, branch, path, drafts, edits }: TreeProps & { file: string; name: string }) {
  const draft = drafts.find((one) => one.path === file)
  const mark = isDirty(edits[editKey(branch, file)])
    ? { text: 'not saved', dot: 'bg-amber-500 dark:bg-amber-400' }
    : draft?.conflictBlobSha
      ? { text: 'conflict', dot: 'bg-rose-500 dark:bg-rose-400' }
      : draft && { text: 'draft', dot: 'bg-sky-500 dark:bg-sky-400' }
  const current = file === path
  return (
    <Link
      href={codeHref(projectKey, { branch, path: file })}
      scroll={false}
      prefetch={false}
      aria-current={current ? 'page' : undefined}
      className={cn(ITEM, 'pl-6.5', current && 'bg-indigo-500/12 font-medium text-indigo-700 dark:text-indigo-300')}
    >
      <File aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate" title={name}>
        {name}
      </span>
      {mark && (
        <span className="ml-auto shrink-0" title={mark.text}>
          <span aria-hidden className={cn('block size-2 rounded-full', mark.dot)} />
          <span className="sr-only">({mark.text})</span>
        </span>
      )}
    </Link>
  )
}
