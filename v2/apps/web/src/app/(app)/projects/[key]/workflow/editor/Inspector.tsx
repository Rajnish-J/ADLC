'use client'
// The settings of what is selected: a step, a connection, or with neither, the workflow itself.
import {
  CONDITION_BRANCHES,
  CONTEXT_BUDGET_DEFAULT,
  CONTEXT_BUDGET_MAX,
  CONTEXT_BUDGET_MIN,
  PROMPT_FIELDS,
  PROMPT_INPUT,
  SDLC_STEPS,
  type AiModels,
  type SdlcStep,
  type SkillList,
  type WorkflowNode,
  type WorkflowSpec,
} from '@adlc/contracts'
import { Trash2, X } from 'lucide-react'
import { Button } from '../../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../../components/ui/checkbox.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import {
  connect,
  disconnect,
  findNode,
  nameOf,
  refusalOf,
  stepsToInsert,
  updateNode,
  variablesOf,
  type AgentChoice,
  type FieldError,
  environmentChoiceOf,
  withEnvironmentChoice,
  type EnvironmentChoice,
} from '../../../../../../components/workflow/editor.ts'
import { KINDS } from '../../../../../../components/workflow/kinds.ts'
import { cn } from '../../../../../../lib/utils.ts'
import { nameOf as nameOfModel } from '../../../../chat/models.ts'
import { ConditionField } from './ConditionField.tsx'
import { ChoiceField, NumberField, PromptField, TextField, type Choice } from './fields.tsx'
import type { Selection } from './history.ts'

export interface Catalog {
  agents: AgentChoice[]
  skills: Pick<SkillList['skills'][number], 'slug' | 'name'>[]
  /** Left out when nobody asked. */
  models?: AiModels['models']
}

interface InspectorProps {
  spec: WorkflowSpec
  selection: Selection
  catalog: Catalog
  errors: FieldError[]
  /** `about` names the setting, so that typing a word is undone at once. */
  onChange: (spec: WorkflowSpec, about?: string) => void
  /** Removes what is selected. */
  onRemove: () => void
}

/** What the panel is about, for its heading. */
export function titleOf(spec: WorkflowSpec, selection: Selection): string {
  if (!selection) return 'Workflow settings'
  if (!('nodeId' in selection)) return 'Connection'
  const node = findNode(spec, selection.nodeId)
  return node ? KINDS[node.kind].name : 'Workflow settings'
}

/** A choice for null, which a select shows as nothing chosen. */
const NONE = ''

export function Inspector({ spec, selection, catalog, errors, onChange, onRemove }: InspectorProps) {
  if (selection && !('nodeId' in selection)) {
    const [from, to] = [selection.source, selection.target].map((id) => findNode(spec, id))
    return (
      <div className="space-y-4">
        <p className="text-sm break-words">
          From {from && nameOf(from)} to {to && nameOf(to)}
        </p>
        <Button variant="destructive" onClick={onRemove}>
          <Trash2 aria-hidden /> Remove connection
        </Button>
      </div>
    )
  }
  const node = selection && findNode(spec, selection.nodeId)
  const errorOf = (field: string) =>
    errors.find((error) => error.nodeId === (node?.id ?? null) && error.field === field)?.message
  if (!node) return <WorkflowSettings spec={spec} errorOf={errorOf} onChange={onChange} />

  const change = (next: (node: WorkflowNode) => WorkflowNode, field: string) =>
    onChange(updateNode(spec, node.id, next), `${node.id} ${field}`)
  return (
    <div className="space-y-4">
      <TextField
        label="Label"
        value={node.label}
        error={errorOf('label')}
        onChange={(label) => change((one) => ({ ...one, label }), 'label')}
      />
      <NodeSettings
        node={node}
        spec={spec}
        catalog={catalog}
        errorOf={errorOf}
        // The kind of a node never changes, so its new data always fits.
        onData={(data, field) =>
          change((one) => ({ ...one, data: withData(one.data, data) }) as unknown as WorkflowNode, field)
        }
      />
      {node.kind !== 'end' && node.kind !== 'goto' && <LeadsTo node={node} spec={spec} onChange={onChange} />}
      <Button variant="destructive" onClick={onRemove}>
        <Trash2 aria-hidden /> Delete step
      </Button>
    </div>
  )
}

