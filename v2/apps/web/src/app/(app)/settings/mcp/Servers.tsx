'use client'
import { McpServerSchema, type McpServer } from '@adlc/contracts'
import { Plug, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { FormDialog } from '../../../../components/FormDialog.tsx'
import { RowList } from '../../../../components/RowList.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Switch } from '../../../../components/ui/switch.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { UseInChatButton } from '../../chat/NewChat.tsx'
import { GuidedSetup } from './GuidedSetup.tsx'
import { ServerForm } from './ServerForm.tsx'
import { KNOWN_SERVERS, placeOf, stateOf, testText } from './servers.ts'
import { ToolNames } from './ToolNames.tsx'

/** Without `mayChange` the list is only to read. */
export function ServerRows({ servers, mayChange }: { servers: McpServer[]; mayChange: boolean }) {
  if (servers.length === 0) {
    return (
      <EmptyState icon={Plug} title="No MCP servers yet">
        {mayChange
          ? 'Connect one, so that assistants and agents can use the tools of another system.'
          : 'Ask an admin of your organization when you need the tools of another system.'}
      </EmptyState>
    )
  }
  return (
    <RowList>
      {servers.map((server) => (
        <ServerRow key={server.id} server={server} mayChange={mayChange} />
      ))}
    </RowList>
  )
}

const VARIANTS = { works: 'secondary', problem: 'destructive' } as const

function ServerRow({ server, mayChange }: { server: McpServer; mayChange: boolean }) {
  const { busy, run } = useApiAction()
  const { id, name, transport, enabled, credentialHeaders, envNames, tools } = server
  const state = stateOf(server)
  const path = `/mcp/servers/${id}` as const
  const stored = credentialHeaders.length > 0 && `, credentials stored (${credentialHeaders.join(', ')})`
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
      <div className="min-w-0 flex-1 basis-64 space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium break-words">
          {name}
          <Badge variant={state === 'works' || state === 'problem' ? VARIANTS[state] : 'outline'}>{state}</Badge>
        </p>
        <p className="text-xs break-all text-muted-foreground">
          {transport === 'http' ? 'Remote server' : 'Command on your computer'}, {placeOf(server)}
          {stored}
          {envNames.length > 0 && `, needs ${envNames.join(', ')}`}
        </p>
        <p className="text-xs break-words text-muted-foreground tabular-nums">{testText(server)}</p>
        {tools.length > 0 && (
          <details className="text-xs">
            <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              Show the tools of {name}
            </summary>
            <div className="mt-2">
              <ToolNames tools={tools} />
            </div>
          </details>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {transport === 'http' && enabled && tools.length > 0 && <UseInChatButton attach={{ kind: 'mcp', id }} />}
        {mayChange && (
          <>
            <Switch
              aria-label={`Offer the tools of ${name}`}
              checked={enabled}
              disabled={busy}
              onCheckedChange={(next) =>
                run({
                  ...{ method: 'PATCH', path, body: { enabled: next } },
                  success: next ? `${name} is on` : `${name} is off`,
                })
              }
            />
            {transport === 'http' && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`Test ${name}`}
                onClick={() =>
                  run({
                    ...{ method: 'POST', path: `${path}/test`, schema: McpServerSchema },
                    onSuccess: ({ lastTest }) =>
                      lastTest?.ok
                        ? toast.success(`${name} works`)
                        : toast.error(lastTest?.problem ?? 'The test failed.'),
                  })
                }
              >
                Test
              </Button>
            )}
            <FormDialog
              trigger={
                <Button variant="outline" size="sm" disabled={busy} aria-label={`Edit ${name}`}>
                  Edit
                </Button>
              }
              title={`Edit ${name}`}
              description="Another name also changes the names of its tools. The stored credentials cannot be shown."
            >
              {(close) => <ServerForm server={server} onDone={close} />}
            </FormDialog>
            <ConfirmDialog
              trigger={
                <Button variant="destructive" size="sm" disabled={busy} aria-label={`Remove ${name}`}>
                  Remove
                </Button>
              }
              title={`Remove "${name}"?`}
              description="Its credentials are deleted. Chats that have it attached go on without it. This cannot be undone."
              confirm="Remove server"
              onConfirm={() => run({ method: 'DELETE', path, success: 'Server removed' })}
            />
          </>
        )}
      </div>
    </li>
  )
}

export function NewServerDialog() {
  return (
    <FormDialog
      trigger={
        <Button>
          <Plus aria-hidden /> Add server
        </Button>
      }
      title="Add an MCP server"
      description="What a chat sends to it can hold content of your projects. Add only servers that you trust."
    >
      {(close) => <ServerForm onDone={close} />}
    </FormDialog>
  )
}

/** The servers that can be connected step by step, without those that are there already. */
export function KnownServers({ servers }: { servers: McpServer[] }) {
  const left = KNOWN_SERVERS.filter(({ url }) => !servers.some((server) => server.url === url))
  if (left.length === 0) return null
  return (
    <section aria-labelledby="known-servers" className="space-y-3">
      <h2 id="known-servers" className="text-base font-medium">
        Known servers
      </h2>
      <RowList>
        {left.map((server) => (
          <li key={server.url} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">{server.name}</p>
              <p className="text-xs text-muted-foreground">{server.description}</p>
            </div>
            <GuidedSetup server={server} />
          </li>
        ))}
      </RowList>
    </section>
  )
}
