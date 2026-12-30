import { scoreHint, ScorecardSchema, type Scorecard } from '@adlc/contracts'
import { useEffect, useState } from 'react'
import { callApi } from '../../../../../lib/callApi.ts'

/** What the scorecard says about a coding agent, for somebody who picks one. Null while it is not known. */
export function useScoreHints(projectKey: string, isAllowed: boolean): (harness: string) => string | null {
  const [card, setCard] = useState<Scorecard | null>(null)
  useEffect(() => {
    if (!isAllowed) return
    let isHere = true
    // It is only a hint, so without it the person picks as before.
    void callApi('GET', `/projects/${projectKey}/quality/scorecard?by=harness`, { schema: ScorecardSchema }).then(
      ({ data }) => {
        if (isHere && data) setCard(data)
      },
    )
    return () => {
      isHere = false
    }
  }, [projectKey, isAllowed])
  return (harness) => {
    const row = card?.rows.find(({ name }) => name === harness)
    return row ? scoreHint(row, card!.days) : null
  }
}
