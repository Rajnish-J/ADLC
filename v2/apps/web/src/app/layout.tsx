import type { Metadata, Viewport } from 'next'
import { Poppins, Ubuntu } from 'next/font/google'
import type { ReactNode } from 'react'
import { PLATFORM_NAME } from '@adlc/core'
import { ThemeProvider } from '../components/theme/ThemeProvider.tsx'
import { Toaster } from '../components/ui/sonner.tsx'
import { TooltipProvider } from '../components/ui/tooltip.tsx'
import './globals.css'

// next/font reads these calls as text, so each needs its own literal list.
const ubuntu = Ubuntu({ subsets: ['latin'], weight: ['300', '400', '500', '700'], variable: '--font-ubuntu' })
const poppins = Poppins({
  subsets: ['latin'],
  weight: ['300', '400', '500', '700'],
  preload: false,
  variable: '--font-poppins',
})

export const metadata: Metadata = { title: { default: PLATFORM_NAME, template: `%s · ${PLATFORM_NAME}` } }
// Lets the dock keep clear of a phone's home indicator.
export const viewport: Viewport = { viewportFit: 'cover' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The appearance script changes <html> before React loads.
    <html lang="en" className={`${ubuntu.variable} ${poppins.variable}`} suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <TooltipProvider delay={0}>{children}</TooltipProvider>
          <Toaster position="bottom-right" mobileOffset={{ bottom: 'var(--dock-clearance)' }} />
        </ThemeProvider>
      </body>
    </html>
  )
}
