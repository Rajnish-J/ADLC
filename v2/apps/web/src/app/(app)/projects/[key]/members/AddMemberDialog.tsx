'use client'
// Adds someone of the organization to the project. On phones the dialog is a sheet at the bottom.
import { assignableRoles, type Actor, type ProjectRole } from '@adlc/contracts'
import { UserPlus } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { SearchSelect, type SearchItem } from '../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  PHONE_SHEET,
} from '../../../../../components/ui/dialog.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { RoleSelect } from './RoleSelect.tsx'

interface AddMemberDialogProps {
  projectKey: string
  actor: Actor
  /** Who can be added, by email. */
  people: SearchItem[]
}

export function AddMemberDialog({ projectKey, actor, people }: AddMemberDialogProps) {
  const { busy, run } = useApiAction()
  const [open, setOpen] = useState(false)
  const [person, setPerson] = useState<SearchItem | null>(null)
  const [role, setRole] = useState<ProjectRole>('developer')
  const [notice, setNotice] = useState<string | null>(null)

  function toggle(next: boolean) {
    setOpen(next)
    setPerson(null)
    setRole('developer')
    setNotice(null)
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!person) {
      setNotice('Pick a person from the list.')
      return
    }
    setNotice(null)
    run({
      method: 'POST',
      path: `/projects/${projectKey}/members`,
      body: { email: person.value, role },
      success: 'Member added',
      onSuccess: () => toggle(false),
      onProblem: setNotice,
    })
  }

  return (
    <Dialog open={open} onOpenChange={toggle}>
      <DialogTrigger
        render={
          <Button>
            <UserPlus aria-hidden /> Add member
          </Button>
        }
      />
      <DialogContent className={`sm:max-w-md ${PHONE_SHEET}`}>
        <DialogHeader>
          <DialogTitle>Add member</DialogTitle>
          <DialogDescription>
            Anyone who has signed in to your organization can be added. They can open the project right away.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={add} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-member">
              Person <span className="text-destructive">*</span>
            </Label>
            <SearchSelect
              id="new-member"
              what="person"
              items={people}
              value={person}
              onChange={setPerson}
              placeholder="Search by name or email"
              empty={people.length === 0 ? 'Everyone in your organization is a member already.' : 'Nobody found.'}
              disabled={busy}
              invalid={notice !== null && !person}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-member-role">Role</Label>
            <RoleSelect
              id="new-member-role"
              roles={assignableRoles(actor)}
              value={role}
              disabled={busy}
              onChange={setRole}
            />
          </div>
          {notice && (
            <p role="alert" className="text-sm text-destructive">
              {notice}
            </p>
          )}
          <DialogFooter className="max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button type="submit" disabled={busy}>
              {busy ? 'Adding...' : 'Add'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
