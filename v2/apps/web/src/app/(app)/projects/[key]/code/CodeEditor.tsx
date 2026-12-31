'use client'
// The editor and the diff view, as React components.
import { useEffect, useRef, useState } from 'react'
import { useTheme } from '../../../../../components/theme/ThemeProvider.tsx'
import { Skeleton } from '../../../../../components/ui/skeleton.tsx'
import type { monaco as Monaco } from './monacoApi.ts'

type Api = typeof Monaco

/** The editor needs a browser, and most pages do not need the editor. */
function useMonaco() {
  const [api, setApi] = useState<Api | 'failed' | null>(null)
  useEffect(() => {
    let current = true
    import('./monacoApi.ts').then(
      ({ monaco }) => current && setApi(() => monaco),
      () => current && setApi('failed'),
    )
    return () => {
      current = false
    }
  }, [])
  const { resolvedTheme } = useTheme()
  useEffect(() => {
    if (api && api !== 'failed') api.editor.setTheme(resolvedTheme === 'dark' ? 'vs-dark' : 'vs')
  }, [api, resolvedTheme])
  return api
}

const OPTIONS = {
  automaticLayout: true,
  scrollBeyondLastLine: false,
  minimap: { enabled: false },
  fontSize: 13,
  // Not cut off by the edges of the card.
  fixedOverflowWidgets: true,
} as const

const FRAME = 'h-[calc(100svh-24rem)] min-h-80 overflow-hidden rounded-lg border'

function Waiting({ failed }: { failed: boolean }) {
  return failed ? (
    <p role="alert" className="text-sm text-destructive">
      The editor could not be loaded. Check your connection and reload the page.
    </p>
  ) : (
    <div role="status" aria-busy className={FRAME}>
      <span className="sr-only">Loading the editor</span>
      <Skeleton aria-hidden className="size-full rounded-none" />
    </div>
  )
}

/** Monaco names the language after the file. A number keeps two models of the same file apart. */
let models = 0
const newModel = (api: Api, path: string, text: string) =>
  api.editor.createModel(
    text,
    undefined,
    api.Uri.from({ scheme: 'adlc', authority: String(++models), path: `/${path}` }),
  )
const textOf = (api: Api, model: Monaco.editor.ITextModel) =>
  model.getValue(api.editor.EndOfLinePreference.TextDefined, true)

interface CodeEditorProps {
  path: string
  value: string
  readOnly: boolean
  /** The lines to scroll to and to mark. */
  lines: { start: number; end: number } | null
  onChange: (text: string) => void
  /** Ctrl or Cmd with S. */
  onSave: () => void
}

/** Give it the file as its key: it starts with `path` and does not follow it. */
export function CodeEditor(props: CodeEditorProps) {
  const { path, value, readOnly, lines } = props
  const { start, end } = lines ?? {}
  const api = useMonaco()
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor>(null)
  /** Set while the text is replaced from outside, which is no edit of the person. */
  const replacing = useRef(false)

  useEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    if (!api || api === 'failed') return
    const model = newModel(api, path, latest.current.value)
    const created = api.editor.create(box.current!, { ...OPTIONS, model })
    editor.current = created
    created.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.KeyS, () => latest.current.onSave())
    const changes = model.onDidChangeContent(() => {
      if (!replacing.current) latest.current.onChange(textOf(api, model))
    })
    return () => {
      changes.dispose()
      created.dispose()
      model.dispose()
      editor.current = null
    }
  }, [api, path])

  useEffect(() => {
    if (!api || api === 'failed' || !editor.current) return
    // While reading, Tab moves on to the next control.
    editor.current.updateOptions({ readOnly, domReadOnly: readOnly, tabFocusMode: readOnly })
    editor.current.updateOptions({
      ariaLabel: readOnly ? path : `${path}. Press Ctrl+M to make Tab leave the editor.`,
    })
  }, [api, path, readOnly])

  useEffect(() => {
    const model = editor.current?.getModel()
    if (!api || api === 'failed' || !model || textOf(api, model) === value) return
    replacing.current = true
    model.setValue(value)
    replacing.current = false
  }, [api, value])

  useEffect(() => {
    const model = editor.current?.getModel()
    if (!api || api === 'failed' || !model || !start || !end) return
    const last = Math.min(end, model.getLineCount())
    const first = Math.min(start, last)
    editor.current!.revealLinesInCenter(first, last)
    const marks = editor.current!.createDecorationsCollection([
      { range: new api.Range(first, 1, last, 1), options: { isWholeLine: true, className: 'marked-line' } },
    ])
    return () => marks.clear()
  }, [api, path, start, end])

  if (!api || api === 'failed') return <Waiting failed={api === 'failed'} />
  // The editor takes out the slash of a class such as bg-indigo-500/15.
  return <div ref={box} className={`${FRAME} [&_.marked-line]:bg-indigo-500/15`} />
}

/** Two texts beside each other, or in one column when it is narrow. */
export function CodeDiff({ path, before, after }: { path: string; before: string; after: string }) {
  const api = useMonaco()
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!api || api === 'failed') return
    const model = { original: newModel(api, path, before), modified: newModel(api, path, after) }
    const created = api.editor.createDiffEditor(box.current!, {
      ...OPTIONS,
      readOnly: true,
      originalEditable: false,
      useInlineViewWhenSpaceIsLimited: true,
      tabFocusMode: true,
      originalAriaLabel: `${path}, before`,
      modifiedAriaLabel: `${path}, with your changes`,
    })
    created.setModel(model)
    return () => {
      created.dispose()
      model.original.dispose()
      model.modified.dispose()
    }
  }, [api, path, before, after])

  if (!api || api === 'failed') return <Waiting failed={api === 'failed'} />
  return <div ref={box} className={FRAME} />
}
