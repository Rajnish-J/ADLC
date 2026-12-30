// One debug session: the cause first, then what failed, the evidence, and what is known from before.
import {
  evidenceSettingsOf,
  testsLinkFor,
  type Actor,
  type DebugSessionDetail,
  type Project,
  type TestCase,
} from '@adlc/contracts'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { Button } from '../../../../../../components/ui/button.tsx'
import { duration, minute } from '../../../../../../lib/format.ts'
import { Part } from '../../stories/[number]/Part.tsx'
import { recordingHref } from '../../recordings/recordings.ts'
import { LongText } from '../../workflow/runs/[runId]/LongText.tsx'
import {
  flakyText,
  isBusy,
  isClosed,
  NO_AI_WORDS,
  resultOf,
  STATUS_WORDS,
  titleOf,
  TRIGGER_WORDS,
  whyNotAgain,
} from '../debug.ts'
import { DebugStatusBadge } from '../DebugChips.tsx'
import { Causes } from './Causes.tsx'
import { LikeFailures } from './LikeFailures.tsx'
import { SessionActions } from './SessionActions.tsx'

interface SessionViewProps {
  project: Project
  actor: Actor
  detail: DebugSessionDetail
  /** Names by user id. */
  people: Record<string, string>
}

const LINK = 'underline underline-offset-4 hover:no-underline'

