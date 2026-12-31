'use client'
// A run in short, and the mistakes that rules found in it. Each sentence leads to the events it comes from.
import {
  evidenceSettingsOf,
  SUMMARY_PARTS,
  WrittenSummarySchema,
  type Project,
  type RecordingAbout,
  type RecordingInsights,
  type RunPattern,
  type SummarySentence,
} from '@adlc/contracts'
import { useState } from 'react'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { PatternActions, type PatternHelp } from '../PatternActions.tsx'
import { besidePatterns, PART_WORDS, PATTERN_WORDS } from '../patterns.ts'
import { counted } from '../recordings.ts'

interface InsightsProps {
  project: Pick<Project, 'key' | 'settings'>
  about: RecordingAbout
  insights: RecordingInsights
  help: PatternHelp
  /** Shows an event in the timeline. */
  onPick: (seq: number) => void
}

export function Insights({ project, about, insights, help, onPick }: InsightsProps) {
  // Never folded away: a run can have succeeded because its tests are gone.
  const removed = insights.patterns.filter(({ kind }) => kind === 'tests_removed')
  const others = insights.patterns.filter(({ kind }) => kind !== 'tests_removed')
  const [written, setWritten] = useState<SummarySentence[] | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, run } = useApiAction()
  const facts = besidePatterns(insights)
  const mayWrite = about.canReadOutput && evidenceSettingsOf(project.settings).evidenceToAi

  function write() {
    setNotice(null)
    run({
      method: 'POST',
      path: `/projects/${project.key}/runs/${about.run.id}/recording/summary`,
      schema: WrittenSummarySchema,
      onSuccess: ({ summary }) =>
        summary.length > 0
          ? setWritten(summary)
          : setNotice('The AI provider gave no answer that names its facts. The list of facts is still here.'),
      onProblem: setNotice,
    })
  }

  const listOf = (patterns: RunPattern[]) => (
    <ul className="divide-y">
      {patterns.map((pattern) => (
        <li key={`${pattern.kind} ${pattern.subject}`} className="space-y-2 px-4 py-3">
          <p className="text-sm break-words">
            <Badge variant={pattern.kind === 'tests_removed' ? 'destructive' : 'outline'} className="mr-1">
              {PATTERN_WORDS[pattern.kind]}
            </Badge>{' '}
            {pattern.text} <Moments seqs={pattern.seqs} onPick={onPick} />
          </p>
          <PatternActions
            projectKey={project.key}
            pattern={pattern}
            agentSlugs={pattern.agentSlug === null ? [] : [pattern.agentSlug]}
            storyId={about.run.storyId}
            {...help}
          />
        </li>
      ))}
    </ul>
  )

  return (
    <>
      {removed.length > 0 && (
        <section aria-label="Tests removed or skipped" className="rounded-xl border border-destructive/40 bg-card/80">
          {listOf(removed)}
        </section>
      )}
      {(facts.length > 0 || others.length > 0) && (
        <details className="rounded-xl border bg-card/80">
          <summary className="cursor-pointer px-4 py-3 text-sm">
            <span className="font-medium">The run in short</span>{' '}
            <span className="text-muted-foreground">{countsOf(facts, others.length)}</span>
          </summary>
          {facts.length > 0 && (
            <div className="space-y-3 border-t px-4 py-3">
              <Sentences sentences={written ?? facts} onPick={onPick} />
              {written && (
                <p className="text-xs text-muted-foreground">
                  Written by AI from the facts of this run. Follow the links to check it.
                </p>
              )}
              {notice && (
                <p role="alert" className="text-sm text-destructive">
                  {notice}
                </p>
              )}
              {written ? (
                <Button variant="outline" size="sm" onClick={() => setWritten(null)}>
                  Show the facts
                </Button>
              ) : (
                mayWrite && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={write}>
                    {busy ? 'Writing...' : 'Write it with AI'}
                  </Button>
                )
              )}
            </div>
          )}
          {others.length > 0 && (
            <section aria-label="Mistakes to learn from" className="border-t">
              <h4 className="px-4 pt-3 text-xs font-medium text-muted-foreground">Mistakes to learn from</h4>
              {listOf(others)}
            </section>
          )}
        </details>
      )}
    </>
  )
}

function countsOf(facts: SummarySentence[], mistakes: number): string {
  const wrong = facts.filter(({ part }) => part === 'wrong').length
  const left = facts.filter(({ part }) => part === 'left').length
  return [
    wrong === 0 ? 'nothing went wrong' : `${counted(wrong, 'thing')} went wrong`,
    ...(left > 0 ? [`${counted(left, 'thing')} left`] : []),
    ...(mistakes > 0 ? [`${counted(mistakes, 'mistake')} to learn from`] : []),
  ].join(', ')
}

function Sentences({ sentences, onPick }: { sentences: SummarySentence[]; onPick: (seq: number) => void }) {
  return SUMMARY_PARTS.map((part) => {
    const said = sentences.filter((sentence) => sentence.part === part)
    if (said.length === 0) return null
    return (
      <div key={part} className="space-y-1">
        <h5 className="text-xs font-medium text-muted-foreground">{PART_WORDS[part]}</h5>
        <ul className="space-y-1 text-sm">
          {said.map(({ text, seqs }) => (
            <li key={text} className="break-words">
              {text} <Moments seqs={seqs} onPick={onPick} />
            </li>
          ))}
        </ul>
      </div>
    )
  })
}

/** Leads to the first event of a sentence, then to the next one with each click. */
function Moments({ seqs, onPick }: { seqs: readonly number[]; onPick: (seq: number) => void }) {
  const [next, setNext] = useState(0)
  const seq = seqs[next]
  if (seq === undefined) return null
  return (
    <button
      type="button"
      className="text-muted-foreground underline underline-offset-4 hover:no-underline"
      onClick={() => {
        onPick(seq)
        setNext((next + 1) % seqs.length)
      }}
    >
      {seqs.length === 1 ? 'Show it' : `Show ${next + 1} of ${seqs.length}`}
    </button>
  )
}
