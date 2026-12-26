import { can, type Actor, type WorkflowDetail } from '@adlc/contracts'

/** The templates of the platform cannot be changed, only copied. */
export const mayEdit = (actor: Actor, { source }: Pick<WorkflowDetail, 'source'>) =>
  source === 'platform' && can(actor, 'workflow.edit')
