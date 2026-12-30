import 'server-only'
import { can, type Actor, type Me, type Project } from '@adlc/contracts'
import { redirect } from 'next/navigation'
import { openProject } from '../openProject.ts'
import { governanceHref } from './governance/governance.ts'

/** For the pages about how good the agents are. Who may not see that gets to the page that everybody can see. */
export async function openQuality(me: Me, path: `/projects/${string}`): Promise<{ project: Project; actor: Actor }> {
  const opened = await openProject(me, path)
  if (!can(opened.actor, 'quality.view')) redirect(governanceHref(opened.project.key))
  return opened
}
