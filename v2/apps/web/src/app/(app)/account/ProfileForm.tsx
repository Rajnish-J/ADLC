'use client'
import { useState, type FormEvent } from 'react'
import { Field } from '../../../components/FormDialog.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Input } from '../../../components/ui/input.tsx'
import { useApiAction } from '../../../hooks/use-api-action.ts'
import { toProfileInput } from './account.ts'

export function ProfileForm({ displayName }: { displayName: string }) {
  const { busy, run } = useApiAction()
  const [name, setName] = useState(displayName)
  const [tried, setTried] = useState(false)
  const { input, errors } = toProfileInput({ displayName: name })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    if (input) run({ method: 'PATCH', path: '/me', body: input, success: 'Profile updated' })
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Field id="display-name" label="Name" required error={tried ? errors?.displayName : undefined}>
        {(control) => (
          <Input {...control} autoComplete="name" value={name} onChange={({ target }) => setName(target.value)} />
        )}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={busy || name.trim() === displayName}>
          {busy ? 'Saving...' : 'Save'}
        </Button>
      </div>
    </form>
  )
}
