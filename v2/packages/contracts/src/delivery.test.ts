import { expect, it } from 'vitest'
import { DELIVERY_PROBLEMS, explainDeliveryProblem } from './delivery.js'

it('says for each problem what is wrong and what to do', () => {
  for (const problem of DELIVERY_PROBLEMS) {
    for (const connection of ['app_installation', 'pat', null] as const) {
      for (const part of ['ci', 'deployments'] as const) {
        const { what, todo } = explainDeliveryProblem(problem, part, connection)
        expect(what).toMatch(/\.$/)
        expect(todo).toMatch(/\.$/)
        // Nothing here ever needs to write.
        expect(what + todo).not.toMatch(/read and write/)
      }
    }
  }
})

it('names the right that is missing', () => {
  expect(explainDeliveryProblem('missing_rights', 'ci', 'pat').todo).toContain('"Actions: read-only"')
  expect(explainDeliveryProblem('missing_rights', 'deployments', 'app_installation').todo).toContain(
    '"Deployments: read-only"',
  )
})