/** A setting that is undefined is taken away, as in a workflow that never had it. */
const withData = (data: object, change: Record<string, unknown>) =>
  Object.fromEntries(Object.entries({ ...data, ...change }).filter(([, value]) => value !== undefined))

interface SettingsProps {
  spec: WorkflowSpec
  errorOf: (field: string) => string | undefined
}

const MINUTE = 60_000

function WorkflowSettings({ spec, errorOf, onChange }: SettingsProps & Pick<InspectorProps, 'onChange'>) {
  const { budget } = spec
  const setBudget = (change: Partial<typeof budget>, about: string) =>
    onChange({ ...spec, budget: { ...budget, ...change } }, about)
  return (
    <div className="space-y-4">
      <TextField
        label="Name"
        value={spec.name}
        error={errorOf('name')}
        onChange={(name) => onChange({ ...spec, name }, 'name')}
      />
      <TextField
        label="Description"
        long
        value={spec.description}
        error={errorOf('description')}
        onChange={(description) => onChange({ ...spec, description }, 'description')}
      />
      <NumberField
        label="Most steps in a run"
        value={budget.maxSteps}
        error={errorOf('maxSteps')}
        onChange={(value) => setBudget({ maxSteps: value ?? NaN }, 'maxSteps')}
      />
      <NumberField
        label="Working time in minutes"
        value={budget.timeoutMs / MINUTE}
        error={errorOf('timeoutMs')}
        hint="Waiting for a person does not count."
        onChange={(value) => setBudget({ timeoutMs: value === null ? NaN : value * MINUTE }, 'timeoutMs')}
      />
      <NumberField
        label="Most tokens"
        value={budget.maxTokens}
        placeholder="No limit"
        error={errorOf('maxTokens')}
        onChange={(maxTokens) => setBudget({ maxTokens }, 'maxTokens')}
      />
      <ChoiceField
        label="Check the environment first"
        value={environmentChoiceOf(spec)}
        choices={[
          { value: 'project', label: 'As the project says' },
          { value: 'always', label: 'Always' },
          { value: 'never', label: 'Never' },
        ]}
        hint="A run waits before its first step until the computer has what the project needs."
        onChange={(choice) => onChange(withEnvironmentChoice(spec, choice as EnvironmentChoice), 'checkEnvironment')}
      />
    </div>
  )
}

interface NodeSettingsProps extends SettingsProps {
  node: WorkflowNode
  catalog: Catalog
  onData: (data: Record<string, unknown>, field: string) => void
}

