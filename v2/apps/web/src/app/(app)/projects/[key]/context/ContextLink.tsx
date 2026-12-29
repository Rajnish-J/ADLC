'use client'
import { BrainCircuit } from 'lucide-react'
import Link from 'next/link.js'
import { buttonVariants } from '../../../../../components/ui/button.tsx'
import { contextHref } from './context.ts'

/** From a story to what an agent would know for it. */
export const ContextLink = ({ projectKey, story }: { projectKey: string; story: number }) => (
  <Link href={contextHref(projectKey, { story })} className={buttonVariants({ variant: 'outline' })}>
    <BrainCircuit aria-hidden /> Context
  </Link>
)
