'use client'
// The zip of a branch. It is asked first whether that works, because a download that fails says nothing about why.
import { API_BASE_PATH } from '@adlc/contracts'
import { Download } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../../../components/ui/button.tsx'
import { callApi } from '../../../../../lib/callApi.ts'

export function DownloadButton({ projectKey, branch }: { projectKey: string; branch: string }) {
  const [busy, setBusy] = useState(false)

  async function download() {
    setBusy(true)
    const query = new URLSearchParams({ branch })
    const path = `/projects/${projectKey}/repository/archive?${query}` as const
    const { problem } = await callApi('GET', `${path}&check=true`)
    setBusy(false)
    if (problem !== undefined) return void toast.error(problem)
    // Not by going there: that would ask somebody with unsaved changes whether they want to leave.
    const link = document.createElement('a')
    link.href = API_BASE_PATH + path
    link.download = ''
    link.click()
  }

  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={download}
      title="What is committed on this branch at GitHub, without drafts"
    >
      <Download aria-hidden /> Download as ZIP
    </Button>
  )
}