function NodeSettings({ node, spec, catalog, errorOf, onData }: NodeSettingsProps) {
  const stage = (value: SdlcStep | null, none: string) => (
    <ChoiceField
      label="Stage"
      value={value ?? NONE}
      choices={[{ value: NONE, label: none }, ...SDLC_STEPS.map((step) => ({ value: step, label: step }))]}
      onChange={(sdlcStep) => onData({ sdlcStep: sdlcStep || null }, 'sdlcStep')}
    />
  )
  const output = (value: string | null) => (
    <TextField
      label="Save the result as"
      value={value ?? ''}
      placeholder="Local.Result"
      error={errorOf('outputVar')}
      onChange={(outputVar) => onData({ outputVar: outputVar || null }, 'outputVar')}
    />
  )
  switch (node.kind) {
    case 'trigger':
      return <Note>A run starts here.</Note>
    case 'end':
      return <Note>The run is complete when it gets here.</Note>
    case 'agent': {
      const { agentSlug, harness, skills, requirePlanApproval, sdlcStep, context, outputVar } = node.data
      const { prompt, tools, model, maxTurns, onError } = node.data
      const listed = catalog.agents.find(({ slug }) => slug === agentSlug)?.tools ?? []
      return (
        <>
          <ChoiceField
            label="Agent"
            value={agentSlug}
            placeholder="Choose an agent"
            choices={agentChoices(catalog.agents, agentSlug)}
            onChange={(slug) => onData({ agentSlug: slug }, 'agentSlug')}
          />
          <TextField
            label="Harness"
            value={harness ?? ''}
            placeholder="The harness of the run"
            error={errorOf('harness')}
            hint="For example claude-code or copilot."
            onChange={(value) => onData({ harness: value || null }, 'harness')}
          />
          <PromptField
            label="Prompt"
            value={prompt ?? ''}
            placeholder="The task of the run"
            error={errorOf('prompt')}
            hint="What this step works on. Without a prompt, it gets the task and the results so far."
            inserts={insertChoices(spec, node.id)}
            onChange={(value) => onData({ prompt: value || undefined }, 'prompt')}
          />
          <Skills
            skills={skillChoices(catalog.skills, skills)}
            chosen={skills}
            onChange={(next) => onData({ skills: next }, 'skills')}
          />
          <Tools listed={listed} chosen={tools} onChange={(next) => onData({ tools: next }, 'tools')} />
          <ChoiceField
            label="Model"
            value={model ?? NONE}
            choices={modelChoices(catalog.models ?? [], model)}
            error={errorOf('model')}
            hint={OWN_ONLY}
            onChange={(next) => onData({ model: next || undefined }, 'model')}
          />
          <NumberField
            label="Most requests to the model"
            value={maxTurns ?? null}
            placeholder="No limit of its own"
            error={errorOf('maxTurns')}
            hint={OWN_ONLY}
            onChange={(value) => onData({ maxTurns: value ?? undefined }, 'maxTurns')}
          />
          <ChoiceField
            label="After an error"
            value={onError ?? 'stop'}
            choices={[
              { value: 'stop', label: 'Stop the run' },
              { value: 'continue', label: 'Go on with the next step' },
            ]}
            hint="Going on, the next agent is told about it, and a condition can ask how this step ended."
            onChange={(next) => onData({ onError: next === 'continue' ? next : undefined }, 'onError')}
          />
          <Label className="leading-normal font-normal">
            <Checkbox
              checked={requirePlanApproval}
              onCheckedChange={(checked) => onData({ requirePlanApproval: checked }, 'requirePlanApproval')}
            />
            A person approves the plan first
          </Label>
          {stage(sdlcStep, 'None')}
          <ChoiceField
            label="Context"
            value={typeof context === 'number' ? 'own' : context}
            choices={[
              { value: 'auto', label: 'Automatic' },
              { value: 'own', label: 'With a size of its own' },
              { value: 'off', label: 'Off' },
            ]}
            hint="The code, tests and decisions that fit the task, given to the agent with the step."
            onChange={(next) => onData({ context: next === 'own' ? CONTEXT_BUDGET_DEFAULT : next }, 'context')}
          />
          {typeof context === 'number' && (
            <NumberField
              label="Size of the context in tokens"
              value={context}
              error={errorOf('context')}
              hint={`From ${CONTEXT_BUDGET_MIN} to ${CONTEXT_BUDGET_MAX}.`}
              onChange={(value) => onData({ context: value ?? NaN }, 'context')}
            />
          )}
          {output(outputVar)}
        </>
      )
    }
    case 'gate':
      return (
        <>
          {node.data.tests !== 'only' && stage(node.data.sdlcStep, 'Of the agent step before')}
          <ChoiceField
            label="Tests"
            value={node.data.tests ?? NONE}
            choices={[
              { value: NONE, label: 'As the gate policy says' },
              { value: 'required', label: 'Must pass' },
              { value: 'advisory', label: 'Only noted' },
              { value: 'only', label: 'Check nothing else' },
            ]}
            hint="Looks at the tests that ran on the current code. Set how the project is tested first."
            onChange={(tests) => onData({ tests: tests || null }, 'tests')}
          />
          {output(node.data.outputVar)}
        </>
      )
    case 'approval':
      return (
        <>
          <TextField
            label="Question"
            long
            value={node.data.question}
            error={errorOf('question')}
            onChange={(question) => onData({ question }, 'question')}
          />
          {output(node.data.outputVar)}
        </>
      )
    case 'condition': {
      const { branch, predicate } = node.data
      return (
        <>
          <ChoiceField
            label="Branch"
            value={branch}
            choices={CONDITION_BRANCHES.map((value) => ({ value, label: value.replace('_', ' ') }))}
            // An ELSE has no predicate.
            onChange={(next) => onData({ branch: next, predicate: next === 'ELSE' ? null : predicate }, 'branch')}
          />
          {branch === 'ELSE' && predicate === null ? (
            <Note>Taken when no other condition holds.</Note>
          ) : (
            <ConditionField
              key={node.id}
              value={predicate}
              error={errorOf('predicate')}
              variables={variablesOf(spec)}
              onChange={(next) => onData({ predicate: next }, 'predicate')}
            />
          )}
        </>
      )
    }
    case 'set-variable':
      return (
        <>
          <TextField
            label="Variable"
            value={node.data.variable}
            error={errorOf('variable')}
            onChange={(variable) => onData({ variable }, 'variable')}
          />
          <TextField label="Value" value={node.data.value} onChange={(value) => onData({ value }, 'value')} />
        </>
      )
    case 'goto': {
      const { targetId } = node.data
      return (
        <ChoiceField
          label="Continue at"
          // A step that was deleted is not chosen any more.
          value={findNode(spec, targetId) ? targetId : null}
          placeholder="Choose a step"
          error={errorOf('targetId')}
          choices={spec.nodes.filter(({ id, kind }) => id !== node.id && kind !== 'trigger').map(stepChoice)}
          onChange={(value) => onData({ targetId: value }, 'targetId')}
        />
      )
    }
  }
}

