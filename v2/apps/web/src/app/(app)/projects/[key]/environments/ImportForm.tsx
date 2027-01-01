'use client'
// Stores the values of pasted `.env` text. The text is read in the browser, and is sent only after the preview.
import { STORED_VARIABLES_MAX, type StoredVariable } from '@adlc/contracts'
import { useId, useState, type FormEvent } from 'react'
import { Field, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { things } from './environments.ts'
import { parseEnvText, type EnvText } from './envText.ts'

interface ImportFormProps {
  projectKey: string
  variables: StoredVariable[]
  onDone: () => void
}

export function ImportForm({ projectKey, variables, onDone }: ImportFormProps) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [text, setText] = useState('')
  const [read, setRead] = useState<EnvText | null>(null)
  const [plain, setPlain] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<string | null>(null)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    if (!read) {
      const found = parseEnvText(text)
      if (found.entries.length === 0 && found.problems.length === 0) return setNotice('Paste some text first.')
      // A new one is a secret until the person says otherwise. A name alone does not tell.
      setPlain(new Set(variables.filter(({ isSecret }) => !isSecret).map(({ name }) => name)))
      return setRead(found)
    }
    run({
      method: 'POST',
      path: `/projects/${projectKey}/environment/variables/import`,
      body: {
        variables: read.entries.map(({ name, value }) => ({
          ...{ name, value, isSecret: !plain.has(name) },
          replaces: variables.some((one) => one.name === name),
        })),
      },
      success: `${things(read.entries.length, 'value')} stored`,
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      {read ? (
        <>
          <ImportPreview
            read={read}
            variables={variables}
            plain={plain}
            onSecret={(name, isSecret) =>
              setPlain((current) => new Set(isSecret ? [...current].filter((one) => one !== name) : [...current, name]))
            }
          />
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setRead(null)}>
            Back to the text
          </Button>
        </>
      ) : (
        <Field id={`${id}-text`} label="Text" required>
          {(control) => (
            <Textarea
              {...control}
              value={text}
              rows={8}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              placeholder="API_URL=https://api.example.com"
              className="max-h-72 font-mono"
              onChange={({ target }) => setText(target.value)}
            />
          )}
        </Field>
      )}
      {!read || read.entries.length > 0 ? (
        <FormEnd
          notice={notice}
          busy={busy}
          submit={read ? `Store ${things(read.entries.length, 'value')}` : 'Show what it does'}
        />
      ) : (
        <p role="alert" className="text-sm">
          There is no value to store in this text.
        </p>
      )}
    </form>
  )
}

interface ImportPreviewProps {
  read: EnvText
  variables: StoredVariable[]
  plain: ReadonlySet<string>
  onSecret: (name: string, isSecret: boolean) => void
}

/** What an import would do. Shows a value only when the person says that it is no secret. */
export function ImportPreview({ read, variables, plain, onSecret }: ImportPreviewProps) {
  const id = useId()
  const { entries, repeated, problems } = read
  const isStored = (name: string) => variables.some((one) => one.name === name)
  const replaced = entries.filter(({ name }) => isStored(name)).length
  const added = entries.length - replaced
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm">
        {[
          added > 0 && `${things(added, 'value')} ${added === 1 ? 'is' : 'are'} new`,
          replaced > 0 && `${things(replaced, 'stored value')} ${replaced === 1 ? 'is' : 'are'} replaced`,
          problems.length > 0 && `${things(problems.length, 'line')} ${problems.length === 1 ? 'is' : 'are'} left out`,
        ]
          .filter(Boolean)
          .join(', ')}
        . Nothing is saved yet.
      </p>
      {variables.length + added > STORED_VARIABLES_MAX && (
        <p role="alert" className="text-sm text-destructive">
          A project can store up to {STORED_VARIABLES_MAX} values, so this is too many.
        </p>
      )}
      {entries.length > 0 && (
        <ul aria-label="Values" className="max-h-72 divide-y overflow-y-auto rounded-md border">
          {entries.map(({ name, value }) => (
            <li key={name} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 font-mono text-xs break-all">{name}</span>
                  <Badge variant={isStored(name) ? 'secondary' : 'outline'}>
                    {isStored(name) ? 'replaces' : 'new'}
                  </Badge>
                </p>
                {plain.has(name) && (
                  <p className="max-h-16 overflow-y-auto font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
                    {value}
                  </p>
                )}
              </div>
              <Label className="shrink-0 font-normal" htmlFor={`${id}-${name}`}>
                <Checkbox
                  id={`${id}-${name}`}
                  aria-label={`${name} is a secret`}
                  checked={!plain.has(name)}
                  onCheckedChange={(isSecret) => onSecret(name, isSecret)}
                />
                Secret
              </Label>
            </li>
          ))}
        </ul>
      )}
      {(repeated.length > 0 || problems.length > 0) && (
        <ul aria-label="Notes" className="list-disc space-y-1 pl-5 text-sm break-words">
          {repeated.map(({ name, line }) => (
            <li key={`${name} ${line}`}>
              {name} is there more than once. The value in line {line} replaces the one before it.
            </li>
          ))}
          {problems.map(({ line, message }) => (
            <li key={line}>
              Line {line} is left out: {message}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
