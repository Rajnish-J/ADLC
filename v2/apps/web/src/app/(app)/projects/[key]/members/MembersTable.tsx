'use client'
// The members of a project. Those who may, change roles and remove people here. The API checks it again.
import type { Actor, Member, ProjectRole } from '@adlc/contracts'
import { UserMinus, UsersRound } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useOptimistic, useState } from 'react'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../../components/ui/dialog.tsx'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../../../components/ui/table.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import { day } from '../../../../../lib/format.ts'
import { mayRemove, ownLoss, rolesFor, staysVisible } from './members.ts'
import { RoleSelect } from './RoleSelect.tsx'

interface MembersTableProps {
  projectKey: string
  actor: Actor
  members: Member[]
}

/** A new role, or null to remove the member. */
interface Change {
  member: Member
  to: ProjectRole | null
}

export function MembersTable({ projectKey, actor, members }: MembersTableProps) {
  const router = useRouter()
  const { busy, run } = useApiAction()
  const [shown, show] = useOptimistic(members, (list, { member, to }: Change) =>
    list.flatMap((one) => (one.user.id !== member.user.id ? one : to ? { ...one, role: to } : [])),
  )
  /** Waits for a yes. */
  const [asking, setAsking] = useState<Change | null>(null)

  function apply({ member, to }: Change) {
    const { id, displayName } = member.user
    setAsking(null)
    const common = {
      path: `/projects/${projectKey}/members/${id}`,
      optimistic: () => show({ member, to }),
    } as const
    if (to) {
      run({ ...common, method: 'PATCH', body: { role: to }, success: `${displayName} is now ${to}` })
      return
    }
    const leaves = id === actor.userId && !staysVisible(actor)
    run({
      ...common,
      method: 'DELETE',
      success: `${displayName} removed`,
      onSuccess: () => leaves && router.push('/projects'),
    })
  }

  const change = (member: Member, to: ProjectRole) =>
    ownLoss(actor, member, to) ? setAsking({ member, to }) : apply({ member, to })

  const roleOf = (member: Member) => {
    const roles = rolesFor(actor, member)
    if (roles.length === 0) return <Badge variant="secondary">{member.role}</Badge>
    return (
      <RoleSelect
        label={`Role of ${member.user.displayName}`}
        roles={roles}
        value={member.role}
        disabled={busy}
        onChange={(to) => change(member, to)}
      />
    )
  }
  const removeOf = (member: Member) =>
    mayRemove(actor, member) && (
      <Button
        variant="ghost"
        size="icon"
        disabled={busy}
        aria-label={`Remove ${member.user.displayName}`}
        title={`Remove ${member.user.displayName}`}
        onClick={() => setAsking({ member, to: null })}
      >
        <UserMinus aria-hidden />
      </Button>
    )

  if (shown.length === 0) {
    return (
      <EmptyState icon={UsersRound} title="No members yet">
        The people in this project show up here.
      </EmptyState>
    )
  }
  const loss = asking && ownLoss(actor, asking.member, asking.to)
  return (
    <div className="@container">
      <div className="overflow-hidden rounded-xl border bg-card/80 @max-3xl:hidden">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead className="w-40">Role</TableHead>
              <TableHead className="w-28">Joined</TableHead>
              <TableHead className="w-14">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((member) => (
              <TableRow key={member.user.id}>
                <TableCell className="truncate font-medium" title={member.user.displayName}>
                  {member.user.displayName}
                </TableCell>
                <TableCell className="truncate text-muted-foreground" title={member.user.email}>
                  {member.user.email}
                </TableCell>
                <TableCell>{roleOf(member)}</TableCell>
                <TableCell className="text-muted-foreground tabular-nums">{day(member.createdAt)}</TableCell>
                <TableCell className="text-right">{removeOf(member)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="@3xl:hidden">
        <RowList>
          {shown.map((member) => (
            <Row key={member.user.id} title={member.user.displayName} meta={member.user.email}>
              {roleOf(member)}
              {removeOf(member)}
            </Row>
          ))}
        </RowList>
      </div>
      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {asking?.to
                ? `Change your own role to ${asking.to}?`
                : `Remove ${asking?.member.user.displayName} from ${projectKey}?`}
            </DialogTitle>
            <DialogDescription>
              {loss ?? 'They lose access to this project. Stories assigned to them stay assigned.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button variant="destructive" onClick={() => asking && apply(asking)}>
              {asking?.to ? 'Change role' : 'Remove member'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
