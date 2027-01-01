'use client'
// Opens VS Code in the folder of the project, with the project, the story or the run (#238). A browser does not tell
// whether VS Code came up, so the page always says what to do when it did not.
import { openLinkFor, openPageFor, type OpenTarget } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import { CodeXml, Link2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../../../components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../../../../components/ui/dialog.tsx'
import { copyText } from '../../../../../lib/copyText.ts'

const openVsCode = (target: OpenTarget) => window.location.assign(openLinkFor(window.location.origin, target))

/** The button for the header of a page. */
export function OpenInVsCode({ target }: { target: OpenTarget }) {
  const [isOpen, setIsOpen] = useState(false)
  const start = () => {
    setIsOpen(true)
    openVsCode(target)
  }
  return (
    <>
      <Button variant="outline" onClick={start}>
        <CodeXml aria-hidden /> Open in VS Code
      </Button>
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>VS Code is opening</DialogTitle>
            <DialogDescription>The browser may ask first. You can close this when VS Code is there.</DialogDescription>
          </DialogHeader>
          <OpenHelp target={target} action="Try again" />
        </DialogContent>
      </Dialog>
    </>
  )
}

/** @param action What the button that opens VS Code says. */
export function OpenHelp({ target, action }: { target: OpenTarget; action: string }) {
  return (
    <div className="max-w-2xl space-y-4 text-sm">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => openVsCode(target)}>
          <CodeXml aria-hidden /> {action}
        </Button>
        <Button variant="outline" onClick={() => void copyText(window.location.origin + openPageFor(target), 'Link')}>
          <Link2 aria-hidden /> Copy link
        </Button>
      </div>
      <div className="space-y-2">
        <h2 className="font-medium">Nothing opens?</h2>
        <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>
            Install{' '}
            <a
              href="https://code.visualstudio.com/download"
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              VS Code
            </a>
            , version 1.101 or later.
          </li>
          <li>
            Ask the people who run {PLATFORM_NAME} for the file of the extension, which ends in <code>.vsix</code>. In
            VS Code, run <strong>Extensions: Install from VSIX</strong> and choose it.
          </li>
          <li>Come back here and press {action}. VS Code asks you to sign in the first time.</li>
        </ol>
      </div>
    </div>
  )
}
