'use client'
// What assistants may read on the web, and whose search they use. The key lives only in this form.
import { WebAccessSchema, type WebAccess } from '@adlc/contracts'
import { Settings2 } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../components/FormDialog.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { Textarea } from '../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { SEARCHES, toWebChange, webValuesOf, type WebValues } from './web.ts'

const CHOICES: { value: WebValues['search']; label: string }[] = [
  { value: 'none', label: 'No search' },
  { value: 'brave', label: SEARCHES.brave.label },
  { value: 'tavily', label: SEARCHES.tavily.label },
]

export function WebSetup({ access }: { access: WebAccess }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          <Settings2 aria-hidden />
          Set up web access
        </Button>
      }
      title="Web access"
      description="Which pages assistants may read, and how they search. The switch on the page turns it on and off."
    >
      {(close) => <WebForm access={access} onDone={close} />}
    </FormDialog>
  )
}

export function WebForm({ access, onDone }: { access: WebAccess; onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [values, setValues] = useState<WebValues>(() => webValuesOf(access))
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { input, errors } = toWebChange(values, access)
  const field = (name: keyof WebValues) => ({ id: `${id}-${name}`, error: tried ? errors?.[name] : undefined })
  const set = (change: Partial<WebValues>) => setValues((current) => ({ ...current, ...change }))
  const search = values.search === 'none' ? null : values.search
  const isStored = search !== null && search === access.searchProvider

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input) return
    if (Object.keys(input).length === 0) return onDone()
    run({
      ...{ method: 'PATCH', path: '/web-access', body: input, schema: WebAccessSchema },
      success: 'Web access saved',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <Field
        {...field('domains')}
        label="Allowed domains"
        hint="One on each line, with everything below it. Empty allows all public pages. A list also keeps a page from leading an assistant to an address that collects what it sends."
      >
        {(control) => (
          <Textarea
            {...control}
            value={values.domains}
            placeholder={'nodejs.org\ndeveloper.mozilla.org'}
            autoCapitalize="none"
            spellCheck={false}
            onChange={({ target }) => set({ domains: target.value })}
          />
        )}
      </Field>
      <ChoiceSelect<WebValues['search']>
        id={`${id}-search`}
        label="Search with"
        className="w-full"
        choices={CHOICES}
        value={values.search}
        onChange={(next) => next && set({ search: next, key: '' })}
      />
      {search && !access.canStoreKey && (
        <p className="text-sm text-muted-foreground">
          This server cannot store keys yet. Its operator has to set REPO_CREDENTIAL_KEY.
        </p>
      )}
      {search && (
        <Field
          {...field('key')}
          label={isStored ? 'New key' : 'Key'}
          required={!isStored}
          hint={isStored ? 'Leave it empty to keep the stored one.' : 'It is stored encrypted and never shown again.'}
        >
          {/* Not a password of this site, so no password manager should offer or keep one. */}
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="new-password"
              value={values.key}
              onChange={({ target }) => set({ key: target.value })}
            />
          )}
        </Field>
      )}
      {search && (
        <a
          href={SEARCHES[search].keyUrl}
          target="_blank"
          rel="noreferrer"
          className="block w-fit text-sm underline underline-offset-4"
        >
          Get a key from {SEARCHES[search].label}
        </a>
      )}
      <FormEnd notice={notice} busy={busy} submit="Save" />
    </form>
  )
}
