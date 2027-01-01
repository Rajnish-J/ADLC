'use client'
import { BranchChoicesSchema, type GitConnection, type RepositoryChoice } from '@adlc/contracts'
import { Link2 } from 'lucide-react'
import { useId, useRef, useState, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { callApi } from '../../../../../lib/callApi.ts'
import { toLinkInput, type LinkValues } from './code.ts'
import { RepositoryPicker } from './RepositoryPicker.tsx'
import { addressOf } from './repositoryChoices.ts'

interface LinkRepositoryProps {
  projectKey: string
  /** The ones that work. Null for someone who may not see them. */
  connections: GitConnection[] | null
  /** Where to come back to after connecting GitHub. */
  returnTo: string
}

export function LinkRepositoryDialog(props: LinkRepositoryProps) {
  return (
    <FormDialog
      trigger={
        <Button>
          <Link2 aria-hidden /> Link repository
        </Button>
      }
      title="Link a repository"
      description="Its code is copied here and kept up to date. A project has one repository."
    >
      {(close) => <LinkForm {...props} onDone={close} />}
    </FormDialog>
  )
}

function LinkForm({ projectKey, connections, returnTo, onDone }: LinkRepositoryProps & { onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [values, setValues] = useState<LinkValues>({ url: '', defaultBranch: '', connectionId: null })
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [chosen, setChosen] = useState<RepositoryChoice | null>(null)
  const [branches, setBranches] = useState<string[]>([])
  const asked = useRef<RepositoryChoice | null>(null)
  const { input, errors } = toLinkInput(values)
  const set = (change: Partial<LinkValues>) => setValues((current) => ({ ...current, ...change }))
  const field = (name: keyof LinkValues) => ({ id: `${id}-${name}`, error: tried ? errors?.[name] : undefined })

  async function choose(choice: RepositoryChoice | null) {
    asked.current = choice
    setChosen(choice)
    setBranches([])
    if (!choice) return
    set({ url: addressOf(choice), defaultBranch: '', connectionId: choice.connectionId })
    const query = new URLSearchParams({ owner: choice.owner, name: choice.name })
    const { data } = await callApi('GET', `/projects/${projectKey}/repository/choices/branches?${query}`, {
      schema: BranchChoicesSchema,
    })
    // Without them, a branch can still be typed. Those of a repository that is not chosen any more are late.
    if (data && asked.current === choice) setBranches(data.names)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input) return
    run({
      method: 'POST',
      path: `/projects/${projectKey}/repository`,
      body: input,
      success: 'Repository linked. Its first sync has started.',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <RepositoryPicker projectKey={projectKey} chosen={chosen} onChoose={choose} returnTo={returnTo} />
      <Field
        {...field('url')}
        label="GitHub address"
        hint="Filled in when you choose one above. A public one also works without a connection."
        required
      >
        {(control) => (
          <Input
            {...control}
            type="url"
            placeholder="https://github.com/octocat/hello-world"
            value={values.url}
            onChange={({ target }) => {
              void choose(null)
              // The connection that was chosen with a repository may not reach another one.
              set({ url: target.value, ...(chosen && { defaultBranch: '', connectionId: null }) })
            }}
          />
        )}
      </Field>
      <Field
        {...field('defaultBranch')}
        label="Default branch"
        hint={
          chosen
            ? `Leave it empty to follow GitHub, which has ${chosen.defaultBranch} now.`
            : 'Leave it empty to follow GitHub.'
        }
      >
        {(control) => (
          <Input
            {...control}
            placeholder={chosen?.defaultBranch ?? 'main'}
            list={`${id}-branches`}
            value={values.defaultBranch}
            onChange={({ target }) => set({ defaultBranch: target.value })}
          />
        )}
      </Field>
      <datalist id={`${id}-branches`}>
        {branches.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {connections ? (
        <ChoiceSelect
          id={`${id}-connection`}
          label="Connection"
          className="w-full"
          choices={[
            { value: null, label: 'Pick one for me' },
            ...connections.map(({ id, name, owner }) => ({ value: id, label: `${name} (${owner})` })),
          ]}
          value={values.connectionId}
          onChange={(connectionId) => set({ connectionId })}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          A private repository needs a Git connection, which an org admin adds in Settings.
        </p>
      )}
      <FormEnd notice={notice} busy={busy} submit="Link repository" />
    </form>
  )
}
