'use client'
import { TriangleAlert } from 'lucide-react'
import { Button } from '../../components/ui/button.tsx'
import { Card, CardContent } from '../../components/ui/card.tsx'

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="p-4 md:p-6">
      <Card>
        <CardContent className="flex flex-col items-start gap-3">
          <TriangleAlert aria-hidden className="size-6 text-destructive" />
          <p role="alert">This page did not load. Try again.</p>
          {error.digest && <p className="text-xs text-muted-foreground">Reference: {error.digest}</p>}
          <Button onClick={reset}>Try again</Button>
        </CardContent>
      </Card>
    </div>
  )
}
