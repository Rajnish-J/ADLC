// A project of each template works: what its environment describes as setup and checks is run as it stands there.
import { exec, execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parseEnvironment } from '@adlc/core/environment'
import { expect, it } from 'vitest'
import { firstCommit, gitRunner } from './git.js'
import { filesOf, TEMPLATES, writeFiles } from './templates.js'

const FOLDER = fileURLToPath(new URL('../../templates', import.meta.url))
// What a name can do wrong: a digit first, spaces, accents, quotes, and braces.
const PROJECT = { name: '3 Große "Ideas" {für} Zoë', key: 'IDEAS' }

it.concurrent.each(TEMPLATES)('$label: its own checks pass', { timeout: 300_000 }, async (template) => {
  const folder = await mkdtemp(join(tmpdir(), 'adlc-template-'))
  try {
    await writeFiles(folder, await filesOf(FOLDER, template, PROJECT, { devcontainer: true }))
    const named = ['-c', 'user.name=ADLC', '-c', 'user.email=adlc@localhost']
    const git = gitRunner('git')
    expect(await firstCommit((at, args) => git(at, [...named, ...args]), folder, 'Start')).toBeNull()

    const described = parseEnvironment(await readFile(join(folder, '.adlc/environment.yaml'), 'utf8'))
    expect(described.problems).toEqual([])
    const { setup, seed, test, typecheck = [], build = [] } = described.description!.commands
    expect(seed).toEqual([])
    expect(test).toHaveLength(1)
    // Neither this workspace nor the tool that runs this test says anything about the project.
    const env = { ...process.env }
    for (const name of ['NODE_ENV', 'VITEST', 'VIRTUAL_ENV']) delete env[name]
    for (const { command } of [...setup, ...test!, ...typecheck, ...build]) {
      const ran = await promisify(exec)(command, { cwd: folder, env, maxBuffer: 1e8 }).then(
        () => 'passed',
        (error: { stdout: string; stderr: string }) => `${command} failed:\n${error.stdout}\n${error.stderr}`,
      )
      expect(ran).toBe('passed')
    }
    // Besides the lock file, nothing comes up that somebody would commit by accident.
    const { stdout } = await promisify(execFile)('git', ['status', '--short'], { cwd: folder })
    expect(stdout.replace(/^\?\? (package-lock\.json|uv\.lock)\n/, '')).toBe('')
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  }
})
