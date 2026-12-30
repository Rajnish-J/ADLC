import { queryOf } from '../../../../../../lib/forms.ts'

/** `run`: the run that somebody came from. */
export const governanceHref = (projectKey: string, run: string | null = null) =>
  `/projects/${projectKey}/quality/governance${queryOf({ run })}`