const Note = ({ children }: { children: string }) => <p className="text-sm text-muted-foreground">{children}</p>

const stepChoice = (node: WorkflowNode): Choice => ({ value: node.id, label: nameOf(node) })

/** One choice per agent, and also the chosen one when the project does not have it. */
export function agentChoices(agents: readonly AgentChoice[], chosen: string | null): Choice[] {
  const choices = new Map(
    agents.map(({ slug, name, enabled }) => [slug, { value: slug, label: enabled ? name : `${name} (off)` }]),
  )
  if (chosen !== null && !choices.has(chosen)) choices.set(chosen, { value: chosen, label: `${chosen} (missing)` })
  return [...choices.values()]
}

/** Every skill once, and also the chosen ones that the project does not have. */
export function skillChoices(skills: Catalog['skills'], chosen: readonly string[]): Choice[] {
  const names = new Map([
    ...chosen.map((slug) => [slug, slug] as const),
    ...skills.map(({ slug, name }) => [slug, name] as const),
  ])
  return [...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'en'))
}

const OWN_ONLY = 'The coding agent of ADLC follows this. With another one, whoever starts the run is told first.'

const WORDS = { output: 'the result', status: 'how it ended', error: 'the error' } as const

/** What a prompt can insert: the task, and the results of the steps before. */
export const insertChoices = (spec: WorkflowSpec, id: string): Choice[] => [
  { value: `{{ ${PROMPT_INPUT} }}`, label: 'The task of the run' },
  ...stepsToInsert(spec, id).flatMap((step) =>
    PROMPT_FIELDS.map((field) => ({ value: `{{ ${step.id}.${field} }}`, label: `${nameOf(step)}: ${WORDS[field]}` })),
  ),
]

/** The models that answer, and also the chosen one when it is not there any more. */
export function modelChoices(models: AiModels['models'], chosen: string | undefined): Choice[] {
  const choices = models
    .filter(({ id, problem }) => !problem || id === chosen)
    .map(({ id, label, provider, problem }) => ({
      value: id,
      label: `${label ?? nameOfModel(id)}${provider ? `, ${provider.name}` : ''}${problem ? ' (not available)' : ''}`,
    }))
  const isMissing = chosen !== undefined && !choices.some(({ value }) => value === chosen)
  return [
    { value: NONE, label: 'The model of the agent' },
    ...choices,
    ...(isMissing ? [{ value: chosen, label: `${nameOfModel(chosen)} (missing)` }] : []),
  ]
}

