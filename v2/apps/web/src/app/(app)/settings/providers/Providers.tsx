'use client'
import {
  AI_PROVIDER_KINDS,
  AI_PROVIDER_LABELS,
  AiProviderSchema,
  type AiProvider,
  type AiProviderKind,
} from '@adlc/contracts'
import { Bot, Plus } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { ChoiceSelect } from '../../../../components/ChoiceSelect.tsx'
import { ConfirmDialog } from '../../../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Field, FormDialog, FormEnd } from '../../../../components/FormDialog.tsx'
import { RowList } from '../../../../components/RowList.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { Switch } from '../../../../components/ui/switch.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { stateOf, testText, toNewProvider, toProviderChange, valuesOf, type ProviderValues } from './providers.ts'

export function ProviderRows({ providers, serverModel }: { providers: AiProvider[]; serverModel: string | null }) {
  return (
    <div className="space-y-4">
      {providers.length === 0 ? (
        <EmptyState icon={Bot} title="No providers added yet">
          {serverModel
            ? `Chats use ${serverModel} from the settings of the server. Add a provider to offer more models.`
            : 'Add a provider so that people can chat.'}
        </EmptyState>
      ) : (
        <RowList>
          {providers.map((provider) => (
            <ProviderRow key={provider.id} provider={provider} />
          ))}
        </RowList>
      )}
      {providers.length > 0 && serverModel && (
        <p className="text-sm text-muted-foreground">
          The settings of the server also offer {serverModel}. It stays the default, and it is changed there.
        </p>
      )}
    </div>
  )
}

function ProviderRow({ provider }: { provider: AiProvider }) {
  const { busy, run } = useApiAction()
  const { id, name, kind, baseUrl, enabled, extraModels } = provider
  const state = stateOf(provider)
  const path = `/ai/providers/${id}` as const
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium break-words">
          {name}
          <Badge variant={state === 'problem' ? 'destructive' : state === 'works' ? 'secondary' : 'outline'}>
            {state}
          </Badge>
        </p>
        <p className="text-xs break-words text-muted-foreground">
          {AI_PROVIDER_LABELS[kind]}, {baseUrl}, key stored
          {extraModels.length > 0 && `, also ${extraModels.join(', ')}`}
        </p>
        <p className="text-xs break-words text-muted-foreground tabular-nums">{testText(provider)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          aria-label={`Offer the models of ${name}`}
          checked={enabled}
          disabled={busy}
          onCheckedChange={(next) =>
            run({
              method: 'PATCH',
              path,
              body: { enabled: next },
              success: next ? `${name} is on` : `${name} is off`,
            })
          }
        />
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          aria-label={`Test ${name}`}
          onClick={() =>
            run({
              method: 'POST',
              path: `${path}/test`,
              schema: AiProviderSchema,
              onSuccess: ({ lastTest }) =>
                lastTest?.ok ? toast.success(`${name} works`) : toast.error(lastTest?.problem ?? 'The test failed.'),
            })
          }
        >
          Test
        </Button>
        <FormDialog
          trigger={
            <Button variant="outline" size="sm" disabled={busy} aria-label={`Edit ${name}`}>
              Edit
            </Button>
          }
          title={`Edit ${name}`}
          description="The stored key cannot be shown. You can replace it."
        >
          {(close) => <ProviderForm provider={provider} onDone={close} />}
        </FormDialog>
        <ConfirmDialog
          trigger={
            <Button variant="destructive" size="sm" disabled={busy} aria-label={`Remove ${name}`}>
              Remove
            </Button>
          }
          title={`Remove "${name}"?`}
          description="The stored key is deleted. Chats that use one of its models ask for another one. This cannot be undone."
          confirm="Remove provider"
          onConfirm={() => run({ method: 'DELETE', path, success: 'Provider removed' })}
        />
      </div>
    </li>
  )
}

export function NewProviderDialog() {
  return (
    <FormDialog
      trigger={
        <Button>
          <Plus aria-hidden /> Add provider
        </Button>
      }
      title="Add an AI provider"
      description="Everyone in the organization can then pick its models in a chat, and what they write is sent there. The key is stored encrypted and never shown again."
    >
      {(close) => <ProviderForm onDone={close} />}
    </FormDialog>
  )
}

/** The key lives only in this form, which is gone when the dialog closes. */
function ProviderForm({ provider, onDone }: { provider?: AiProvider; onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [values, setValues] = useState<ProviderValues>(() => valuesOf(provider))
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { input, errors } = provider ? toProviderChange(values, provider) : toNewProvider(values)
  const field = (name: keyof ProviderValues) => ({ id: `${id}-${name}`, error: tried ? errors?.[name] : undefined })
  const text = (name: keyof ProviderValues) => ({
    value: values[name],
    onChange: ({ target }: { target: HTMLInputElement }) =>
      setValues((current) => ({ ...current, [name]: target.value })),
  })
  const compatible = values.kind === 'compatible'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input) return
    if (provider && Object.keys(input).length === 0) return onDone()
    run({
      method: provider ? 'PATCH' : 'POST',
      path: provider ? `/ai/providers/${provider.id}` : '/ai/providers',
      body: input,
      success: provider ? 'Provider saved' : 'Provider added. Test it to see its models.',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      {!provider && (
        <ChoiceSelect<AiProviderKind>
          id={`${id}-kind`}
          label="Provider"
          className="w-full"
          choices={AI_PROVIDER_KINDS.map((kind) => ({ value: kind, label: AI_PROVIDER_LABELS[kind] }))}
          value={values.kind}
          onChange={(kind) => kind && setValues((current) => ({ ...current, kind }))}
        />
      )}
      <Field {...field('name')} label="Name" required={compatible || provider !== undefined}>
        {(control) => (
          <Input
            {...control}
            {...text('name')}
            placeholder={compatible ? 'Our model server' : AI_PROVIDER_LABELS[values.kind]}
          />
        )}
      </Field>
      {compatible && (
        <Field
          {...field('baseUrl')}
          label="Address"
          required
          hint="Of a server that speaks the format of OpenAI Chat Completions."
        >
          {(control) => (
            <Input {...control} {...text('baseUrl')} type="url" placeholder="https://models.example.com/v1" />
          )}
        </Field>
      )}
      <Field
        {...field('apiKey')}
        label={provider ? 'New key' : 'Key'}
        required={!provider}
        hint={provider ? 'Leave it empty to keep the stored one.' : undefined}
      >
        {/* Not a password of this site, so no password manager should offer or keep one. */}
        {(control) => <Input {...control} {...text('apiKey')} type="password" autoComplete="new-password" />}
      </Field>
      <Field
        {...field('extraModels')}
        label="More models"
        hint="Names of models that the provider does not list itself, separated by commas."
      >
        {(control) => <Input {...control} {...text('extraModels')} autoCapitalize="none" />}
      </Field>
      <FormEnd notice={notice} busy={busy} submit={provider ? 'Save' : 'Add provider'} />
    </form>
  )
}
