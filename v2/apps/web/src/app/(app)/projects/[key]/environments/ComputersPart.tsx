// The computers of the person who looks, and what runs on them. Nobody else sees them.
import { environmentLinkFor, type CheckItem, type EnvironmentCheck, type MyComputers } from '@adlc/contracts'
import Link from 'next/link.js'
import { minute } from '../../../../../lib/format.ts'
import { Part } from '../stories/[number]/Part.tsx'
import {
  environmentSign,
  isRunning,
  nameOfComputer,
  PLATFORM_NAMES,
  presence,
  sortItems,
  things,
  type Sign,
} from './environments.ts'
import { SignBadge } from './SignBadge.tsx'

const LINK = 'underline underline-offset-4 hover:no-underline'
const TEXT = 'text-sm text-muted-foreground'

export function ComputersPart({ projectKey, computers }: { projectKey: string; computers: MyComputers['computers'] }) {
  const check = (
    <a href={environmentLinkFor(projectKey)} className={`${LINK} text-foreground`}>
      Check this computer in VS Code
    </a>
  )
  return (
    <Part title="My computers">
      <p className={TEXT}>Only you see your computers. {computers.length > 0 && <>{check}.</>}</p>
      {computers.length === 0 ? (
        <p className="text-sm">
          None of your computers was checked for this project yet. Open the project in VS Code with the ADLC extension,
          and then: {check}.
        </p>
      ) : (
        <ul className="divide-y divide-border/60">
          {computers.map(({ lastCheck, ...computer }) => (
            <li key={computer.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-medium break-all">{computer.name}</h4>
                <span className="text-xs text-muted-foreground">{PLATFORM_NAMES[computer.platform]}</span>
                <SignBadge {...presence(computer)} />
              </div>
              {lastCheck ? (
                <Check check={lastCheck} />
              ) : (
                <p className={TEXT}>It was not checked for this project yet.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Part>
  )
}

/** What a check found, with what to do about it. Also for the run that waits for it. */
export function Check({ check }: { check: EnvironmentCheck }) {
  const { wrong, notes, fine } = sortItems(check.items)
  const sign: Sign = check.passed
    ? { text: 'ready', tone: 'good' }
    : { text: `${things(wrong.length, 'thing')} to fix`, tone: 'bad' }
  return (
    <div className="space-y-2 text-sm">
      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
        <SignBadge {...sign} />
        <span className="break-words">
          Checked {minute(check.checkedAt)} in the folder {check.folderName}
        </span>
      </p>
      {wrong.length > 0 && <Items label="To fix" items={wrong} />}
      {notes.length > 0 && <Items label="Good to know" items={notes} />}
      {fine > 0 && <p className="text-xs text-muted-foreground">{things(fine, 'other thing')} in order.</p>}
    </div>
  )
}

const Items = ({ label, items }: { label: string; items: CheckItem[] }) => (
  <ul aria-label={label} className="divide-y divide-border/60 rounded-md border">
    {items.map(({ kind, name, status, detail, fix }, at) => (
      <li key={at} className="space-y-0.5 px-3 py-2">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium break-all">{name}</span>
          <span className="text-xs text-muted-foreground">
            {status === 'missing' ? `${kind} is missing` : status === 'problem' ? `${kind} has a problem` : kind}
          </span>
        </p>
        {detail && <p className="text-xs break-words text-muted-foreground">{detail}</p>}
        {fix && <p className="break-words">{fix}</p>}
      </li>
    ))}
  </ul>
)

export function RunningPart({ projectKey, mine }: { projectKey: string; mine: MyComputers }) {
  const { environments } = mine
  return (
    <Part title="Running for me" count={things(environments.filter(isRunning).length, 'environment')}>
      {environments.length === 0 ? (
        <p className={TEXT}>
          VS Code has started no services for this project. Run ADLC: Start Services there, or let an agent do it in a
          run.
        </p>
      ) : (
        <ul className="divide-y divide-border/60">
          {environments.map((environment) => {
            const { id, folderName, isOwn, status, services, sharesDatabase, runId, startedAt, stoppedAt } = environment
            return (
              <li key={id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-medium break-all">{folderName}</h4>
                  <SignBadge {...environmentSign(status)} />
                  {isRunning(environment) && (
                    <a
                      href={environmentLinkFor(projectKey, id)}
                      aria-label={`Stop ${folderName} in VS Code`}
                      className={`ml-auto text-sm ${LINK}`}
                    >
                      Stop in VS Code
                    </a>
                  )}
                </div>
                <p className="text-xs break-words text-muted-foreground tabular-nums">
                  On {nameOfComputer(mine, environment.computerId)}, started {minute(startedAt)}
                  {stoppedAt && `, stopped ${minute(stoppedAt)}`}
                  {isOwn && ', in a folder of its own'}
                  {runId && (
                    <>
                      {', for '}
                      <Link href={`/projects/${projectKey}/workflow/runs/${runId}`} className={LINK}>
                        a run
                      </Link>
                    </>
                  )}
                </p>
                {services.length > 0 && (
                  <ul aria-label="Services" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {services.map(({ name, port, status }) => (
                      <li key={name} className="break-all">
                        {name}{' '}
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {port !== null && `port ${port}, `}
                          {status}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {sharesDatabase && isRunning(environment) && (
                  <p className="text-sm text-amber-700 dark:text-amber-300">
                    Another environment on this computer uses the same database. Tests of both can disturb each other.
                    Give one of them another database in its env file.
                  </p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </Part>
  )
}
