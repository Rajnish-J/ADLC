'use client'
// Whether the coding agent of ADLC may send code of the project to an AI provider (ADR 0015). Off until an owner
// switches it on.
import { codeToAiOf, type Actor, type Project } from '@adlc/contracts'
import { Can } from '../../../../../components/Can.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../../components/ui/card.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { Switch } from '../../../../../components/ui/switch.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'

export function CodingAgentSettings({ project, actor }: { project: Project; actor: Actor }) {
  const { busy, run } = useApiAction()
  const isOn = codeToAiOf(project.settings)

  const change = (codeToAi: boolean) =>
    run({
      method: 'PATCH',
      path: `/projects/${project.key}`,
      body: { settings: { codeToAi } },
      success: codeToAi ? 'Code may go to the AI provider' : 'No more code goes to the AI provider',
    })

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h2>Coding agent of ADLC</h2>
        </CardTitle>
        <CardDescription>
          It works in VS Code, on the computer of a developer. To do so, it sends parts of the code to the AI provider
          that an administrator has set up.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Can
          actor={actor}
          permission="project.update"
          fallback={<p>{isOn ? 'Code may be sent to the AI provider.' : 'No code is sent to the AI provider.'}</p>}
        >
          <div className="flex items-start gap-3">
            <Switch
              id="code-to-ai"
              className="mt-0.5"
              aria-describedby="code-to-ai-about"
              checked={isOn}
              disabled={busy}
              onCheckedChange={change}
            />
            <div className="space-y-1">
              <Label htmlFor="code-to-ai">Code may be sent to the AI provider</Label>
              <p id="code-to-ai-about" className="text-xs text-muted-foreground">
                It then leaves the platform. Without it, the agent does not work in this project. Other coding agents,
                such as Claude Code, have settings of their own.
              </p>
            </div>
          </div>
        </Can>
      </CardContent>
    </Card>
  )
}
