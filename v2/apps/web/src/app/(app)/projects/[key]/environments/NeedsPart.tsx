// What the project needs, as the file in its repository says it.
import { environmentLinkFor, type ProjectEnvironment } from '@adlc/contracts'
import { ENVIRONMENT_FILE } from '@adlc/core/environment'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Part } from '../stories/[number]/Part.tsx'
import { things } from './environments.ts'

const LINK = 'underline underline-offset-4 hover:no-underline'
const TEXT = 'text-sm text-muted-foreground'

export function NeedsPart({ projectKey, environment }: { projectKey: string; environment: ProjectEnvironment }) {
  const { status, branch, url, description, problems, proposal } = environment
  const file = <code className="font-mono text-xs break-all">{ENVIRONMENT_FILE}</code>
  return (
    <Part title="What the project needs">
      {status === 'no_repository' && (
        <p className={TEXT}>
          The project has no repository yet.{' '}
          <Link href={`/projects/${projectKey}/code`} className={LINK}>
            Link one on the Code tab
          </Link>
          . Its file {file} then says what the project needs.
        </p>
      )}
      {status === 'not_loaded' && (
        <p className={TEXT}>
          The files of the repository are not here yet.{' '}
          <Link href={`/projects/${projectKey}/code`} className={LINK}>
            See the sync on the Code tab
          </Link>
          .
        </p>
      )}
      {status === 'missing' && <FirstTime projectKey={projectKey} proposal={proposal} file={file} />}
      {(status === 'found' || status === 'invalid') && (
        <p className={TEXT}>
          From{' '}
          {url ? (
            <a href={url} target="_blank" rel="noreferrer" className={LINK}>
              {file}
            </a>
          ) : (
            file
          )}{' '}
          on the branch {branch}. Change the file to change this.
        </p>
      )}
      {status === 'invalid' && (
        <div role="alert" className="space-y-2 text-sm">
          <p>The file has {things(problems.length, 'mistake')}, so nothing can be checked or started. Correct it:</p>
          <ul className="list-disc space-y-1 pl-5 break-words">
            {problems.map(({ line, message }) => (
              <li key={`${line} ${message}`}>
                Line {line}: {message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {description && <Description {...description} />}
    </Part>
  )
}

interface FirstTimeProps {
  projectKey: string
  proposal: string | null
  file: ReactNode
}

function FirstTime({ projectKey, proposal, file }: FirstTimeProps) {
  return (
    <div className="space-y-3 text-sm">
      <p>
        Describe once which tools, variables and services this project needs. Each computer can then be checked before
        work starts, and VS Code can start the services. The file has the names of variables, and never their values.
      </p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>
          Open the project in VS Code and run <strong className="font-medium">ADLC: Propose Environment</strong>. It
          makes the file from what is in the folder.
        </li>
        <li>Read it, correct it, and save it as {file}.</li>
        <li>Commit it to the default branch. This page then shows it.</li>
        <li>
          <a href={environmentLinkFor(projectKey)} className={LINK}>
            Check this computer in VS Code
          </a>
          .
        </li>
      </ol>
      {proposal && (
        <details open className="rounded-md border">
          <summary className="cursor-pointer px-3 py-2 font-medium">A proposal, made from the files on GitHub</summary>
          <pre
            tabIndex={0}
            aria-label="Proposal"
            className="max-h-96 overflow-auto border-t px-3 py-2 font-mono text-xs leading-relaxed"
          >
            {proposal}
          </pre>
        </details>
      )}
    </div>
  )
}

function Description({
  tools,
  packages,
  variables,
  services,
  commands,
}: NonNullable<ProjectEnvironment['description']>) {
  const steps = [
    ['Set up', commands.setup],
    ['Fill the database', commands.seed],
    ['Clean up', commands.cleanup],
    ['Test', commands.test ?? []],
    ['Lint', commands.lint ?? []],
    ['Build', commands.build ?? []],
    ['Check types', commands.typecheck ?? []],
    ['Format', commands.format ?? []],
  ] as const
  const groups: [string, ReactNode[]][] = [
    ['Tools', tools.map(({ name, version }) => <Line key={name} name={name} detail={version} />)],
    [
      'Packages',
      packages.map(({ manager, folder }) => (
        <Line key={`${manager} ${folder}`} name={manager} detail={folder && folder !== '.' ? `in ${folder}` : ''} />
      )),
    ],
    [
      'Variables',
      variables.map(({ name, required, help }) => (
        <Line key={name} name={name} detail={help ?? ''} mark={required ? null : 'optional'} />
      )),
    ],
    [
      'Services',
      services.map(({ name, command, compose, port, after }) => (
        <Line
          key={name}
          name={name}
          detail={[
            command ?? `${compose!.service} in ${compose!.file}`,
            port !== null && `port ${port}`,
            after.length > 0 && `after ${after.join(', ')}`,
          ]
            .filter(Boolean)
            .join(' · ')}
          mark={compose ? 'container' : null}
        />
      )),
    ],
    [
      'Commands',
      steps.flatMap(([name, list]) =>
        list.map(({ command, folder }, at) => (
          <Line
            key={`${name} ${at}`}
            name={name}
            detail={folder && folder !== '.' ? `${command} · in ${folder}` : command}
          />
        )),
      ),
    ],
  ]
  const filled = groups.filter(([, lines]) => lines.length > 0)
  if (filled.length === 0) return <p className={TEXT}>The file names nothing yet.</p>
  return (
    <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {filled.map(([title, lines]) => (
        <div key={title} className="min-w-0 space-y-1.5">
          <h4 className="text-sm font-medium">{title}</h4>
          <ul className="space-y-1.5">{lines}</ul>
        </div>
      ))}
    </div>
  )
}

const Line = ({ name, detail, mark = null }: { name: string; detail: string; mark?: string | null }) => (
  <li className="min-w-0 text-sm">
    <span className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 font-mono text-xs break-all">{name}</span>
      {mark && <Badge variant="outline">{mark}</Badge>}
    </span>
    {detail && <span className="block text-xs break-words text-muted-foreground">{detail}</span>}
  </li>
)
