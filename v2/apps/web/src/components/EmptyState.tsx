import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed bg-card/60 px-4 py-12 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
        <Icon aria-hidden className="size-6" />
      </span>
      <h2 className="text-base font-medium">{title}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{children}</p>
    </div>
  )
}
