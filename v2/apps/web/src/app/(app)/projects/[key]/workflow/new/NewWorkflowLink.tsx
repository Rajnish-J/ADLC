'use client'
import { Plus } from 'lucide-react'
import Link from 'next/link.js'
import { buttonVariants } from '../../../../../../components/ui/button.tsx'

export const NewWorkflowLink = ({ projectKey }: { projectKey: string }) => (
  <Link href={`/projects/${projectKey}/workflow/new`} className={buttonVariants()}>
    <Plus aria-hidden /> New workflow
  </Link>
)
