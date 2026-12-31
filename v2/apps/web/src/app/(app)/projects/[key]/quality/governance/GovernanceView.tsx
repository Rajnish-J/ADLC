// Everything about rules on one page: those of the project first, then one's own, and what came of them.
import {
  allowedHarnessesOf,
  can,
  type Actor,
  type GuidelinesOverview,
  type PolicyException,
  type PolicyOverview,
  type PolicyProblemList,
  type Project,
} from '@adlc/contracts'
import type { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../../../components/ui/card.tsx'
import { counted } from '../quality.ts'
import { Exceptions } from './Exceptions.tsx'
import { GuidelinesEditor } from './GuidelinesEditor.tsx'
import { HarnessSettings } from './HarnessSettings.tsx'
import { Problems } from './Problems.tsx'
import { RuleRow } from './RuleRow.tsx'
import { RulesEditor } from './RulesEditor.tsx'

interface GovernanceViewProps {
  project: Project
  actor: Actor
  policies: PolicyOverview
  guidelines: GuidelinesOverview
  problems: PolicyProblemList
  exceptions: PolicyException[]
  page: number
  runId: string | null
  now: string
}

export function GovernanceView(props: GovernanceViewProps) {
  const { project, actor, policies, guidelines, problems, exceptions, page, runId, now } = props
  const { key } = project
  const allowed = allowedHarnessesOf(project.settings)
  const mayManage = can(actor, 'policy.manage')
  const mayExcept = can(actor, 'policy.except')
  const hasOwn = can(actor, 'policy.personal', { ownerId: actor.userId })
  const parts = [
    ['rules', 'Rules'],
    ...(hasOwn ? [['mine', 'My rules']] : []),
    ['guidelines', 'Guidelines'],
    ['problems', 'Problems'],
    ['exceptions', 'Exceptions'],
    ['agents', 'Coding agents'],
  ]
  return (
    <div className="space-y-4">
      <nav aria-label="On this page" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {parts.map(([id, name]) => (
          <a key={id} href={`#${id}`} className="text-muted-foreground underline-offset-4 hover:underline">
            {name}
          </a>
        ))}
      </nav>
      <Section
        id="rules"
        title="Rules of the project"
        about="Every run in this project has to keep them, whoever starts it. Nobody can get past them with a rule of their own."
      >
        {mayManage ? (
          <RulesEditor
            projectKey={key}
            owner="project"
            saved={policies.project}
            fixed={policies.platform}
            allowed={allowed}
          />
        ) : (
          <>
            <ul className="divide-y divide-border/60 rounded-md border">
              {[...policies.platform, ...policies.project.rules].map((rule) => (
                <RuleRow key={rule.id} rule={rule} allowed={allowed} />
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">Owners and leads of the project change these rules.</p>
          </>
        )}
      </Section>
      {hasOwn && (
        <Section
          id="mine"
          title="My rules"
          about="They hold only for the runs that you start, on top of the rules of the project. Where both are about the same, the stricter one holds."
        >
          <RulesEditor
            projectKey={key}
            owner="mine"
            saved={policies.mine}
            overruled={policies.overruled}
            allowed={allowed}
          />
        </Section>
      )}
      <Section
        id="guidelines"
        title="Guidelines"
        about="Agents get this text with every step. No program can check it. What has to hold belongs in a rule."
      >
        <div className="grid gap-6 lg:grid-cols-2">
          {mayManage ? (
            <GuidelinesEditor
              projectKey={key}
              owner="project"
              label="Of the project"
              saved={guidelines.project}
              placeholder="Write small functions. Ask before you change a public API."
            />
          ) : (
            <div className="space-y-2 text-sm">
              <h4 className="font-medium">Of the project</h4>
              <p className="break-words whitespace-pre-wrap">
                {guidelines.project.text || <span className="text-muted-foreground">Nobody has written any yet.</span>}
              </p>
            </div>
          )}
          {hasOwn && (
            <GuidelinesEditor
              projectKey={key}
              owner="mine"
              label="My own, for the runs that I start"
              saved={guidelines.mine}
              placeholder="Explain in one sentence why you change something."
            />
          )}
        </div>
      </Section>
      <Section
        id="problems"
        title="Problems"
        count={problems.total > 0 ? counted(problems.total, 'problem') : undefined}
        about="What the rules found in runs, and what came of it. What your own rules found is only shown to you."
      >
        <Problems
          projectKey={key}
          {...problems}
          page={page}
          runId={runId}
          exceptRules={mayExcept ? [...policies.platform, ...policies.project.rules] : null}
        />
      </Section>
      <Section
        id="exceptions"
        title="Exceptions"
        about="A place where a rule does not hold for a time. Each has a reason, a person and an end."
      >
        <Exceptions
          projectKey={key}
          exceptions={exceptions}
          rules={policies.project.rules}
          mayExcept={mayExcept}
          now={now}
        />
      </Section>
      <HarnessSettings project={project} actor={actor} />
    </div>
  )
}

interface SectionProps {
  id: string
  title: string
  count?: string | undefined
  about: string
  children: ReactNode
}

function Section({ id, title, count, about, children }: SectionProps) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-baseline justify-between gap-2">
            <h3>{title}</h3>
            {count && <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span>}
          </CardTitle>
          <CardDescription>{about}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">{children}</CardContent>
      </Card>
    </section>
  )
}