export function SessionView({ project, actor, detail, people }: SessionViewProps) {
  const { session, run, story, testRun, failures, diagnoses, flaky, seenBefore, canReadOutput, canWork } = detail
  const { key } = project
  const path = `/projects/${key}/debug/sessions/${session.id}` as const
  const page = `/projects/${key}` as const
  const diagnosis = diagnoses[0]
  // The recording opens where it failed: at the last failed test that the diagnosis names.
  const moment = diagnosis?.timeline.findLast(({ source, seq }) => source === 'test' && seq !== null)?.seq ?? undefined
  const personOf = (id: string | null) => (id && people[id]) || 'someone who is not a member now'
  const notAgain = testRun && whyNotAgain(run.status, run.userId === actor.userId)
  return (
    <>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-lg font-semibold tracking-tight break-words">{titleOf(detail)}</h3>
          <DebugStatusBadge status={session.status} />
        </div>
        <p className="text-sm break-words text-muted-foreground tabular-nums">
          {story && (
            <>
              <Link href={`${page}/stories/${story.number}`} className="hover:underline">
                {story.key} {story.title}
              </Link>
              ,{' '}
            </>
          )}
          {run.workflowName}. {TRIGGER_WORDS[session.trigger]}, {minute(session.createdAt)}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {canWork && !isClosed(session.status) && (
            <SessionActions path={path} canLookAgain={session.status === 'diagnosed'} />
          )}
          {testRun && notAgain === null && (
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={testsLinkFor(key, session.runId, testRun.name)} />}
            >
              Run the tests again in VS Code
            </Button>
          )}
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href={`${page}/workflow/runs/${session.runId}`} />}
          >
            Open the run
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={
              <Link href={recordingHref(key, session.runId, moment === undefined ? undefined : { seq: moment })} />
            }
          >
            Open the recording
          </Button>
        </div>
        {notAgain && canWork && <p className="text-xs text-muted-foreground">{notAgain}</p>}
        {session.closedAt && (
          <p className="max-w-3xl text-sm break-words whitespace-pre-wrap">
            {session.status === 'resolved' ? 'Solved' : 'Dismissed'}
            {session.closedBy && ` by ${personOf(session.closedBy)}`}, {minute(session.closedAt)}
            {session.resolution && `: ${session.resolution}`}
          </p>
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          {diagnosis ? (
            <>
              {diagnosis.noAiReason && (
                <p className="text-sm text-muted-foreground">{NO_AI_WORDS[diagnosis.noAiReason]}</p>
              )}
              {isBusy(session.status) && (
                <Looking>Looking for the cause again. This is the answer from before.</Looking>
              )}
              {/* A new diagnosis has other evidence, so nothing of the old one stays open. */}
              <Causes key={diagnosis.id} path={path} diagnosis={diagnosis} canRate={canWork} />
            </>
          ) : (
            <Part title="Likely cause">
              <NoDiagnosis status={session.status} canReadOutput={canReadOutput} />
            </Part>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <Part title="What failed" count={testRun ? resultOf(testRun) : ''}>
            {testRun?.problem && <p className="text-sm break-words">{testRun.problem}</p>}
            {failures.length > 0 ? (
              <ul className="divide-y divide-border/60">
                {failures.map((failure) => (
                  <li key={failure.seq} className="space-y-2 py-3 first:pt-0 last:pb-0">
                    <Failure failure={failure} />
                  </li>
                ))}
              </ul>
            ) : (
              !testRun?.problem && (
                <p className="text-sm text-muted-foreground">
                  {testRun ? 'No single test is named.' : 'It is not about a test run, but about what the run did.'}
                </p>
              )
            )}
            {failures.length > 0 && failures.every(({ error }) => error === null) && (
              <p className="text-xs text-muted-foreground">
                <WhyNoText project={project} canReadOutput={canReadOutput} />
              </p>
            )}
          </Part>
          {flaky.length > 0 && (
            <Part title="Known to be flaky">
              <ul className="space-y-2 text-sm">
                {flaky.map((test) => (
                  <li key={JSON.stringify([test.file, test.name])} className="break-words">
                    <span className="font-medium">{test.name}</span> {flakyText(test)}.
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                The failure can still be real.{' '}
                <Link href={`${page}/debug?view=flaky`} className={LINK}>
                  All flaky tests
                </Link>
              </p>
            </Part>
          )}
          <Part title="Seen before">
            {seenBefore.length === 0 ? (
              <p className="text-sm text-muted-foreground">This failure is new in this project.</p>
            ) : (
              <ul className="divide-y divide-border/60">
                {seenBefore.map((before) => (
                  <li key={before.sessionId} className="space-y-1 py-2 text-sm first:pt-0 last:pb-0">
                    <Link href={`${page}/debug/${before.sessionId}`} className={`${LINK} break-words`}>
                      {before.story ? `${before.story.key} ${before.story.title}` : before.workflowName}
                    </Link>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {STATUS_WORDS[before.status]}, {minute(before.createdAt)}
                    </p>
                    {before.resolution && <p className="break-words whitespace-pre-wrap">{before.resolution}</p>}
                  </li>
                ))}
              </ul>
            )}
            {canReadOutput && <LikeFailures projectKey={key} path={path} />}
          </Part>
          {testRun && (
            <Part title="Test run">
              <dl className="space-y-3 text-sm">
                <Fact name="Command">{testRun.command ? `${testRun.name}: ${testRun.command}` : testRun.name}</Fact>
                <Fact name="Result">
                  {testRun.passed} passed, {testRun.failed} failed, {testRun.skipped} skipped
                  {testRun.isPartial && '. Only some of the test files ran'}
                </Fact>
                <Fact name="Exit code">{testRun.exitCode ?? 'None, it was stopped'}</Fact>
                {testRun.isHealthy !== null && (
                  <Fact name="Health address after the tests">
                    {testRun.isHealthy ? 'It answered' : 'It did not answer'}
                  </Fact>
                )}
                <Fact name="Took">{duration(testRun.startedAt, testRun.finishedAt)}</Fact>
                {testRun.commitSha && <Fact name="Commit">{testRun.commitSha.slice(0, 7)}</Fact>}
              </dl>
            </Part>
          )}
        </div>
      </div>
    </>
  )
}

const Looking = ({ children }: { children: ReactNode }) => (
  <p role="status" className="text-sm text-muted-foreground">
    {children}
  </p>
)

function NoDiagnosis({
  status,
  canReadOutput,
}: {
  status: DebugSessionDetail['session']['status']
  canReadOutput: boolean
}) {
  if (!canReadOutput) {
    return <Looking>You can see that it failed, but not why: the diagnosis quotes output and logs of the run.</Looking>
  }
  if (isBusy(status)) return <Looking>Looking for the cause. This page shows it as soon as it is there.</Looking>
  return <Looking>The diagnosis was deleted together with the evidence it was made from.</Looking>
}

/** Why no failure has its error. */
function WhyNoText({ project, canReadOutput }: { project: Project; canReadOutput: boolean }) {
  if (!canReadOutput) return 'The errors are only for people who may read output.'
  if (evidenceSettingsOf(project.settings).evidenceCapture === 'extended') {
    return 'The errors were not reported, or they were deleted at their end date.'
  }
  return (
    <>
      This project records only facts, so the errors are not here. The owner can change that in the{' '}
      <Link href={`/projects/${project.key}/settings`} className={LINK}>
        settings
      </Link>
      .
    </>
  )
}

function Failure({ failure: { name, file, line, error, stack, retries } }: { failure: TestCase }) {
  return (
    <>
      <div className="min-w-0">
        <p className="text-sm font-medium break-words">{name ?? 'The file could not be loaded'}</p>
        <p className="font-mono text-xs break-words text-muted-foreground">
          {[file && `${file}${line ? `:${line}` : ''}`, retries > 0 && `tried ${retries + 1} times`]
            .filter(Boolean)
            .join(', ')}
        </p>
      </div>
      {error && <LongText label="Error" text={stack ? `${error}\n\n${stack}` : error} />}
    </>
  )
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="break-words tabular-nums">{children}</dd>
    </div>
  )
}
