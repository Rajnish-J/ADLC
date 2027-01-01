'use client'
// Connects a known server step by step: what it is, the token, a test, and saving. Nothing is saved before the test.
import { McpServerSchema, McpTrialSchema, type McpTrial } from '@adlc/contracts'
import { ExternalLink } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Field, FormDialog, FormEnd } from '../../../../components/FormDialog.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { toNewServer, valuesOf, type KnownServer } from './servers.ts'
import { ToolNames } from './ToolNames.tsx'

export function GuidedSetup({ server }: { server: KnownServer }) {
  const { name, description } = server
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" aria-label={`Connect ${name}`}>
          Connect
        </Button>
      }
      title={`Connect ${name}`}
      description={`${description} Everyone in the organization can then use its tools in a chat.`}
    >
      {(close) => <Steps server={server} onDone={close} />}
    </FormDialog>
  )
}

function Steps({ server, onDone }: { server: KnownServer; onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [token, setToken] = useState('')
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  /** What the test with this token found. */
  const [trial, setTrial] = useState<McpTrial | null>(null)
  const { input } = toNewServer({ ...valuesOf(), name: server.name, url: server.url, token })
  const missing = tried && !token.trim() ? 'Paste the token.' : undefined

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input || !token.trim()) return
    const problem = { body: input, onProblem: setNotice }
    if (!trial) {
      run({
        ...{ method: 'POST', path: '/mcp/servers/try', schema: McpTrialSchema, ...problem },
        onSuccess: (found: McpTrial) => (found.problem ? setNotice(found.problem) : setTrial(found)),
      })
      return
    }
    run({
      ...{ method: 'POST', path: '/mcp/servers', schema: McpServerSchema, ...problem },
      onSuccess: ({ id }) => {
        onDone()
        // Keeps the list of its tools, which makes them usable.
        run({ method: 'POST', path: `/mcp/servers/${id}/test`, success: `${server.name} is saved` })
      },
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <ol className="space-y-4 text-sm">
        <li className="space-y-2">
          <h3 className="font-medium">1. What it can do</h3>
          <ul className="list-disc pl-5 text-muted-foreground">
            {server.uses.map((use) => (
              <li key={use}>{use}</li>
            ))}
          </ul>
        </li>
        <li className="space-y-2">
          <h3 className="font-medium">2. The token</h3>
          <p className="text-muted-foreground">
            <a
              href={server.tokenUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-foreground underline underline-offset-4"
            >
              Make a token at {server.name} <ExternalLink aria-hidden className="size-3.5" />
            </a>
            . {server.tokenHint}
          </p>
          <Field
            id={`${id}-token`}
            label="Token"
            required
            error={missing}
            hint="Stored encrypted, and never shown again."
          >
            {(control) => (
              <Input
                {...control}
                type="password"
                autoComplete="new-password"
                value={token}
                disabled={busy}
                onChange={({ target }) => {
                  setToken(target.value)
                  setTrial(null)
                }}
              />
            )}
          </Field>
        </li>
        <li className="space-y-2" aria-live="polite">
          <h3 className="font-medium">3. The test</h3>
          {trial ? (
            <>
              <p>It works, and has {trial.tools.length} tools. You can switch each of them off under Tools.</p>
              <ToolNames tools={trial.tools} />
            </>
          ) : (
            <p className="text-muted-foreground">ADLC connects and asks for the tools. Nothing is saved yet.</p>
          )}
        </li>
      </ol>
      <FormEnd notice={notice} busy={busy} submit={trial ? 'Save' : 'Test'} />
    </form>
  )
}
