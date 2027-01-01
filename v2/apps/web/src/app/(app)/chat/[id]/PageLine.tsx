// The web page that an assistant read, as a link. Its title is from the page, so the address is always there as well.
import { Globe } from 'lucide-react'

export function PageLine({ url, title }: { url: string; title: string }) {
  return (
    <p className="flex w-fit max-w-full items-center gap-2 text-xs text-muted-foreground">
      <Globe aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">
        Read{' '}
        <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-4">
          {title || url}
        </a>
        {title && ` (${new URL(url).host})`}
      </span>
    </p>
  )
}
