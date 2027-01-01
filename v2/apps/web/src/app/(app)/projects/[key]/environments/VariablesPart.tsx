'use client'
// The stored values of variables (ADR 0018). Members see the names, and leads change them. A secret value never comes to
// the browser, so this page cannot show one.
import { can, type Actor, type StoredVariable, type StoredVariables } from '@adlc/contracts'
import { Plus } from 'lucide-react'
import { ConfirmDialog } from '../../../../../components/ConfirmDialog.tsx'
import { FormDialog } from '../../../../../components/FormDialog.tsx'
import { RowList } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { minute } from '../../../../../lib/format.ts'
import { Part } from '../stories/[number]/Part.tsx'
import { ImportForm } from './ImportForm.tsx'
import { VariableForm } from './VariableForm.tsx'

interface VariablesPartProps {
  projectKey: string
  actor: Actor
  stored: StoredVariables
}

const TEXT = 'text-sm text-muted-foreground'

export function VariablesPart({ projectKey, actor, stored }: VariablesPartProps) {
  const { variables, canStore, lostAccess } = stored
  const mayChange = can(actor, 'environment.configure')
  return (
    <Part title="Stored values" {...(variables.length > 0 && { count: String(variables.length) })}>
      <p className={TEXT}>
        {can(actor, 'environment.use_values')
          ? 'Developers get these in VS Code, when a check finds that one is missing. '
          : 'Developers of this project can get these in VS Code. '}
        Only for development: keep the values of production somewhere else.
      </p>
      {lostAccess.length > 0 && (
        <div role="alert" className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm">
          <p className="font-medium">Change these values</p>
          <p>
            These people can get no values any more, but still have the ones they got. Make new ones where the values
            come from, and then store them here.
          </p>
          <ul className="list-disc space-y-1 pl-5 break-words">
            {lostAccess.map(({ person, names }) => (
              <li key={`${person} ${names.join()}`}>
                {person}: <span className="font-mono text-xs break-all">{names.join(', ')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {variables.length === 0 ? (
        <p className={TEXT}>
          {mayChange ? 'No value is stored. Nobody has to: names alone work as well.' : 'No value is stored.'}
        </p>
      ) : (
        <RowList>
          {variables.map((variable) => (
            <VariableRow key={variable.name} {...{ projectKey, variable, mayChange, canStore }} />
          ))}
        </RowList>
      )}
      {mayChange && !canStore && (
        <p role="status" className={TEXT}>
          Values cannot be stored yet: REPO_CREDENTIAL_KEY is not set on the server.
        </p>
      )}
      {mayChange && canStore && (
        <div className="flex flex-wrap justify-end gap-2">
          <FormDialog
            trigger={<Button variant="outline">Import .env text</Button>}
            title="Import .env text"
            description="Paste the text of a .env file. You see what it does before anything is saved."
          >
            {(close) => <ImportForm projectKey={projectKey} variables={variables} onDone={close} />}
          </FormDialog>
          <FormDialog
            trigger={
              <Button>
                <Plus aria-hidden /> Add value
              </Button>
            }
            title="Store a value"
            description="It is encrypted. Developers of this project can get it in VS Code."
          >
            {(close) => <VariableForm projectKey={projectKey} onDone={close} />}
          </FormDialog>
        </div>
      )}
    </Part>
  )
}

interface VariableRowProps {
  projectKey: string
  variable: StoredVariable
  mayChange: boolean
  canStore: boolean
}

function VariableRow({ projectKey, variable, mayChange, canStore }: VariableRowProps) {
  const { busy, run } = useApiAction()
  const { name, isSecret, value, valueChangedAt } = variable
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 px-3 py-2">
      <div className="min-w-0 flex-1 basis-48 space-y-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 font-mono text-xs break-all">{name}</span>
          <Badge variant={isSecret ? 'secondary' : 'outline'}>{isSecret ? 'secret' : 'plain'}</Badge>
        </p>
        {value !== null && (
          <p className="max-h-24 overflow-y-auto font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
            {value}
          </p>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">Set {minute(valueChangedAt)}</p>
      </div>
      {mayChange && (
        <div className="flex gap-2">
          {canStore && (
            <FormDialog
              trigger={
                <Button variant="outline" size="sm" disabled={busy} aria-label={`Change ${name}`}>
                  Change
                </Button>
              }
              title={`Change ${name}`}
              description={
                isSecret
                  ? 'The stored value cannot be shown. You can replace it.'
                  : 'Developers who have the old value keep it until they take the new one.'
              }
            >
              {(close) => <VariableForm projectKey={projectKey} variable={variable} onDone={close} />}
            </FormDialog>
          )}
          <ConfirmDialog
            trigger={
              <Button variant="destructive" size="sm" disabled={busy} aria-label={`Delete ${name}`}>
                Delete
              </Button>
            }
            title={`Delete the stored value of ${name}?`}
            description="Nobody can get it here any more. Those who got it keep their copy. This cannot be undone."
            confirm="Delete value"
            onConfirm={() =>
              run({
                method: 'DELETE',
                path: `/projects/${projectKey}/environment/variables/${name}`,
                success: 'Value deleted',
              })
            }
          />
        </div>
      )}
    </li>
  )
}
