'use client'
// Adds or changes an MCP server. The credentials live only in this form, which is gone when the dialog closes.
import { McpServerSchema, type McpServer, type McpTransport } from '@adlc/contracts'
import { useId, useState, type ChangeEvent, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../components/ChoiceSelect.tsx'
import { Field, FormEnd } from '../../../../components/FormDialog.tsx'
import { Checkbox } from '../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { Label } from '../../../../components/ui/label.tsx'
import { Textarea } from '../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { toNewServer, toServerChange, valuesOf, type ServerValues } from './servers.ts'

const KINDS: { value: McpTransport; label: string }[] = [
  { value: 'http', label: 'A remote server' },
  { value: 'stdio', label: 'A command on the computer of each person' },
]

export function ServerForm({ server, onDone }: { server?: McpServer; onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [values, setValues] = useState<ServerValues>(() => valuesOf(server))
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { input, errors } = server ? toServerChange(values, server) : toNewServer(values)
  const field = (name: keyof ServerValues) => ({ id: `${id}-${name}`, error: tried ? errors?.[name] : undefined })
  const text = (name: Exclude<keyof ServerValues, 'forget' | 'transport'>) => ({
    value: values[name],
    autoCapitalize: 'none',
    onChange: ({ target }: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setValues((current) => ({ ...current, [name]: target.value })),
  })
  const isStored = server !== undefined && server.credentialHeaders.length > 0

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input) return
    if (server && Object.keys(input).length === 0) return onDone()
    run({
      method: server ? 'PATCH' : 'POST',
      path: server ? `/mcp/servers/${server.id}` : '/mcp/servers',
      body: input,
      schema: McpServerSchema,
      success: server ? 'Server saved' : 'Server added',
      onSuccess: ({ id, transport, lastTest }) => {
        onDone()
        // Without a test its tools are not known, and no chat can use them.
        if (transport === 'http' && !lastTest) run({ method: 'POST', path: `/mcp/servers/${id}/test` })
      },
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      {!server && (
        <ChoiceSelect<McpTransport>
          id={`${id}-transport`}
          label="What it is"
          className="w-full"
          choices={KINDS}
          value={values.transport}
          onChange={(transport) => transport && setValues((current) => ({ ...current, transport }))}
        />
      )}
      <Field {...field('name')} label="Name" required hint="The names of its tools start with it.">
        {(control) => <Input {...control} {...text('name')} />}
      </Field>
      {values.transport === 'http' ? (
        <>
          <Field {...field('url')} label="Address" required>
            {(control) => <Input {...control} {...text('url')} type="url" placeholder="https://mcp.example.com/mcp" />}
          </Field>
          <Field
            {...field('token')}
            label={server ? 'New token' : 'Token'}
            hint={isStored ? 'Leave it empty to keep what is stored.' : 'Leave it empty if the server needs none.'}
          >
            {/* Not a password of this site, so no password manager should offer or keep one. */}
            {(control) => <Input {...control} {...text('token')} type="password" autoComplete="new-password" />}
          </Field>
          <Field
            {...field('headers')}
            label="Other headers"
            hint="For a server that wants its key in a header of its own. One on each line, such as X-Api-Key: value."
          >
            {(control) => <Textarea {...control} {...text('headers')} autoComplete="off" spellCheck={false} />}
          </Field>
          {isStored && (
            <Label className="font-normal">
              <Checkbox
                checked={values.forget}
                onCheckedChange={(forget) => setValues((current) => ({ ...current, forget }))}
              />
              Delete the stored credentials
            </Label>
          )}
        </>
      ) : (
        <>
          <Field
            {...field('command')}
            label="Command"
            required
            hint="Everyone in the organization can read it. Never write a secret here."
          >
            {(control) => <Input {...control} {...text('command')} placeholder="npx" />}
          </Field>
          <Field {...field('args')} label="Arguments" hint="One on each line.">
            {(control) => <Textarea {...control} {...text('args')} spellCheck={false} />}
          </Field>
          <Field
            {...field('envNames')}
            label="Variables it needs"
            hint="Only their names, separated by commas. VS Code asks each person for the values."
          >
            {(control) => <Input {...control} {...text('envNames')} placeholder="API_TOKEN" />}
          </Field>
        </>
      )}
      <FormEnd notice={notice} busy={busy} submit={server ? 'Save' : 'Add server'} />
    </form>
  )
}
