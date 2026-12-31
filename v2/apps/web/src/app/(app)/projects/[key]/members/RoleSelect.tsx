'use client'
import type { ProjectRole } from '@adlc/contracts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../../../components/ui/select.tsx'

interface RoleSelectProps {
  id?: string
  /** For screen readers, when there is no label. */
  label?: string
  roles: readonly ProjectRole[]
  value: ProjectRole
  disabled?: boolean
  onChange: (role: ProjectRole) => void
}

export function RoleSelect({ id, label, roles, value, disabled, onChange }: RoleSelectProps) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(role) => role && role !== value && onChange(role)}>
      <SelectTrigger id={id} aria-label={label} className="w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {roles.map((role) => (
          <SelectItem key={role} value={role}>
            {role}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
