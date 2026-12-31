'use client'
import { TriangleAlert } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { Button } from '../../components/ui/button.tsx'
import { Card, CardContent } from '../../components/ui/card.tsx'

export function SectionError({ title }: { title: string }) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3">
        <TriangleAlert aria-hidden className="size-6 text-destructive" />
        <p role="alert">{title} couldn&apos;t be loaded. The rest of the page is up to date.</p>
        <Button variant="outline" disabled={busy} onClick={() => startTransition(() => router.refresh())}>
          {busy ? 'Retrying...' : 'Retry'}
        </Button>
      </CardContent>
    </Card>
  )
}
