import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { PLATFORM_NAME } from '@adlc/core'

export const metadata: Metadata = { title: PLATFORM_NAME }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
