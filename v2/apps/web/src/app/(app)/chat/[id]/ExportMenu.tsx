'use client'
// Takes the whole chat along, as Markdown.
import { Download } from 'lucide-react'
import { Button } from '../../../../components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../../components/ui/dropdown-menu.tsx'
import { fileName } from '../answers.ts'
import { copyText } from '../../../../lib/copyText.ts'

export function ExportMenu({
  title,
  transcript,
  disabled,
}: {
  title: string
  transcript: () => string
  disabled: boolean
}) {
  function download() {
    const url = URL.createObjectURL(new Blob([transcript()], { type: 'text/markdown;charset=utf-8' }))
    Object.assign(document.createElement('a'), { href: url, download: fileName(title) }).click()
    setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size="sm" className="ml-auto" disabled={disabled}>
            <Download aria-hidden /> Export
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onClick={() => void copyText(transcript(), 'Chat')}>Copy the whole chat</DropdownMenuItem>
        <DropdownMenuItem onClick={download}>Download as Markdown</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
