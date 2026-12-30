'use client'
// Picks folders and files of the repository, so that nobody has to write a path.
import { PathPatternSchema, PolicyPlacesSchema, type PolicyPlaces } from '@adlc/contracts'
import { X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { SearchSelect } from '../../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import { callApi } from '../../../../../../lib/callApi.ts'
import { placeNote, policiesPath } from './governance.ts'

/** More than this makes the list slow. The rest is found by typing. */
const OFFERED = 100
const NONE = { folders: [], files: [] }

interface PlacePickerProps {
  projectKey: string
  paths: readonly string[]
  onChange: (paths: string[]) => void
}

export function PlacePicker({ projectKey, paths, onChange }: PlacePickerProps) {
  const [places, setPlaces] = useState<PolicyPlaces | null>(null)
  const [problem, setProblem] = useState(false)
  const [written, setWritten] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    let isHere = true
    void callApi('GET', `${policiesPath(projectKey)}/places`, { schema: PolicyPlacesSchema }).then(({ data }) => {
      if (!isHere) return
      if (data) setPlaces(data)
      else setProblem(true)
    })
    return () => {
      isHere = false
    }
  }, [projectKey])
  const items = useMemo(
    () =>
      [...(places?.folders ?? []), ...(places?.files ?? [])]
        .filter((place) => !paths.includes(place))
        .map((place) => ({ value: place, label: place })),
    [places, paths],
  )

  function add(path: string) {
    const { data } = PathPatternSchema.safeParse(path)
    if (!data) return setNotice('Write the path from the root of the repository, with forward slashes.')
    setNotice(null)
    setWritten('')
    if (!paths.includes(data)) onChange([...paths, data])
  }

  const hint = problem
    ? 'The folders could not be loaded. You can still write a path below.'
    : !places
      ? 'Loading the folders of the repository...'
      : items.length === 0 && paths.length === 0
        ? 'No folder is known yet. Link a repository on the Code tab, or write a path below.'
        : places.source === 'runs'
          ? 'No repository is linked, so these are the places that earlier runs changed.'
          : 'A folder ends with a slash, and means everything in it.'
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="rule-place">Folder or file</Label>
        <SearchSelect
          // Empty again after each choice.
          key={paths.length}
          id="rule-place"
          what="folder or file"
          items={items}
          limit={OFFERED}
          value={null}
          onChange={(item) => item && add(item.value)}
          placeholder="Search, for example migrations"
          empty="Nothing has this name."
          disabled={places === null}
        />
        <p className="text-xs text-muted-foreground">
          {hint}
          {places?.isCut && ' The repository has more than are listed.'}
        </p>
      </div>
      {paths.length > 0 && (
        <ul aria-label="Chosen places" className="divide-y divide-border/60 rounded-md border">
          {paths.map((path) => {
            const note = placeNote(path, places ?? NONE)
            return (
              <li key={path} className="flex items-center justify-between gap-2 py-1 pr-1 pl-3">
                <div className="min-w-0 text-sm">
                  <p className="break-all">{path}</p>
                  {note && <p className="text-xs text-muted-foreground">{note}</p>}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${path}`}
                  onClick={() => onChange(paths.filter((one) => one !== path))}
                >
                  <X aria-hidden />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer rounded-md text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          Write a path instead
        </summary>
        <div className="space-y-2 pt-2">
          <div className="flex gap-2">
            <Input
              aria-label="Path"
              aria-describedby="rule-path-note"
              value={written}
              maxLength={300}
              placeholder="web/**/*.sql"
              onChange={(event) => setWritten(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                // It would send the form.
                event.preventDefault()
                add(written)
              }}
            />
            <Button type="button" variant="outline" disabled={!written.trim()} onClick={() => add(written)}>
              Add path
            </Button>
          </div>
          <p id="rule-path-note" className="text-xs text-muted-foreground">
            * stands for a part of a name, and ** for any folders.
          </p>
        </div>
      </details>
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
    </div>
  )
}