interface ToolsProps {
  /** What the agent lists. */
  listed: readonly string[]
  /** Undefined for all of them. */
  chosen: string[] | undefined
  onChange: (tools: string[] | undefined) => void
}

/** Turns off tools of the agent for this step. It cannot get more than its agent has. */
function Tools({ listed, chosen, onChange }: ToolsProps) {
  const missing = (chosen ?? []).filter((tool) => !listed.includes(tool))
  const all = [...new Set(listed), ...missing]
  const toggle = (tool: string) => {
    const on = chosen ?? all
    const next = all.filter((one) => (one === tool ? !on.includes(one) : on.includes(one)))
    onChange(next.length === all.length && missing.length === 0 ? undefined : next)
  }
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm leading-none font-medium">Tools</legend>
      {all.length === 0 ? (
        <Note>The agent lists no tools.</Note>
      ) : (
        <Pills
          choices={all.map((tool) => ({ value: tool, label: missing.includes(tool) ? `${tool} (missing)` : tool }))}
          chosen={chosen ?? all}
          onToggle={toggle}
        />
      )}
    </fieldset>
  )
}

interface PillsProps {
  choices: readonly Choice[]
  chosen: readonly string[]
  onToggle: (value: string) => void
}

/** Buttons that are on or off. */
export const Pills = ({ choices, chosen, onToggle }: PillsProps) => (
  <div className="flex flex-wrap gap-1.5">
    {choices.map(({ value, label }) => {
      const on = chosen.includes(value)
      return (
        <Button
          key={value}
          variant="outline"
          size="xs"
          aria-pressed={on}
          className={cn(
            'max-w-full rounded-full',
            on &&
              'border-indigo-500/40 bg-indigo-500/15 text-indigo-700 hover:bg-indigo-500/25 hover:text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300 dark:hover:bg-indigo-400/25 dark:hover:text-indigo-300',
          )}
          onClick={() => onToggle(value)}
        >
          <span className="truncate">{label}</span>
        </Button>
      )
    })}
  </div>
)

interface SkillsProps {
  skills: Choice[]
  chosen: string[]
  onChange: (skills: string[]) => void
}

function Skills({ skills, chosen, onChange }: SkillsProps) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm leading-none font-medium">Skills</legend>
      {skills.length === 0 && <Note>This project has no skills yet.</Note>}
      <Pills
        choices={skills}
        chosen={chosen}
        onToggle={(slug) => onChange(chosen.includes(slug) ? chosen.filter((one) => one !== slug) : [...chosen, slug])}
      />
    </fieldset>
  )
}

/** The connections of a step, to make and remove without a mouse. */
function LeadsTo({ node, spec, onChange }: { node: WorkflowNode } & Pick<InspectorProps, 'spec' | 'onChange'>) {
  const next = spec.edges.filter(({ source }) => source === node.id).map(({ target }) => findNode(spec, target)!)
  const choices = spec.nodes.filter(({ id }) => refusalOf(spec, node.id, id) === null).map(stepChoice)
  return (
    <section aria-label="Leads to" className="space-y-2">
      {next.length > 0 && (
        <>
          <p className="text-sm leading-none font-medium">Leads to</p>
          <ul className="divide-y divide-border/60 rounded-md border">
            {next.map((target) => (
              <li key={target.id} className="flex items-center justify-between gap-2 py-1 pr-1 pl-3 text-sm">
                <span className="min-w-0 truncate">{nameOf(target)}</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Remove"
                  aria-label={`Remove connection to ${nameOf(target)}`}
                  onClick={() => onChange(disconnect(spec, node.id, target.id))}
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {choices.length > 0 && (
        <ChoiceField
          label={next.length > 0 ? 'Also leads to' : 'Leads to'}
          value={null}
          placeholder="Connect to a step"
          choices={choices}
          onChange={(target) => onChange(connect(spec, node.id, target))}
        />
      )}
    </section>
  )
}
