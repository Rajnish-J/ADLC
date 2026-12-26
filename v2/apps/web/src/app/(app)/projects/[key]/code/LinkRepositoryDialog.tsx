'use client'
import type { GitConnection } from '@adlc/contracts'
import { Link2 } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { Field, FormDialog, FormEnd } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { toLinkInput, type LinkValues } from './code.ts'

interface LinkRepositoryProps {
  projectKey: string
  /** The ones that work. Null for someone who may not see them. */
  connections: GitConnection[] | null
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

function LinkForm({ projectKey, connections, onDone }: LinkRepositoryProps & { onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [values, setValues] = useState<LinkValues>({ url: '', defaultBranch: '', connectionId: null })
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { input, errors } = toLinkInput(values)
  const set = (change: Partial<LinkValues>) => setValues((current) => ({ ...current, ...change }))
  const field = (name: keyof LinkValues) => ({ id: `${id}-${name}`, error: tried ? errors?.[name] : undefined })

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
      <Field {...field('url')} label="GitHub address" required>
        {(control) => (
          <Input
            {...control}
            type="url"
            placeholder="https://github.com/octocat/hello-world"
            value={values.url}
            onChange={({ target }) => set({ url: target.value })}
          />
        )}
      </Field>
      <Field {...field('defaultBranch')} label="Default branch" hint="Leave it empty to follow GitHub.">
        {(control) => (
          <Input
            {...control}
            placeholder="main"
            value={values.defaultBranch}
            onChange={({ target }) => set({ defaultBranch: target.value })}
          />
        )}
      </Field>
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
