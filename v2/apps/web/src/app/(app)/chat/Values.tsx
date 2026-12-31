// Shows data as it is: every field, with nothing left out, because the person approves exactly this. Text is never read
// as Markdown or HTML.
import { fieldName } from './chat.ts'

export function Values({ data }: { data: Record<string, unknown> }) {
  const fields = Object.entries(data)
  if (fields.length === 0) return <p className="text-sm text-muted-foreground">Nothing.</p>
  return (
    <dl className="space-y-2 text-sm">
      {fields.map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground first-letter:uppercase">{fieldName(name)}</dt>
          <dd className="min-w-0">
            <Value value={value} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Value({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-muted-foreground">none</span>
  if (value === '') return <span className="text-muted-foreground">empty</span>
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-muted-foreground">none</span>
    return (
      <ol className="list-decimal space-y-1 pl-5">
        {value.map((one, i) => (
          <li key={i}>
            <Value value={one} />
          </li>
        ))}
      </ol>
    )
  }
  if (typeof value === 'object') {
    return (
      <div className="border-l pl-3">
        <Values data={value as Record<string, unknown>} />
      </div>
    )
  }
  return <span className="break-words whitespace-pre-wrap">{String(value)}</span>
}
